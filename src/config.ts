export interface VectorConfig {
  /** Table holding embeddings. Undefined disables semantic_search. */
  table: string | undefined;
  idColumn: string;
  textColumn: string | undefined;
  embeddingColumn: string;
}

export interface LangfuseConfig {
  publicKey: string | undefined;
  secretKey: string | undefined;
  host: string;
}

export interface Config {
  databaseUrl: string | undefined;
  /** Lower-cased table names the agent may query. Empty = allow all (dev only). */
  allowedTables: string[];
  /**
   * Column allowlist by table, lower-cased.
   * Parsed from ALLOWED_COLUMNS, e.g. "orders:id,total,city;customers:id,name".
   * A table with no entry keeps all of its columns visible.
   */
  allowedColumns: Record<string, string[]>;
  maxRows: number;
  statementTimeoutMs: number;
  schema: string;
  vector: VectorConfig;
  langfuse: LangfuseConfig;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function parseAllowedColumns(raw: string | undefined): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  if (!raw || raw.trim() === "") return result;
  for (const group of raw.split(";")) {
    const trimmed = group.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon === -1) {
      throw new Error(
        `ALLOWED_COLUMNS entries must look like "table:col1,col2", got "${trimmed}"`,
      );
    }
    const table = trimmed.slice(0, colon).trim().toLowerCase();
    const columns = trimmed
      .slice(colon + 1)
      .split(",")
      .map((c) => c.trim().toLowerCase())
      .filter(Boolean);
    if (!IDENTIFIER.test(table) || columns.length === 0 || columns.some((c) => !IDENTIFIER.test(c))) {
      throw new Error(`ALLOWED_COLUMNS entry "${trimmed}" has an invalid table or column name`);
    }
    result[table] = [...new Set([...(result[table] ?? []), ...columns])];
  }
  return result;
}

function parseIdentifier(raw: string | undefined, fallback: string, name: string): string {
  const value = raw?.trim() || fallback;
  if (!IDENTIFIER.test(value)) {
    throw new Error(`${name} must be a plain SQL identifier, got "${raw}"`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const allowedTables = (env.ALLOWED_TABLES ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  const vectorTable = env.VECTOR_TABLE?.trim().toLowerCase() || undefined;
  if (vectorTable !== undefined && !IDENTIFIER.test(vectorTable)) {
    throw new Error(`VECTOR_TABLE must be a plain SQL identifier, got "${env.VECTOR_TABLE}"`);
  }

  return {
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    allowedTables,
    allowedColumns: parseAllowedColumns(env.ALLOWED_COLUMNS),
    maxRows: parsePositiveInt(env.MAX_ROWS, 100, "MAX_ROWS"),
    statementTimeoutMs: parsePositiveInt(env.STATEMENT_TIMEOUT_MS, 5000, "STATEMENT_TIMEOUT_MS"),
    schema: env.DB_SCHEMA?.trim() || "public",
    vector: {
      table: vectorTable,
      idColumn: parseIdentifier(env.VECTOR_ID_COLUMN, "id", "VECTOR_ID_COLUMN"),
      textColumn: env.VECTOR_TEXT_COLUMN?.trim()
        ? parseIdentifier(env.VECTOR_TEXT_COLUMN, "", "VECTOR_TEXT_COLUMN")
        : undefined,
      embeddingColumn: parseIdentifier(env.VECTOR_EMBEDDING_COLUMN, "embedding", "VECTOR_EMBEDDING_COLUMN"),
    },
    langfuse: {
      publicKey: env.LANGFUSE_PUBLIC_KEY?.trim() || undefined,
      secretKey: env.LANGFUSE_SECRET_KEY?.trim() || undefined,
      host: (env.LANGFUSE_HOST?.trim() || "https://cloud.langfuse.com").replace(/\/+$/, ""),
    },
  };
}

export function requireDatabaseUrl(config: Config): string {
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env and fill it in.");
  }
  return config.databaseUrl;
}

/** Langfuse audit tracing is on only when both keys are set. */
export function langfuseEnabled(config: Config): boolean {
  return Boolean(config.langfuse.publicKey && config.langfuse.secretKey);
}
