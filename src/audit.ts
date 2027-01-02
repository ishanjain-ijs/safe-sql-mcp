import { randomUUID } from "node:crypto";
import { langfuseEnabled, type Config } from "./config.js";

/**
 * Optional Langfuse audit tracing for every tool call that touches data.
 *
 * Off unless LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are both set.
 * When on, each run_query / semantic_search sends one trace to Langfuse
 * with the SQL (or vector table), tables touched, row count, duration and
 * outcome, so there is a reviewable record of what the agent asked the
 * database. The database URL and credentials are never included.
 *
 * Audit failures never fail the query: a tracing outage should not take
 * the data path down with it.
 */

export interface AuditEvent {
  tool: "run_query" | "semantic_search";
  /** SQL text for run_query. Never set for semantic_search. */
  sql?: string;
  tables: string[];
  rowCount?: number;
  durationMs: number;
  ok: boolean;
  error?: string;
}

type FetchFn = typeof fetch;

export async function auditQuery(
  config: Config,
  event: AuditEvent,
  fetchFn: FetchFn = fetch,
): Promise<void> {
  if (!langfuseEnabled(config)) return;
  const { publicKey, secretKey, host } = config.langfuse;
  const traceId = randomUUID();
  const body = {
    batch: [
      {
        id: randomUUID(),
        timestamp: new Date().toISOString(),
        type: "trace-create",
        body: {
          id: traceId,
          name: `safe-sql-mcp.${event.tool}`,
          input: event.sql ?? { tables: event.tables },
          output: event.ok ? { rowCount: event.rowCount ?? null } : { error: event.error ?? "unknown" },
          metadata: {
            tool: event.tool,
            tables: event.tables,
            durationMs: event.durationMs,
            ok: event.ok,
          },
          tags: ["safe-sql-mcp", event.tool],
        },
      },
    ],
  };
  try {
    await fetchFn(`${host}/api/public/ingestion`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // Deliberately swallowed, see the module comment.
  }
}
