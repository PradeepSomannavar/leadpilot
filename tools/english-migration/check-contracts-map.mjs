#!/usr/bin/env node
/**
 * Validate maps/07-contracts.json (used by Claude before merging).
 *   node tools/english-migration/check-contracts-map.mjs [map.json] [git-ref]
 * Checks per entry { old, new, where[] }: old appears in every listed file (at git-ref, default working tree),
 * no old mapped twice to different news within a section, envVars DESKCOMM_* → LEADPILOT_*, all DESKCOMM_* env vars
 * in the repo covered, upstream images untouched.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const mapPath = process.argv[2] ?? join(ROOT, "docs/english-migration/maps/07-contracts.json");
const ref = process.argv[3];
const map = JSON.parse(readFileSync(mapPath, "utf8"));
const read = (f) => (ref ? execFileSync("git", ["show", `${ref}:${f}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }) : readFileSync(join(ROOT, f), "utf8"));
const cache = new Map();
const content = (f) => { if (!cache.has(f)) { try { cache.set(f, read(f)); } catch { cache.set(f, null); } } return cache.get(f); };

const UPSTREAM = /waha|redis|caddy|serverless-redis-http|srh|postgres|supabase\/(?!.*deskcomm)/i;
const summary = {};
const probs = [];
for (const [section, entries] of Object.entries(map)) {
  if (!Array.isArray(entries)) continue;
  const seen = {};
  let missingFile = 0, notInFile = 0;
  for (const e of entries) {
    if (!e.old || !e.new) { probs.push(`${section}: entry without old/new: ${JSON.stringify(e).slice(0, 80)}`); continue; }
    if (seen[e.old] && seen[e.old] !== e.new) probs.push(`${section}: ${e.old} mapped to ${seen[e.old]} and ${e.new}`);
    seen[e.old] = e.new;
    for (const f of e.where ?? []) {
      const c = content(f);
      if (c === null) { missingFile++; if (missingFile <= 3) probs.push(`${section}: file not found ${f} (for ${e.old})`); }
      else if (!c.includes(e.old)) { notInFile++; if (notInFile <= 3) probs.push(`${section}: "${e.old}" not in ${f}`); }
    }
    if (section === "envVars" && e.old.startsWith("DESKCOMM_") && !e.new.startsWith("LEADPILOT_")) probs.push(`envVars: ${e.old} -> ${e.new} (expected LEADPILOT_*)`);
    if (section === "images" && UPSTREAM.test(e.old) && !/deskcomm/i.test(e.old)) probs.push(`images: upstream image renamed: ${e.old}`);
  }
  summary[section] = { entries: entries.length, missingFile, notInFile };
}
// every DESKCOMM_* env var used in the repo should be covered
const used = new Set((execFileSync("git", ["grep", "-ohE", "\\bDESKCOMM_[A-Z0-9_]+", ...(ref ? [ref] : [])], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }).match(/DESKCOMM_[A-Z0-9_]+/g) ?? []));
const mapped = new Set((map.envVars ?? []).map((e) => e.old));
const uncovered = [...used].filter((v) => !mapped.has(v));
console.log(summary);
console.log({ deskcommEnvVarsInRepo: used.size, uncovered: uncovered.length, problems: probs.length });
if (uncovered.length) console.log("  uncovered:", uncovered.slice(0, 15).join(", "));
for (const p of probs.slice(0, 25)) console.log("  PROBLEM", p);
process.exit(probs.length || uncovered.length ? 1 : 0);
