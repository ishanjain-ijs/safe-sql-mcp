import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyRowLimit,
  assertTablesAllowed,
  SqlValidationError,
  validateSelect,
} from "../src/sql/validate.js";

test("accepts a plain SELECT and extracts tables", () => {
  const q = validateSelect("SELECT id, total FROM orders JOIN customers ON customers.id = orders.customer_id");
  assert.deepEqual(q.tables.sort(), ["customers", "orders"]);
});

test("accepts WITH ... SELECT and a trailing semicolon", () => {
  const q = validateSelect("WITH recent AS (SELECT * FROM orders) SELECT * FROM recent;");
  assert.ok(q.tables.includes("orders"));
});

test("keywords inside string literals do not trigger rejection", () => {
  assert.doesNotThrow(() => validateSelect("SELECT * FROM notes WHERE body = 'please delete this; drop it'"));
});

test("rejects writes and DDL", () => {
  for (const sql of [
    "INSERT INTO orders VALUES (1)",
    "UPDATE orders SET total = 0",
    "DELETE FROM orders",
    "DROP TABLE orders",
    "SELECT * INTO backup FROM orders",
  ]) {
    assert.throws(() => validateSelect(sql), SqlValidationError, sql);
  }
});

test("rejects multi-statement and comment-smuggled payloads", () => {
  assert.throws(() => validateSelect("SELECT 1; DROP TABLE orders"), SqlValidationError);
  assert.throws(() => validateSelect("SELECT * FROM orders /*x*/; DELETE FROM orders"), SqlValidationError);
});

test("rejects data-modifying CTEs and locking clauses", () => {
  assert.throws(
    () => validateSelect("WITH gone AS (DELETE FROM orders RETURNING id) SELECT * FROM gone"),
    SqlValidationError,
  );
  assert.throws(() => validateSelect("SELECT * FROM orders FOR UPDATE"), SqlValidationError);
});

test("allowlist blocks unlisted tables, empty allowlist allows all", () => {
  assert.throws(() => assertTablesAllowed(["users"], ["orders"]), SqlValidationError);
  assert.doesNotThrow(() => assertTablesAllowed(["orders"], ["orders"]));
  assert.doesNotThrow(() => assertTablesAllowed(["anything"], []));
});

test("row limit wraps the query", () => {
  assert.equal(
    applyRowLimit("SELECT * FROM orders", 50),
    "SELECT * FROM (SELECT * FROM orders) AS _safe_sql LIMIT 50",
  );
});
