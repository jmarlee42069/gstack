# grok-mcp

An MCP server that lets Claude talk to xAI's Grok. Claude can ask Grok for a second
opinion, keep a multi-turn thread going, and have Grok search the live web or posts on X
and come back with sources.

It uses xAI's Responses API (`https://api.x.ai/v1/responses`), the endpoint xAI recommends.
No SDK, just `fetch`, so the whole thing is about 250 lines.

## Tools

| Tool | What it does | Cost |
|------|--------------|------|
| `ask_grok` | Send a prompt, get Grok's answer plus a `response_id`. Options: `instructions`, `conversation_id` (continue a thread), `model`, `web_search`, `x_search`, `reasoning_effort`, `max_output_tokens`, `temperature`. | Tokens on your xAI key. Searches cost extra. |
| `grok_list_models` | List the model ids your key can use. | Free |

## Setup

1. Get an API key at https://console.x.ai.
2. Install deps: `cd grok-mcp && bun install`
3. Register it with Claude Code:

```bash
claude mcp add grok --env XAI_API_KEY=xai-... -- bun run /absolute/path/to/grok-mcp/src/index.ts
```

Or in Claude Desktop's `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "grok": {
      "command": "bun",
      "args": ["run", "/absolute/path/to/grok-mcp/src/index.ts"],
      "env": { "XAI_API_KEY": "xai-..." }
    }
  }
}
```

Then ask Claude things like "ask Grok what it thinks of this function" or
"have Grok search X for reactions to the launch".

## Config (env vars)

| Var | Default | Notes |
|-----|---------|-------|
| `XAI_API_KEY` | (required) | Never logged. |
| `GROK_MODEL` | `grok-4.7` | Default model for `ask_grok`. |
| `XAI_BASE_URL` | `https://api.x.ai/v1` | For proxies. |
| `GROK_TIMEOUT_MS` | `300000` | Reasoning + search calls can be slow. |

## Notes

- Responses are stored on xAI's side (`store: true`) so `conversation_id` works.
  Don't send anything you wouldn't want retained by xAI.
- Search results and Grok's answers come from the open web. Treat them as untrusted input.

## Development

```bash
bun test test/      # mocked HTTP + in-memory MCP round trip, no key needed
bunx tsc --noEmit   # typecheck
```
