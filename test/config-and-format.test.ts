import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";
import { toMarkdownTable } from "../src/format.js";

test("config defaults and parsing", () => {
  const config = loadConfig({ ALLOWED_TABLES: "Orders, customers ", MAX_ROWS: "25" });
  assert.deepEqual(config.allowedTables, ["orders", "customers"]);
  assert.equal(config.maxRows, 25);
  assert.equal(config.statementTimeoutMs, 5000);
  assert.equal(config.schema, "public");
});

test("config rejects nonsense numbers", () => {
  assert.throws(() => loadConfig({ MAX_ROWS: "lots" }), /MAX_ROWS/);
  assert.throws(() => loadConfig({ STATEMENT_TIMEOUT_MS: "-5" }), /STATEMENT_TIMEOUT_MS/);
});

test("markdown table escapes pipes and handles empty results", () => {
  assert.equal(toMarkdownTable([]), "_No rows returned._");
  const table = toMarkdownTable([{ id: 1, note: "a|b" }, { id: 2, note: null }]);
  assert.match(table, /\| id \| note \|/);
  assert.match(table, /a\\\|b/);
});
