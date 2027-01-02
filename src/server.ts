import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { auditQuery } from "./audit.js";
import { langfuseEnabled, type Config } from "./config.js";
import { describeTable, listTables, runReadOnlyQuery } from "./db.js";
import { toMarkdownTable } from "./format.js";
import {
  applyRowLimit,
  assertColumnsAllowed,
  assertTablesAllowed,
  validateSelect,
} from "./sql/validate.js";
import { buildVectorSearchQuery } from "./vector.js";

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
  const server = new McpServer({ name: "safe-sql-mcp", version: "0.2.0" });

  server.tool("ping", "Check the server is alive and see its guardrail settings.", {}, async () =>
    text(
      [
        "pong",
        `maxRows=${config.maxRows}`,
        `statementTimeoutMs=${config.statementTimeoutMs}`,
        `allowedTables=${config.allowedTables.length ? config.allowedTables.join(",") : "(all)"}`,
        `columnAllowlistTables=${Object.keys(config.allowedColumns).join(",") || "(none)"}`,
        `semanticSearch=${config.vector.table ? `on (${config.vector.table})` : "off"}`,
        `langfuseAudit=${langfuseEnabled(config) ? "on" : "off"}`,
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
    "Show columns and types for one allowed table. Columns outside the " +
      "column allowlist are hidden.",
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
    "Run a single read-only SELECT query. Writes, DDL, multiple statements, " +
      "tables outside the allowlist and columns outside the column " +
      "allowlist are rejected. Results are capped " +
      `at ${config.maxRows} rows and returned as a markdown table.`,
    { sql: z.string().min(1).describe("A single SELECT statement") },
    async ({ sql }) => {
      const started = Date.now();
      let tables: string[] = [];
      try {
        const validated = validateSelect(sql);
        tables = validated.tables;
        assertTablesAllowed(validated.tables, config.allowedTables);
        assertColumnsAllowed(validated.sql, validated.tables, config.allowedColumns);
        const rows = await runReadOnlyQuery(config, applyRowLimit(validated.sql, config.maxRows));
        await auditQuery(config, {
          tool: "run_query",
          sql: validated.sql,
          tables,
          rowCount: rows.length,
          durationMs: Date.now() - started,
          ok: true,
        });
        const note =
          rows.length === config.maxRows
            ? `\n\n_Showing first ${config.maxRows} rows (row cap reached)._`
            : "";
        return text(toMarkdownTable(rows) + note);
      } catch (err) {
        await auditQuery(config, {
          tool: "run_query",
          sql,
          tables,
          durationMs: Date.now() - started,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return errorText(err);
      }
    },
  );

  server.tool(
    "semantic_search",
    "Find the rows whose embedding is closest to the given vector " +
      "(pgvector). Only available when the server is configured with " +
      "VECTOR_TABLE. Returns id, text (if configured) and distance, " +
      "closest first.",
    {
      embedding: z.array(z.number()).min(1).describe("Query embedding vector"),
      limit: z.number().int().positive().optional().describe("Max rows to return"),
      metric: z
        .enum(["cosine", "l2", "inner_product"])
        .optional()
        .describe("Distance metric, default cosine"),
    },
    async ({ embedding, limit, metric }) => {
      const started = Date.now();
      let table = config.vector.table ?? "";
      try {
        const query = buildVectorSearchQuery(config, embedding, { limit, metric });
        table = query.table;
        assertTablesAllowed([query.table], config.allowedTables);
        const rows = await runReadOnlyQuery(config, query.sql, query.params);
        await auditQuery(config, {
          tool: "semantic_search",
          tables: [query.table],
          rowCount: rows.length,
          durationMs: Date.now() - started,
          ok: true,
        });
        return text(toMarkdownTable(rows));
      } catch (err) {
        await auditQuery(config, {
          tool: "semantic_search",
          tables: table ? [table] : [],
          durationMs: Date.now() - started,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return errorText(err);
      }
    },
  );

  return server;
}
