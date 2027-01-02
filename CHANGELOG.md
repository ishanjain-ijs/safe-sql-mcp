# Changelog

## 0.2.0

- Column-level allowlist via `ALLOWED_COLUMNS`
  (`orders:id,total,city;customers:id,name`). For a listed table,
  `SELECT *` is rejected, qualified and bare references to other columns
  are refused, and `describe_table` hides non-allowlisted columns so the
  agent cannot learn they exist.
- `semantic_search` tool for pgvector tables, enabled by setting
  `VECTOR_TABLE`. The agent supplies only an embedding, a limit and a
  distance metric (cosine, l2, inner product); table and column names
  come from server config and the embedding is a bound parameter.
- Optional Langfuse audit tracing: with `LANGFUSE_PUBLIC_KEY` and
  `LANGFUSE_SECRET_KEY` set, every `run_query` and `semantic_search`
  sends one trace with the SQL or table, row count, duration and
  outcome. Audit failures never fail a query.
- `ping` now reports column allowlist, semantic search and audit status.
- 13 new tests covering the column allowlist, vector query building and
  audit payloads.

## 0.1.0

- MCP server over stdio with `ping`, `list_tables`, `describe_table` and
  `run_query` tools.
- SQL guardrails: single SELECT only, writes/DDL/multi-statement rejected,
  table allowlist, hard row cap, statement timeout, read-only transaction.
- Markdown table results.
- Dockerfile, docker-compose demo with seeded Postgres, CI on every PR.
