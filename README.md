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
- **Column allowlist**: with `ALLOWED_COLUMNS` set, listed tables expose
  only the columns you name. `SELECT *` is rejected for them, other
  columns are refused, and `describe_table` hides them entirely.
- **Row and time limits**: every query gets a hard row cap and a statement
  timeout, so a bad join can't melt the database.
- **Semantic search**: an optional pgvector tool where the agent supplies
  only an embedding, never SQL.
- **Audit trail**: optional Langfuse tracing of every query the agent runs.
- **Readable results**: rows come back as a markdown table.

## Tools

| Tool | What it does |
| --- | --- |
| `ping` | Liveness check + current guardrail settings |
| `list_tables` | Tables the agent is allowed to query |
| `describe_table` | Columns and types for one allowed table |
| `run_query` | Run one validated `SELECT`, capped and timed out |
| `semantic_search` | Nearest rows by embedding distance (pgvector, opt-in) |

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
        "ALLOWED_COLUMNS": "orders:id,total,city,created_at;customers:id,name,city",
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

## Column allowlist

`ALLOWED_COLUMNS` takes `table:col1,col2;table2:col1` groups. For a listed
table:

- `SELECT *` and `SELECT t.*` are rejected, name columns explicitly
  (`COUNT(*)` still works).
- Qualified (`orders.margin`) and bare (`margin`) references to columns
  outside the list are rejected.
- `describe_table` only shows allowlisted columns.

Tables with no entry keep all columns visible. The check is conservative,
like the rest of the validator: it is not a full SQL parser, and the
read-only transaction plus a read-only DB user remain the last line of
defence.

## Semantic search (pgvector)

Set `VECTOR_TABLE` to a table with an embedding column (plus optionally
`VECTOR_ID_COLUMN`, `VECTOR_TEXT_COLUMN`, `VECTOR_EMBEDDING_COLUMN`) to
enable `semantic_search`. The agent passes an embedding array, an optional
limit (capped by `MAX_ROWS`) and a metric (`cosine`, `l2`,
`inner_product`). Table and column names come from server config and the
embedding is a bound parameter, so there is no agent-written SQL in this
path at all. If a column allowlist covers the vector table, the columns
the tool reads must be on it.

## Langfuse audit tracing

Set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` (and `LANGFUSE_HOST`
for self-hosted) and every `run_query` / `semantic_search` sends one
trace to Langfuse: SQL text or vector table, tables touched, row count,
duration and outcome, including rejected queries. The database URL and
credentials are never sent. Tracing is fire-and-forget with a short
timeout, so a Langfuse outage never fails a query. Note that SQL text
does leave your machine when this is on; leave it off if that matters.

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
npm test          # guardrail, config, formatting, vector and audit tests
npm run typecheck
npm run dev       # run from TypeScript sources
```

## Status

- [x] v0.1: MCP server, SQL guardrails, table allowlist, row/time limits,
      markdown results, Docker + compose demo, CI
- [x] v0.2: column-level allowlist, pgvector `semantic_search`, optional
      Langfuse audit tracing

Planned next: example prompts and demo polish, submission to MCP server
lists, and an HTTP transport option.

## Why

Built from production experience running RAG text-to-SQL for ESG reporting:
the model proposes, but deterministic guardrails should dispose. Prompts
ask nicely; parsers and allowlists enforce.

## License

MIT
