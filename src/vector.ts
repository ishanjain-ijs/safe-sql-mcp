import type { Config } from "./config.js";
import { SqlValidationError } from "./sql/validate.js";

/**
 * pgvector similarity search, built as a parameterised query.
 *
 * The agent supplies only an embedding vector, a limit and a distance
 * metric. Table and column names come from server config (validated as
 * plain identifiers at startup), never from the agent, and the embedding
 * itself is sent as a bound parameter, so there is no SQL for the model
 * to inject into here.
 */

export type DistanceMetric = "cosine" | "l2" | "inner_product";

const OPERATORS: Record<DistanceMetric, string> = {
  cosine: "<=>",
  l2: "<->",
  inner_product: "<#>",
};

export const MAX_EMBEDDING_DIMENSIONS = 16000;

export function validateEmbedding(embedding: unknown): number[] {
  if (!Array.isArray(embedding) || embedding.length === 0) {
    throw new SqlValidationError("embedding must be a non-empty array of numbers.");
  }
  if (embedding.length > MAX_EMBEDDING_DIMENSIONS) {
    throw new SqlValidationError(
      `embedding has ${embedding.length} dimensions, max is ${MAX_EMBEDDING_DIMENSIONS}.`,
    );
  }
  for (const value of embedding) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new SqlValidationError("embedding must contain only finite numbers.");
    }
  }
  return embedding as number[];
}

export interface VectorSearchQuery {
  sql: string;
  params: [string, number];
  table: string;
  limit: number;
}

export function buildVectorSearchQuery(
  config: Config,
  embedding: unknown,
  options: { limit?: number; metric?: DistanceMetric } = {},
): VectorSearchQuery {
  const { table, idColumn, textColumn, embeddingColumn } = config.vector;
  if (!table) {
    throw new SqlValidationError(
      "semantic_search is not configured. Set VECTOR_TABLE (and optionally " +
        "VECTOR_ID_COLUMN, VECTOR_TEXT_COLUMN, VECTOR_EMBEDDING_COLUMN) to enable it.",
    );
  }

  const vector = validateEmbedding(embedding);
  const metric = options.metric ?? "cosine";
  const operator = OPERATORS[metric];
  if (!operator) {
    throw new SqlValidationError(`Unknown distance metric "${String(metric)}".`);
  }

  const requested = options.limit ?? Math.min(10, config.maxRows);
  if (!Number.isInteger(requested) || requested <= 0) {
    throw new SqlValidationError("limit must be a positive integer.");
  }
  const limit = Math.min(requested, config.maxRows);

  // If a column allowlist covers the vector table, the columns this tool
  // reads must be on it, same as for run_query.
  const allowed = config.allowedColumns[table];
  if (allowed?.length) {
    const needed = [idColumn, embeddingColumn, ...(textColumn ? [textColumn] : [])];
    const missing = needed.filter((c) => !allowed.includes(c.toLowerCase()));
    if (missing.length > 0) {
      throw new SqlValidationError(
        `Column(s) ${missing.join(", ")} on ${table} are not in the column allowlist, ` +
          "so semantic_search cannot use them.",
      );
    }
  }

  const selectColumns = textColumn
    ? `${idColumn}, ${textColumn}, ${embeddingColumn} ${operator} $1::vector AS distance`
    : `${idColumn}, ${embeddingColumn} ${operator} $1::vector AS distance`;
  const sql =
    `SELECT ${selectColumns} FROM ${table} ` +
    `ORDER BY ${embeddingColumn} ${operator} $1::vector ASC LIMIT $2`;

  return { sql, params: [`[${vector.join(",")}]`, limit], table, limit };
}
