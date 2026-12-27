#!/usr/bin/env node
/**
 * Validate a W2-DB map against supabase/baseline.sql (used by Claude before merging).
 *   node tools/english-migration/check-db-map.mjs <map.json> [<more maps>...]
 * Several maps at once also checks cross-map consistency (same old name → different new names).
 * Checks: renamed tables/columns exist; new names don't collide with existing tables or with other
 * columns of the same table; names are snake_case; values and other object names appear in the SQL.
 * The baseline parse is a heuristic (create table bodies + `alter table … add column`).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sql = readFileSync(join(ROOT, "supabase/baseline.sql"), "utf8").toLowerCase();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (w) => new RegExp("\\b" + esc(w.toLowerCase()) + "\\b").test(sql);

const cols = {};
const tables = new Set();
for (const m of sql.matchAll(/create table (?:if not exists )?(?:public\.)?"?(\w+)"?\s*\(([\s\S]*?)\n\s*\);/g)) {
  tables.add(m[1]);
  cols[m[1]] ??= new Set();
  for (const line of m[2].split("\n")) {
    const c = line.trim().match(/^"?([a-z_][a-z0-9_]*)"?\s+[a-z]/);
    if (c && !/^(constraint|primary|unique|check|foreign|exclude|like)$/.test(c[1])) cols[m[1]].add(c[1]);
  }
}
// one `alter table X` statement may add several columns: `add column a …, add column if not exists b …`
for (const m of sql.matchAll(/alter table (?:only )?(?:if exists )?(?:public\.)?"?(\w+)"?([^;]*);/g))
  for (const a of m[2].matchAll(/add column (?:if not exists )?"?(\w+)"?/g)) (cols[m[1]] ??= new Set()).add(a[1]);
for (const m of sql.matchAll(/alter table (?:only )?(?:if exists )?(?:public\.)?"?(\w+)"?\s+rename column "?(\w+)"? to "?(\w+)"?/g)) (cols[m[1]] ??= new Set()).add(m[3]);

const SNAKE = /^[a-z][a-z0-9_]*$/;
const META = new Set(["tables", "columns", "values", "jsonKeys"]);
const cross = {};
let exit = 0;
for (const file of process.argv.slice(2)) {
  const map = JSON.parse(readFileSync(file, "utf8"));
  const probs = [];
  const note = (kind, o, n) => ((cross[kind] ??= {})[o] ??= new Set()).add(n);
  for (const [o, n] of Object.entries(map.tables ?? {})) {
    note("table", o, n);
    if (!tables.has(o)) probs.push(`table missing: ${o}`);
    if (tables.has(n) && n !== o) probs.push(`table target already exists: ${n}`);
    if (!SNAKE.test(n)) probs.push(`bad table name: ${n}`);
  }
  const newCols = {};
  for (const [k, n] of Object.entries(map.columns ?? {})) {
    const [t, c] = k.split(".");
    note("column", k, n);
    if (!cols[t]) { probs.push(`column's table not found: ${k}`); continue; }
    if (!cols[t].has(c)) probs.push(`column missing: ${k}`);
    if (cols[t].has(n) && n !== c && !(map.columns[`${t}.${n}`])) probs.push(`column target already exists: ${t}.${n}`);
    if (!SNAKE.test(n)) probs.push(`bad column name: ${k} -> ${n}`);
    (newCols[t] ??= []).push(n);
  }
  for (const [t, ns] of Object.entries(newCols)) {
    const d = ns.filter((x, i) => ns.indexOf(x) !== i);
    if (d.length) probs.push(`two columns renamed to the same name in ${t}: ${[...new Set(d)]}`);
  }
  let values = 0;
  const valuesMissing = [];
  for (const [k, vs] of Object.entries(map.values ?? {})) for (const o of Object.keys(vs)) { values++; if (!sql.includes(`'${o.toLowerCase()}'`)) valuesMissing.push(`${k}=${o}`); }
  let others = 0;
  const othersMissing = [];
  for (const [kind, v] of Object.entries(map)) if (!META.has(kind)) for (const [o, n] of Object.entries(v ?? {})) {
    others++; note(kind, o, n);
    if (!word(o)) othersMissing.push(`${kind}:${o}`);
    if (!SNAKE.test(n)) probs.push(`bad ${kind} name: ${o} -> ${n}`);
  }
  console.log({ file: file.split(/[\\/]/).pop(), tables: Object.keys(map.tables ?? {}).length, columns: Object.keys(map.columns ?? {}).length, values, jsonKeyGroups: Object.keys(map.jsonKeys ?? {}).length, otherNames: others, problems: probs.length, valuesNotInSql: valuesMissing.length, otherNamesNotInSql: othersMissing.length });
  for (const p of probs.slice(0, 15)) console.log("  PROBLEM", p);
  for (const p of valuesMissing.slice(0, 8)) console.log("  value not quoted in SQL (may be app-only):", p);
  for (const p of othersMissing.slice(0, 8)) console.log("  name not in SQL:", p);
  if (probs.length) exit = 1;
}
const conflicts = Object.entries(cross).flatMap(([kind, m]) => Object.entries(m).filter(([, s]) => s.size > 1).map(([o, s]) => `${kind} ${o} -> ${[...s].join(" | ")}`));
if (process.argv.length > 3) console.log({ crossMapConflicts: conflicts.length }, conflicts.slice(0, 10));
process.exit(exit);
