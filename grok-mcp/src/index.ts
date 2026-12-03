#!/usr/bin/env bun
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server.ts';
import { XaiClient } from './xai.ts';

const apiKey = process.env.XAI_API_KEY;
if (!apiKey) {
  // stderr only: stdout is the MCP protocol channel.
  console.error('grok-mcp: XAI_API_KEY is not set. Get one at https://console.x.ai and pass it in the MCP server env.');
  process.exit(1);
}

const client = new XaiClient({
  apiKey,
  baseUrl: process.env.XAI_BASE_URL,
  defaultModel: process.env.GROK_MODEL,
  timeoutMs: process.env.GROK_TIMEOUT_MS ? Number(process.env.GROK_TIMEOUT_MS) : undefined,
});

const server = createServer(client);
await server.connect(new StdioServerTransport());
console.error('grok-mcp: ready on stdio');
