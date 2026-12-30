# safe-sql-mcp

An MCP server for safe, read-only text-to-SQL over Postgres.

LLM agents are good at writing SQL and bad at knowing where the edges are.
`safe-sql-mcp` sits between the agent and your database and enforces the
edges in code, not in the prompt:

- **Read-only by construction** — only `SELECT` statements pass; writes,
  DDL, and multi-statement payloads are rejected before they reach Postgres.
- **Schema allowlist** — the agent can only see and query the tables and
  columns you explicitly expose.
- **Row and time limits** — every query gets a hard row cap and a
  statement timeout, so a bad join can't melt the database.
- **Audit trail** — optional Langfuse tracing of every query the agent
  ran, with latency and row counts.

## Status

Early development. v0.1 (core guardrails) is in progress:

- [x] Project scaffolding
- [ ] MCP server skeleton (stdio transport)
- [ ] Postgres connection + schema introspection tool
- [ ] SQL validation: reject non-`SELECT` statements
- [ ] Table/column allowlist
- [ ] Row limit + statement timeout enforcement
- [ ] Markdown table result formatting

Planned after v0.1: a pgvector similarity-search tool, Langfuse audit
logging, and a Docker Compose demo with a seeded database.

## Why

Built from production experience running RAG text-to-SQL for ESG reporting:
the model proposes, but deterministic guardrails should dispose. Prompts
ask nicely; parsers and allowlists enforce.

## License

MIT
