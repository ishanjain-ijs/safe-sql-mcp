# Changelog

## 0.1.0

- MCP server over stdio with `ping`, `list_tables`, `describe_table` and
  `run_query` tools.
- SQL guardrails: single SELECT only, writes/DDL/multi-statement rejected,
  table allowlist, hard row cap, statement timeout, read-only transaction.
- Markdown table results.
- Dockerfile, docker-compose demo with seeded Postgres, CI on every PR.
