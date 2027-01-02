import assert from "node:assert/strict";
import { test } from "node:test";
import { auditQuery } from "../src/audit.js";
import { loadConfig } from "../src/config.js";
import { SqlValidationError } from "../src/sql/validate.js";
import { buildVectorSearchQuery, validateEmbedding } from "../src/vector.js";

test("builds a parameterised pgvector query with config identifiers only", () => {
  const config = loadConfig({
    VECTOR_TABLE: "docs",
    VECTOR_TEXT_COLUMN: "body",
    MAX_ROWS: "50",
  });
  const query = buildVectorSearchQuery(config, [0.1, 0.2, 0.3], { limit: 5 });
  assert.equal(
    query.sql,
    "SELECT id, body, embedding <=> $1::vector AS distance FROM docs " +
      "ORDER BY embedding <=> $1::vector ASC LIMIT $2",
  );
  assert.deepEqual(query.params, ["[0.1,0.2,0.3]", 5]);
  assert.equal(query.table, "docs");
});

test("metric operators and the row cap", () => {
  const config = loadConfig({ VECTOR_TABLE: "docs", MAX_ROWS: "10" });
  assert.match(buildVectorSearchQuery(config, [1], { metric: "l2" }).sql, /<->/);
  assert.match(buildVectorSearchQuery(config, [1], { metric: "inner_product" }).sql, /<#>/);
  assert.equal(buildVectorSearchQuery(config, [1], { limit: 999 }).limit, 10);
  assert.equal(buildVectorSearchQuery(config, [1]).limit, 10);
});

test("semantic search refuses to run unconfigured or with a bad embedding", () => {
  assert.throws(() => buildVectorSearchQuery(loadConfig({}), [0.1]), /VECTOR_TABLE/);
  assert.throws(() => validateEmbedding([]), SqlValidationError);
  assert.throws(() => validateEmbedding([0.1, Number.NaN]), SqlValidationError);
  assert.throws(() => validateEmbedding("nope"), SqlValidationError);
  const config = loadConfig({ VECTOR_TABLE: "docs" });
  assert.throws(() => buildVectorSearchQuery(config, [0.1], { limit: 0 }), SqlValidationError);
});

test("column allowlist also gates the vector table columns", () => {
  const config = loadConfig({
    VECTOR_TABLE: "docs",
    VECTOR_TEXT_COLUMN: "body",
    ALLOWED_COLUMNS: "docs:id,embedding",
  });
  assert.throws(() => buildVectorSearchQuery(config, [0.1]), /body/);
  const ok = loadConfig({
    VECTOR_TABLE: "docs",
    VECTOR_TEXT_COLUMN: "body",
    ALLOWED_COLUMNS: "docs:id,body,embedding",
  });
  assert.doesNotThrow(() => buildVectorSearchQuery(ok, [0.1]));
});

test("audit is a no-op without both Langfuse keys", async () => {
  let called = false;
  const fetchFn = (async () => {
    called = true;
    return new Response("{}");
  }) as typeof fetch;
  await auditQuery(
    loadConfig({ LANGFUSE_PUBLIC_KEY: "pk-only" }),
    { tool: "run_query", sql: "SELECT 1", tables: [], durationMs: 1, ok: true },
    fetchFn,
  );
  assert.equal(called, false);
});

test("audit sends one trace and never leaks the database URL", async () => {
  let url = "";
  let init: RequestInit | undefined;
  const fetchFn = (async (input: string, options?: RequestInit) => {
    url = input;
    init = options;
    return new Response("{}");
  }) as unknown as typeof fetch;
  const config = loadConfig({
    DATABASE_URL: "postgres://user:secret@host:5432/db",
    LANGFUSE_PUBLIC_KEY: "pk-test",
    LANGFUSE_SECRET_KEY: "sk-test",
    LANGFUSE_HOST: "https://langfuse.example.com/",
  });
  await auditQuery(
    config,
    {
      tool: "run_query",
      sql: "SELECT id FROM orders",
      tables: ["orders"],
      rowCount: 3,
      durationMs: 12,
      ok: true,
    },
    fetchFn,
  );
  assert.equal(url, "https://langfuse.example.com/api/public/ingestion");
  const payload = JSON.parse(String(init?.body));
  assert.equal(payload.batch[0].type, "trace-create");
  assert.equal(payload.batch[0].body.input, "SELECT id FROM orders");
  assert.deepEqual(payload.batch[0].body.metadata.tables, ["orders"]);
  assert.ok(!String(init?.body).includes("secret@host"));
  const headers = init?.headers as Record<string, string>;
  assert.match(headers.Authorization, /^Basic /);
});

test("audit failures are swallowed", async () => {
  const fetchFn = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
  const config = loadConfig({
    LANGFUSE_PUBLIC_KEY: "pk-test",
    LANGFUSE_SECRET_KEY: "sk-test",
  });
  await assert.doesNotReject(() =>
    auditQuery(
      config,
      { tool: "semantic_search", tables: ["docs"], durationMs: 1, ok: false, error: "boom" },
      fetchFn,
    ),
  );
});
