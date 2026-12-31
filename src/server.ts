import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Config } from "./config.js";
import { describeTable, listTables, runReadOnlyQuery } from "./db.js";
import { toMarkdownTable } from "./format.js";
import { applyRowLimit, assertTablesAllowed, validateSelect } from "./sql/validate.js";

function text(content: string) {
  return { content: [{ type: "text" as const, text: content }] };
}

function errorText(err: unknown) {
  return {
    content: [{ type: "text" as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
    isError: true,
  };
}

export function createServer(config: Config): McpServer {
  const server = new McpServer({ name: "safe-sql-mcp", version: "0.1.0" });

  server.tool("ping", "Check the server is alive and see its guardrail settings.", {}, async () =>
    text(
      [
        "pong",
        `maxRows=${config.maxRows}`,
        `statementTimeoutMs=${config.statementTimeoutMs}`,
        `allowedTables=${config.allowedTables.length ? config.allowedTables.join(",") : "(all)"}`,
        `databaseConfigured=${Boolean(config.databaseUrl)}`,
      ].join("\n"),
    ),
  );

  server.tool(
    "list_tables",
    "List tables the agent is allowed to query.",
    {},
    async () => {
      try {
        const tables = await listTables(config);
        return text(tables.length ? tables.join("\n") : "No tables available.");
      } catch (err) {
        return errorText(err);
      }
    },
  );

  server.tool(
    "describe_table",
    "Show columns and types for one allowed table.",
    { table: z.string().min(1).describe("Table name, e.g. orders") },
    async ({ table }) => {
      try {
        assertTablesAllowed([table.toLowerCase()], config.allowedTables);
        const columns = await describeTable(config, table);
        if (columns.length === 0) return errorText(new Error(`Table "${table}" not found.`));
        return text(toMarkdownTable(columns as unknown as Record<string, unknown>[]));
      } catch (err) {
        return errorText(err);
      }
    },
  );

  server.tool(
    "run_query",
    "Run a single read-only SELECT query. Writes, DDL, multiple statements " +
      "and tables outside the allowlist are rejected. Results are capped " +
      `at ${config.maxRows} rows and returned as a markdown table.`,
    { sql: z.string().min(1).describe("A single SELECT statement") },
    async ({ sql }) => {
      try {
        const validated = validateSelect(sql);
        assertTablesAllowed(validated.tables, config.allowedTables);
        const rows = await runReadOnlyQuery(config, applyRowLimit(validated.sql, config.maxRows));
        const note =
          rows.length === config.maxRows
            ? `\n\n_Showing first ${config.maxRows} rows (row cap reached)._`
            : "";
        return text(toMarkdownTable(rows) + note);
      } catch (err) {
        return errorText(err);
      }
    },
  );

  return server;
}
