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

/**
 * Wrap a validated SELECT so the row cap is enforced by Postgres itself,
 * even if the model wrote its own LIMIT (or none).
 */
export function applyRowLimit(sql: string, maxRows: number): string {
  return `SELECT * FROM (${sql}) AS _safe_sql LIMIT ${maxRows}`;
}
