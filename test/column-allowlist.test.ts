import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig, parseAllowedColumns } from "../src/config.js";
import {
  assertColumnsAllowed,
  SqlValidationError,
  validateSelect,
} from "../src/sql/validate.js";

const ALLOWLIST = { orders: ["id", "total", "city", "customer_id"], customers: ["id", "name"] };

function check(sql: string, allowlist = ALLOWLIST) {
  const validated = validateSelect(sql);
  assertColumnsAllowed(validated.sql, validated.tables, allowlist);
}

test("parses ALLOWED_COLUMNS into a per-table map", () => {
  assert.deepEqual(parseAllowedColumns("orders:id,total; customers: id, name"), {
    orders: ["id", "total"],
    customers: ["id", "name"],
  });
  assert.deepEqual(parseAllowedColumns(undefined), {});
  assert.deepEqual(parseAllowedColumns(""), {});
  assert.throws(() => parseAllowedColumns("orders"), /ALLOWED_COLUMNS/);
  assert.throws(() => parseAllowedColumns("orders:id;bad table:x"), /ALLOWED_COLUMNS/);
});

test("config carries the column allowlist, vector and langfuse settings", () => {
  const config = loadConfig({
    ALLOWED_COLUMNS: "orders:id,total",
    VECTOR_TABLE: "docs",
    VECTOR_TEXT_COLUMN: "body",
    LANGFUSE_PUBLIC_KEY: "pk-test",
  });
  assert.deepEqual(config.allowedColumns, { orders: ["id", "total"] });
  assert.equal(config.vector.table, "docs");
  assert.equal(config.vector.embeddingColumn, "embedding");
  assert.equal(config.vector.textColumn, "body");
  assert.equal(config.langfuse.host, "https://cloud.langfuse.com");
  assert.throws(() => loadConfig({ VECTOR_TABLE: "docs;drop" }), /VECTOR_TABLE/);
});

test("allowlisted columns pass, bare and qualified", () => {
  assert.doesNotThrow(() => check("SELECT id, total FROM orders WHERE city = 'Jaipur'"));
  assert.doesNotThrow(() =>
    check(
      "SELECT o.id, o.total, c.name FROM orders o JOIN customers c ON c.id = o.customer_id",
    ),
  );
  assert.doesNotThrow(() => check("SELECT count(*) AS n, sum(total) AS revenue FROM orders"));
  assert.doesNotThrow(() =>
    check("SELECT city, count(*) AS n FROM orders GROUP BY city ORDER BY n DESC LIMIT 5"),
  );
});

test("columns outside the allowlist are rejected", () => {
  assert.throws(() => check("SELECT id, margin FROM orders"), SqlValidationError);
  assert.throws(() => check("SELECT o.margin FROM orders o"), SqlValidationError);
  assert.throws(
    () => check("SELECT c.email FROM orders o JOIN customers c ON c.id = o.customer_id"),
    /customers\.email/,
  );
  assert.throws(() => check("SELECT total::numeric FROM orders WHERE margin > 0"), SqlValidationError);
});

test("SELECT * is rejected for restricted tables, multiplication is not", () => {
  assert.throws(() => check("SELECT * FROM orders"), /SELECT \*/);
  assert.throws(() => check("SELECT o.* FROM orders o"), /SELECT \*/);
  assert.doesNotThrow(() => check("SELECT total * 2 AS doubled FROM orders"));
});

test("no allowlist entry means no column restriction for that table", () => {
  assert.doesNotThrow(() => check("SELECT anything, goes FROM products", ALLOWLIST));
  // One restricted and one unrestricted table: qualified refs still checked,
  // bare names are left alone because they could belong to either table.
  assert.doesNotThrow(() =>
    check("SELECT p.sku, o.total FROM products p JOIN orders o ON o.id = p.id"),
  );
  assert.throws(
    () => check("SELECT o.margin FROM products p JOIN orders o ON o.id = p.id"),
    SqlValidationError,
  );
});
