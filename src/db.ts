import pg from "pg";
import { requireDatabaseUrl, type Config } from "./config.js";

let pool: pg.Pool | undefined;

export function getPool(config: Config): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: requireDatabaseUrl(config), max: 5 });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

export interface ColumnInfo {
  column_name: string;
  data_type: string;
  is_nullable: string;
}

export async function listTables(config: Config): Promise<string[]> {
  const { rows } = await getPool(config).query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = $1 AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
    [config.schema],
  );
  const names = rows.map((r) => r.table_name);
  if (config.allowedTables.length === 0) return names;
  const allowed = new Set(config.allowedTables);
  return names.filter((n) => allowed.has(n.toLowerCase()));
}

export async function describeTable(config: Config, table: string): Promise<ColumnInfo[]> {
  const { rows } = await getPool(config).query<ColumnInfo>(
    `SELECT column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2
     ORDER BY ordinal_position`,
    [config.schema, table],
  );
  // A column allowlist hides the other columns from the agent entirely,
  // so it cannot even learn that a sensitive column exists.
  const allowed = config.allowedColumns[table.toLowerCase()];
  if (!allowed?.length) return rows;
  const allowedSet = new Set(allowed);
  return rows.filter((r) => allowedSet.has(r.column_name.toLowerCase()));
}

/**
 * Run a validated query inside a read-only transaction with a statement
 * timeout. The read-only transaction is the last line of defence: even if
 * validation missed something, Postgres itself refuses writes.
 * Values the agent controls go through bound parameters, never string
 * interpolation.
 */
export async function runReadOnlyQuery(
  config: Config,
  sql: string,
  params: unknown[] = [],
): Promise<Record<string, unknown>[]> {
  const client = await getPool(config).connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    await client.query(`SET LOCAL statement_timeout = ${config.statementTimeoutMs}`);
    const result = await client.query(sql, params as never[]);
    await client.query("COMMIT");
    return result.rows as Record<string, unknown>[];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
