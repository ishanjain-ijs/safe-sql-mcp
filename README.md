# safe-sql-mcp

An MCP server for safe, read-only text-to-SQL over Postgres.

LLM agents are good at writing SQL and bad at knowing where the edges are.
`safe-sql-mcp` sits between the agent and your database and enforces the
edges in code, not in the prompt:

- **Read-only by construction**: only a single `SELECT` (or `WITH ... SELECT`)
  passes; writes, DDL, locking clauses and multi-statement payloads are
  rejected before they reach Postgres, and queries run inside a
  `READ ONLY` transaction as a second line of defence.
- **Schema allowlist**: the agent can only see and query the tables you
  explicitly expose via `ALLOWED_TABLES`.
- **Row and time limits**: every query gets a hard row cap and a statement
  timeout, so a bad join can't melt the database.
- **Readable results**: rows come back as a markdown table.

## Tools

| Tool | What it does |
| --- | --- |
| `ping` | Liveness check + current guardrail settings |
| `list_tables` | Tables the agent is allowed to query |
| `describe_table` | Columns and types for one allowed table |
| `run_query` | Run one validated `SELECT`, capped and timed out |

## Quick start

```bash
npm install
npm run build
cp .env.example .env   # set DATABASE_URL, ALLOWED_TABLES
npm start
```

Add it to your MCP client (Claude Desktop, Cursor, etc.):

```json
{
  "mcpServers": {
    "safe-sql": {
      "command": "node",
      "args": ["/path/to/safe-sql-mcp/dist/index.js"],
      "env": {
        "DATABASE_URL": "postgres://readonly:password@localhost:5432/mydb",
        "ALLOWED_TABLES": "orders,customers,products",
        "MAX_ROWS": "100",
        "STATEMENT_TIMEOUT_MS": "5000"
      }
    }
  }
}
```

Then ask things like: *"Which city ordered the most fabric last month?"*
The agent inspects the schema with `list_tables` / `describe_table` and
answers with `run_query`. Anything outside the guardrails is refused with
a clear error the model can react to.

## Configuration

See [.env.example](.env.example). In production, point `DATABASE_URL` at a
read-only Postgres user and always set `ALLOWED_TABLES` (empty means all
tables, which is fine for local dev only).

## Deploy

Docker (stdio transport, so it runs next to your MCP client or agent):

```bash
docker build -t safe-sql-mcp .
docker run -i --rm \
  -e DATABASE_URL=postgres://readonly:password@host:5432/mydb \
  -e ALLOWED_TABLES=orders,customers \
  safe-sql-mcp
```

Demo with a seeded Postgres:

```bash
docker compose up --build
```

Cloud: the image runs anywhere containers run (Fly.io, Railway, a small
VM). Because MCP here is stdio, you typically co-locate it with the agent
process rather than exposing a public port; keep `DATABASE_URL` in the
platform's secret store.

## Development

```bash
npm test          # guardrail + config + formatting tests
npm run typecheck
npm run dev       # run from TypeScript sources
```

## Status

v0.1 core guardrails are done:

- [x] Project scaffolding
- [x] MCP server skeleton (stdio transport)
- [x] Postgres connection + schema introspection tools
- [x] SQL validation: reject non-`SELECT` statements
- [x] Table allowlist
- [x] Row limit + statement timeout enforcement
- [x] Markdown table result formatting
- [x] Docker + compose demo, CI

Planned next: a pgvector similarity-search tool, optional Langfuse audit
logging of every query, and column-level allowlists.

## Why

Built from production experience running RAG text-to-SQL for ESG reporting:
the model proposes, but deterministic guardrails should dispose. Prompts
ask nicely; parsers and allowlists enforce.

## License

MIT
