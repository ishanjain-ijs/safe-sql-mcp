export interface Config {
  databaseUrl: string | undefined;
  /** Lower-cased table names the agent may query. Empty = allow all (dev only). */
  allowedTables: string[];
  maxRows: number;
  statementTimeoutMs: number;
  schema: string;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const allowedTables = (env.ALLOWED_TABLES ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  return {
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    allowedTables,
    maxRows: parsePositiveInt(env.MAX_ROWS, 100, "MAX_ROWS"),
    statementTimeoutMs: parsePositiveInt(env.STATEMENT_TIMEOUT_MS, 5000, "STATEMENT_TIMEOUT_MS"),
    schema: env.DB_SCHEMA?.trim() || "public",
  };
}

export function requireDatabaseUrl(config: Config): string {
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }
  return config.databaseUrl;
}
