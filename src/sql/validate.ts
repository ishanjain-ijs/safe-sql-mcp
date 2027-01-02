/**
 * Deterministic SQL guardrails. This is intentionally a conservative
 * validator, not a full SQL parser: anything it does not clearly understand
 * as a single read-only SELECT (or WITH ... SELECT) is rejected.
 */

export class SqlValidationError extends Error {}

const FORBIDDEN_KEYWORDS = [
  "insert", "update", "delete", "drop", "alter", "create", "truncate",
  "grant", "revoke", "copy", "call", "do", "vacuum", "analyze",
  "reindex", "cluster", "comment", "lock", "set", "reset", "show",
  "explain", "merge", "into", "for",
] as const;

/** Remove string literals, quoted identifiers and comments for analysis. */
export function stripLiteralsAndComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1] ?? "";
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i += 2;
      out += " ";
    } else if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i++;
      while (i < sql.length) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      out += quote === "'" ? "''" : '""';
    } else if (ch === "$") {
      // Dollar-quoted string, e.g. $$...$$ or $tag$...$tag$
      const match = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        const end = sql.indexOf(tag, i + tag.length);
        i = end === -1 ? sql.length : end + tag.length;
        out += "''";
      } else {
        out += ch;
        i++;
      }
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

export interface ValidatedQuery {
  /** Original SQL, trimmed, without a trailing semicolon. */
  sql: string;
  /** Table names referenced in FROM / JOIN clauses, lower-cased. */
  tables: string[];
}

export function extractTables(analysisSql: string): string[] {
  const tables = new Set<string>();
  const re = /\b(?:from|join)\s+("?[\w]+"?(?:\s*\.\s*"?[\w]+"?)?)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(analysisSql)) !== null) {
    const raw = m[1].replace(/"/g, "").replace(/\s+/g, "");
    const parts = raw.split(".");
    tables.add(parts[parts.length - 1].toLowerCase());
  }
  return [...tables];
}

export function validateSelect(sql: string): ValidatedQuery {
  const trimmed = sql.trim().replace(/;\s*$/, "");
  if (!trimmed) throw new SqlValidationError("Empty query.");

  const analysis = stripLiteralsAndComments(trimmed);
  const lower = analysis.toLowerCase();

  if (analysis.includes(";")) {
    throw new SqlValidationError("Multiple statements are not allowed.");
  }
  if (!/^\s*(select|with)\b/.test(lower)) {
    throw new SqlValidationError("Only SELECT queries are allowed.");
  }
  if (/^\s*with\b/.test(lower) && !/\)\s*select\b/.test(lower)) {
    throw new SqlValidationError("WITH queries must end in a SELECT.");
  }
  for (const keyword of FORBIDDEN_KEYWORDS) {
    if (new RegExp(`\\b${keyword}\\b`).test(lower)) {
      throw new SqlValidationError(`Keyword "${keyword.toUpperCase()}" is not allowed in read-only queries.`);
    }
  }
  // Function calls that can write or reach outside the database.
  if (/\b(pg_sleep|pg_read_file|pg_write_file|pg_ls_dir|lo_export|dblink|pg_terminate_backend|pg_cancel_backend)\s*\(/.test(lower)) {
    throw new SqlValidationError("That function is not allowed.");
  }

  return { sql: trimmed, tables: extractTables(analysis) };
}

export function assertTablesAllowed(tables: string[], allowedTables: string[]): void {
  if (allowedTables.length === 0) return; // empty allowlist = allow all (dev only)
  const allowed = new Set(allowedTables.map((t) => t.toLowerCase()));
  const blocked = tables.filter((t) => !allowed.has(t));
  if (blocked.length > 0) {
    throw new SqlValidationError(
      `Table(s) not in allowlist: ${blocked.join(", ")}. Allowed: ${[...allowed].join(", ")}.`,
    );
  }
}

// Words that are SQL syntax, not column references. Anything else that looks
// like a bare identifier is treated as a column name by the check below.
const SQL_KEYWORDS = new Set([
  "select", "from", "where", "join", "left", "right", "inner", "outer", "full",
  "cross", "on", "group", "by", "order", "having", "limit", "offset", "as",
  "and", "or", "not", "null", "is", "in", "like", "ilike", "between",
  "exists", "case", "when", "then", "else", "end", "distinct", "all", "any",
  "some", "union", "intersect", "except", "asc", "desc", "nulls", "first",
  "last", "with", "recursive", "over", "partition", "window", "filter",
  "true", "false", "cast", "interval", "date", "timestamp", "time", "at",
  "zone", "current_date", "current_timestamp", "now", "count", "sum", "avg",
  "min", "max", "coalesce", "nullif", "round", "lower", "upper", "length",
  "trim", "substring", "extract", "year", "month", "day", "hour", "minute",
  "second", "epoch", "dow", "week", "quarter", "rows", "range", "preceding",
  "following", "unbounded", "current", "row", "ties", "only", "fetch",
  "percent", "lateral", "using", "natural", "pivot", "numeric", "text",
  "int", "integer", "bigint", "smallint", "boolean", "json", "jsonb", "uuid",
  "float", "double", "precision", "varchar", "char", "decimal", "real",
]);

