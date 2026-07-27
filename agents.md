# taskmaster-mcp

TypeScript MCP server (FastMCP + Express) exposing Jira tools to Claude, Cursor and
other MCP hosts. Ten tools covering ticket read/write, search, status transitions,
comments and AI-generated ticket content.

## Key commands

```bash
npm run dev       # ts-node src/index.ts, port 3000
npm run build     # tsc
npm test          # jest unit tests
npm run lint      # eslint
npm run test:jira # smoke-test all tools against a real board (server must be running)
```

Env vars: see `example.env`. `JIRA_API_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` and
`JIRA_PROJECT` are required; `ANTHROPIC_API_KEY` is needed only by the four
AI-backed tools.

## Architecture

Two processes in one: Express listens on `PORT` and proxies `/mcp` over loopback to
FastMCP on `PORT + 1000`. Express handles CORS, correlation IDs, `/health` and
credential resolution; FastMCP owns the MCP protocol and tool registry.

The server is **stateless** — there is no session store. Credentials arrive per
request as `x-jira-api-token` / `x-atlassian-email` / `x-jira-api-url` /
`x-jira-project` headers, get turned into a FastMCP `session` by the `authenticate`
callback in `src/index.ts`, and tools read them via `getJiraConfigFromContext`. When
`ALLOW_UNAUTHENTICATED_LOCAL=true`, localhost requests without headers fall back to
the `.env` values.

## Structure

- `src/index.ts` — server entry: FastMCP setup, tool registration, Express layer
- `src/server/tools/` — one file per MCP tool, each exporting a `register*Tool(server)`
- `src/utils/jira/` — `jira-client.ts` (REST), `jira-ticket.ts` (ADF ↔ markdown),
  `jira-utils.ts` (orchestration), `jira-relationship-resolver.ts` (epic/subtask graph)
- `src/utils/ai/` — Anthropic calls, with fallback to a lighter model on 529/503
- `src/utils/metrics/` — per-operation tracking
- `src/types/jira.ts` — Jira API and ADF types

## ADF

Jira stores rich text as Atlassian Document Format — a nested JSON tree — while the
MCP surface speaks markdown. `jira-ticket.ts` converts both ways and is where most
of the subtlety lives (tables, panels, code blocks, mention nodes). It is also the
most heavily tested module; if you change it, extend
`src/__tests__/unit/adf-to-markdown.test.ts` and friends.

## Conventions

- Jira access goes through `JiraClient`, constructed from the per-request config —
  never read Jira credentials from `process.env` inside a tool.
- Tools return `createErrorResponse(...)` rather than throwing.
- Log via `src/utils/logger` (never `console`); `logger.child({ ... })` binds context
  for a request. Correlation IDs are attached automatically by the middleware.
- Tools call `trackOperation(...)` on both the success and failure paths.
- Unit tests must run without network access or credentials.
