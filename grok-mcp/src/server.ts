import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { XaiClient, XaiError, type AskResult } from './xai.ts';

function formatAnswer(r: AskResult): string {
  const parts = [r.text || '(Grok returned no text)'];
  if (r.citations.length) {
    parts.push('', 'Sources:', ...r.citations.map((u, i) => `[${i + 1}] ${u}`));
  }
  parts.push('', `---`, `response_id: ${r.responseId}${r.model ? `  model: ${r.model}` : ''}`);
  parts.push('Pass response_id as conversation_id to keep talking in the same thread.');
  return parts.join('\n');
}

function errorResult(err: unknown) {
  const msg = err instanceof XaiError || err instanceof Error ? err.message : String(err);
  return { isError: true, content: [{ type: 'text' as const, text: msg }] };
}

export function createServer(client: XaiClient): McpServer {
  const server = new McpServer({ name: 'grok', version: '0.1.0' });

  server.registerTool(
    'ask_grok',
    {
      title: 'Ask Grok',
      description:
        "Send a prompt to xAI's Grok and get its answer. Use for a second opinion, " +
        'a different model\'s take, or (with web_search / x_search) fresh information from ' +
        'the web or posts on X. Returns a response_id; pass it back as conversation_id to continue the thread. ' +
        'Each call spends the user\'s xAI credits; searches cost extra.',
      inputSchema: {
        prompt: z.string().min(1).describe('The message to send to Grok.'),
        instructions: z.string().optional().describe('System-style instructions for how Grok should answer.'),
        conversation_id: z
          .string()
          .optional()
          .describe('response_id from an earlier ask_grok call, to continue that conversation.'),
        model: z.string().optional().describe('xAI model id. Defaults to GROK_MODEL or grok-4.7.'),
        web_search: z.boolean().optional().describe('Let Grok search the web and cite sources.'),
        x_search: z.boolean().optional().describe('Let Grok search posts on X and cite them.'),
        reasoning_effort: z.enum(['low', 'medium', 'high']).optional(),
        max_output_tokens: z.number().int().positive().optional(),
        temperature: z.number().min(0).max(2).optional(),
      },
    },
    async (args) => {
      try {
        const r = await client.ask({
          prompt: args.prompt,
          instructions: args.instructions,
          previousResponseId: args.conversation_id,
          model: args.model,
          webSearch: args.web_search,
          xSearch: args.x_search,
          reasoningEffort: args.reasoning_effort,
          maxOutputTokens: args.max_output_tokens,
          temperature: args.temperature,
        });
        return {
          content: [{ type: 'text' as const, text: formatAnswer(r) }],
          structuredContent: {
            text: r.text,
            response_id: r.responseId,
            model: r.model,
            citations: r.citations,
          },
        };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  server.registerTool(
    'grok_list_models',
    {
      title: 'List Grok models',
      description: 'List the xAI model ids this API key can use. Free (no tokens spent).',
      inputSchema: {},
    },
    async () => {
      try {
        const models = await client.listModels();
        return { content: [{ type: 'text' as const, text: models.join('\n') || '(no models returned)' }] };
      } catch (err) {
        return errorResult(err);
      }
    },
  );

  return server;
}
