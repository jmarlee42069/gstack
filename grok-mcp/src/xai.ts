/**
 * Minimal xAI client for the Responses API (https://api.x.ai/v1/responses).
 * Plain fetch, no SDK, so the server stays small and the HTTP layer is easy to mock.
 */

export const DEFAULT_BASE_URL = 'https://api.x.ai/v1';
export const DEFAULT_MODEL = 'grok-4.7';

export interface AskOptions {
  prompt: string;
  instructions?: string;
  model?: string;
  /** Continue a stored conversation (the response_id from an earlier ask). */
  previousResponseId?: string;
  webSearch?: boolean;
  xSearch?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
  temperature?: number;
}

export interface AskResult {
  text: string;
  responseId: string;
  model: string;
  citations: string[];
  usage?: Record<string, unknown>;
}

export interface XaiClientConfig {
  apiKey: string;
  baseUrl?: string;
  defaultModel?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class XaiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'XaiError';
  }
}

export class XaiClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly defaultModel: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: XaiClientConfig) {
    if (!cfg.apiKey) throw new XaiError('XAI_API_KEY is not set');
    this.apiKey = cfg.apiKey;
    this.baseUrl = (cfg.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.defaultModel = cfg.defaultModel ?? DEFAULT_MODEL;
    this.timeoutMs = cfg.timeoutMs ?? 300_000;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  async ask(opts: AskOptions): Promise<AskResult> {
    const tools: Array<{ type: string }> = [];
    if (opts.webSearch) tools.push({ type: 'web_search' });
    if (opts.xSearch) tools.push({ type: 'x_search' });

    const body: Record<string, unknown> = {
      model: opts.model ?? this.defaultModel,
      input: [{ role: 'user', content: opts.prompt }],
      // Stored so the caller can continue the thread with previous_response_id.
      store: true,
    };
    if (opts.instructions) body.instructions = opts.instructions;
    if (opts.previousResponseId) body.previous_response_id = opts.previousResponseId;
    if (tools.length) body.tools = tools;
    if (opts.reasoningEffort) body.reasoning = { effort: opts.reasoningEffort };
    if (opts.maxOutputTokens !== undefined) body.max_output_tokens = opts.maxOutputTokens;
    if (opts.temperature !== undefined) body.temperature = opts.temperature;

    const json = await this.request('POST', '/responses', body);
    return parseResponse(json);
  }

  async listModels(): Promise<string[]> {
    const json = (await this.request('GET', '/models')) as { data?: Array<{ id?: string }> };
    return (json.data ?? []).map((m) => m.id).filter((id): id is string => !!id).sort();
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const raw = await res.text();
    if (!res.ok) {
      throw new XaiError(`xAI API ${res.status}: ${extractErrorMessage(raw)}`, res.status);
    }
    try {
      return JSON.parse(raw);
    } catch {
      throw new XaiError(`xAI API returned non-JSON body: ${raw.slice(0, 200)}`);
    }
  }
}

function extractErrorMessage(raw: string): string {
  try {
    const j = JSON.parse(raw) as { error?: unknown; message?: unknown };
    if (typeof j.error === 'string') return j.error;
    if (j.error && typeof (j.error as { message?: unknown }).message === 'string') {
      return (j.error as { message: string }).message;
    }
    if (typeof j.message === 'string') return j.message;
  } catch {
    // not JSON; fall through to the raw text
  }
  return raw.slice(0, 500) || '(empty body)';
}

interface RawContent {
  type?: string;
  text?: string;
  annotations?: Array<{ type?: string; url?: string }>;
}

/** Pull text + citations out of a Responses API payload. Exported for tests. */
export function parseResponse(json: unknown): AskResult {
  const r = json as {
    id?: string;
    model?: string;
    output_text?: string;
    output?: Array<{ type?: string; content?: RawContent[] }>;
    citations?: unknown[];
    usage?: Record<string, unknown>;
  };

  const texts: string[] = [];
  const citations = new Set<string>();

  for (const item of r.output ?? []) {
    if (item.type !== 'message') continue;
    for (const c of item.content ?? []) {
      if (c.type === 'output_text' && typeof c.text === 'string') texts.push(c.text);
      for (const a of c.annotations ?? []) {
        if (a.type === 'url_citation' && a.url) citations.add(a.url);
      }
    }
  }
  for (const c of r.citations ?? []) {
    if (typeof c === 'string') citations.add(c);
    else if (c && typeof (c as { url?: unknown }).url === 'string') citations.add((c as { url: string }).url);
  }

  const text = texts.length ? texts.join('\n\n') : (r.output_text ?? '');
  return {
    text,
    responseId: r.id ?? '',
    model: r.model ?? '',
    citations: [...citations],
    usage: r.usage,
  };
}
