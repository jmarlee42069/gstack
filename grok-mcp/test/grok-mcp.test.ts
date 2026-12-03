import { describe, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/server.ts';
import { XaiClient, XaiError, parseResponse } from '../src/xai.ts';

type Call = { url: string; init: RequestInit };

function mockFetch(status: number, body: unknown, calls: Call[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}

const SAMPLE = {
  id: 'resp_123',
  model: 'grok-4.7',
  output: [
    { type: 'web_search_call', status: 'completed' },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'Hello from Grok.',
          annotations: [{ type: 'url_citation', url: 'https://a.example' }],
        },
      ],
    },
  ],
  citations: ['https://a.example', 'https://b.example'],
  usage: { input_tokens: 10, output_tokens: 5 },
};

describe('parseResponse', () => {
  test('extracts text, dedupes citations, keeps id/model', () => {
    const r = parseResponse(SAMPLE);
    expect(r.text).toBe('Hello from Grok.');
    expect(r.citations).toEqual(['https://a.example', 'https://b.example']);
    expect(r.responseId).toBe('resp_123');
    expect(r.model).toBe('grok-4.7');
  });

  test('falls back to output_text when no message items', () => {
    expect(parseResponse({ id: 'x', output_text: 'flat' }).text).toBe('flat');
  });
});

describe('XaiClient', () => {
  test('requires an API key', () => {
    expect(() => new XaiClient({ apiKey: '' })).toThrow(XaiError);
  });

  test('builds the Responses API request', async () => {
    const calls: Call[] = [];
    const c = new XaiClient({ apiKey: 'k', fetchImpl: mockFetch(200, SAMPLE, calls) });
    await c.ask({
      prompt: 'hi',
      instructions: 'be brief',
      previousResponseId: 'resp_prev',
      webSearch: true,
      xSearch: true,
      reasoningEffort: 'high',
      maxOutputTokens: 100,
    });
    expect(calls[0].url).toBe('https://api.x.ai/v1/responses');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    const body = JSON.parse(calls[0].init.body as string);
    expect(body).toEqual({
      model: 'grok-4.7',
      input: [{ role: 'user', content: 'hi' }],
      store: true,
      instructions: 'be brief',
      previous_response_id: 'resp_prev',
      tools: [{ type: 'web_search' }, { type: 'x_search' }],
      reasoning: { effort: 'high' },
      max_output_tokens: 100,
    });
  });

  test('surfaces API error messages', async () => {
    const c = new XaiClient({ apiKey: 'k', fetchImpl: mockFetch(401, { error: 'Incorrect API key' }) });
    await expect(c.ask({ prompt: 'hi' })).rejects.toThrow('xAI API 401: Incorrect API key');
  });

  test('lists models sorted', async () => {
    const c = new XaiClient({
      apiKey: 'k',
      fetchImpl: mockFetch(200, { data: [{ id: 'grok-4.7' }, { id: 'grok-3-mini' }] }),
    });
    expect(await c.listModels()).toEqual(['grok-3-mini', 'grok-4.7']);
  });
});

describe('MCP server', () => {
  async function connect(fetchImpl: typeof fetch) {
    const server = createServer(new XaiClient({ apiKey: 'k', fetchImpl }));
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    return client;
  }

  test('exposes ask_grok and grok_list_models', async () => {
    const client = await connect(mockFetch(200, SAMPLE));
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['ask_grok', 'grok_list_models']);
  });

  test('ask_grok returns answer, sources and response_id', async () => {
    const calls: Call[] = [];
    const client = await connect(mockFetch(200, SAMPLE, calls));
    const res = await client.callTool({
      name: 'ask_grok',
      arguments: { prompt: 'hi', conversation_id: 'resp_prev', web_search: true },
    });
    const text = (res.content as Array<{ text: string }>)[0].text;
    expect(text).toContain('Hello from Grok.');
    expect(text).toContain('[2] https://b.example');
    expect(text).toContain('response_id: resp_123');
    expect(res.structuredContent).toMatchObject({ response_id: 'resp_123' });
    expect(JSON.parse(calls[0].init.body as string).previous_response_id).toBe('resp_prev');
  });

  test('ask_grok reports API failures as tool errors, not crashes', async () => {
    const client = await connect(mockFetch(429, { error: { message: 'rate limited' } }));
    const res = await client.callTool({ name: 'ask_grok', arguments: { prompt: 'hi' } });
    expect(res.isError).toBe(true);
    expect((res.content as Array<{ text: string }>)[0].text).toContain('rate limited');
  });
});