/**
 * Column-level allowlist, e.g. { orders: ["id", "total"] }.
 *
 * Conservative by design, matching the rest of this validator:
 * - SELECT * (or table.*) is rejected for any queried table that has a
 *   column allowlist, because a star cannot be checked column by column.
 *   COUNT(*) stays allowed.
 * - Qualified references (table.column, alias.column) must be allowlisted
 *   for that table.
 * - Bare column names are checked when every queried table has an
 *   allowlist. If some queried table has none, a bare name could belong to
 *   it, so only the qualified and star checks apply.
 * Aliases defined with AS, function names, table names and CTE names are
 * not treated as columns.
 */
export function assertColumnsAllowed(
  sql: string,
  tables: string[],
  allowedColumns: Record<string, string[]>,
): void {
  const restricted = tables.filter((t) => allowedColumns[t]?.length);
  if (restricted.length === 0) return;

  const analysis = stripLiteralsAndComments(sql);
  const lower = analysis.toLowerCase();

  // Star select items: "SELECT *", "SELECT t.*", ", * FROM" and friends.
  // Multiplication (price * qty) does not match this shape.
  if (/(?:\bselect\s+(?:distinct\s+)?|,\s*)(?:[a-z_][\w]*\s*\.\s*)?\*(?=\s*(?:,|\bfrom\b|$))/.test(lower)) {
    throw new SqlValidationError(
      `SELECT * is not allowed when a column allowlist is set (${restricted.join(", ")}). ` +
        "Name the columns explicitly.",
    );
  }

  // Map table aliases to real tables: FROM orders o, JOIN customers AS c.
  const aliasToTable = new Map<string, string>();
  for (const table of tables) aliasToTable.set(table, table);
  const fromJoin =
    /\b(?:from|join)\s+(?:[a-z_][\w]*\s*\.\s*)?([a-z_][\w]*)(?:\s+(?:as\s+)?([a-z_][\w]*))?/g;
  let fm: RegExpExecArray | null;
  while ((fm = fromJoin.exec(lower)) !== null) {
    const [, table, alias] = fm;
    if (alias && !SQL_KEYWORDS.has(alias)) aliasToTable.set(alias, table);
  }

  // Names that are not columns: AS aliases and CTE names.
  const definedNames = new Set<string>();
  for (const m of lower.matchAll(/\bas\s+([a-z_][\w]*)/g)) definedNames.add(m[1]);
  for (const m of lower.matchAll(/(?:\bwith|,)\s+([a-z_][\w]*)\s+as\s*\(/g)) definedNames.add(m[1]);

  const everyTableRestricted = restricted.length === tables.length;
  const bareAllowed = new Set(restricted.flatMap((t) => allowedColumns[t]));

  const identRe = /([a-z_][\w]*)(?:\s*\.\s*([a-z_][\w]*))?/g;
  let m: RegExpExecArray | null;
  while ((m = identRe.exec(lower)) !== null) {
    const [whole, first, second] = m;
    const after = lower.slice(m.index + whole.length);
    if (second) {
      // Qualified reference. The qualifier may be a table, an alias, or a
      // schema name (public.orders), which is not a column reference.
      const table = aliasToTable.get(first);
      if (!table) continue;
      const allowed = allowedColumns[table];
      if (allowed?.length && !allowed.includes(second)) {
        throw new SqlValidationError(
          `Column "${table}.${second}" is not in the column allowlist. ` +
            `Allowed for ${table}: ${allowed.join(", ")}.`,
        );
      }
      continue;
    }
    if (SQL_KEYWORDS.has(first) || definedNames.has(first) || aliasToTable.has(first)) continue;
    if (/^\s*\(/.test(after)) continue; // function name, its arguments still get checked
    const before = lower.slice(Math.max(0, m.index - 3), m.index);
    if (before.endsWith("::")) continue; // cast type, e.g. total::numeric
    if (everyTableRestricted && !bareAllowed.has(first)) {
      throw new SqlValidationError(
        `Column "${first}" is not in the column allowlist for ${restricted.join(", ")}. ` +
          `Allowed: ${[...bareAllowed].join(", ")}.`,
      );
    }
  }
}

/**
 * Wrap a validated SELECT so the row cap is enforced by Postgres itself,
 * even if the model wrote its own LIMIT (or none).
 */
export function applyRowLimit(sql: string, maxRows: number): string {
  return `SELECT * FROM (${sql}) AS _safe_sql LIMIT ${maxRows}`;
}
