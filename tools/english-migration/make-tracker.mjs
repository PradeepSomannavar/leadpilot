#!/usr/bin/env node
// Rebuild docs/english-migration/TRACKER.md from tickets/scope/_summary.json (run after make-tickets.mjs).
// Keeps nothing from the old board: only run it before agents start ticking boxes.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const s = JSON.parse(readFileSync(join(ROOT, "docs/english-migration/tickets/scope/_summary.json"), "utf8"));
const L = [];
const row = (t) => `| [ ] | ${t.id} | ${t.files} | ${t.kchars}k | ${t.areas} |`;
L.push("# English migration — ticket board", "",
  "Owner ticks a box **after merging** the ticket's PR into `feat/english-code`. Agents never edit this file.",
  "Plan: [PLAN.md](PLAN.md) · Rules for agents: [AGENT-BRIEF.md](AGENT-BRIEF.md) · Prompts: [tickets/README.md](tickets/README.md)", "",
  "## Done before the agents (Claude, 2026-11-22)",
  "- [x] P0 freeze: tag `checkpoint/ui-english`, branch `feat/english-code`, tag `en-phase-0`",
  "- [x] Tools: `scan.mjs`, `rename.mjs` (verified), `strip-comments.mjs`, `make-tickets.mjs`, `translate.mjs` (optional)",
  "- [x] **W0 comment cleanup**: long comments shortened / deleted, 20.5M → 5.7M chars (Portuguese comments 19.3M → 5.2M); typecheck 0, lint 0 errors; 15 guard-test regressions fixed by restoring 24 files · tag `en-w0`",
  `- [x] Ticket scopes generated from scans at ${s.generatedAt}`,
  "", "## W1 — file-local English (all parallel, start now)", "", "Code — [tickets/W1-C.md](tickets/W1-C.md):", "",
  "| ✓ | Ticket | Files | Size | Areas |", "|---|---|---|---|---|", ...s.code.map(row),
  "", "Docs — [tickets/W1-D.md](tickets/W1-D.md):", "", "| ✓ | Ticket | Files | Size | Areas |", "|---|---|---|---|---|", ...s.docs.map(row),
  "", "Shell/SQL comments — [tickets/W1-SH-SQL.md](tickets/W1-SH-SQL.md):", "", "- [ ] W1-SH", "- [ ] W1-SQL",
  "", "## W2 — naming maps (all parallel, start now with W1) — [tickets/W2-maps.md](tickets/W2-maps.md)", "",
  ...Array.from({ length: 9 }, (_, i) => `- [ ] W2-EXP-0${i + 1}`),
  ...["W2-PATHS", "W2-ROUTES", "W2-DB-01", "W2-DB-02", "W2-DB-03", "W2-DB-04", "W2-DB-05", "W2-CONTRACTS"].map((t) => `- [ ] ${t}`),
  "", "## G1 + W3 — apply renames (serial, in this order) — [tickets/W3-apply.md](tickets/W3-apply.md)", "",
  "- [ ] G1 gate + map reconciliation · tag `en-w1`", "- [ ] W3-01 exported identifiers", "- [ ] W3-02 folder/file moves", "- [ ] W3-03 fresh English schema + types",
  "- W3-04 (parallel after W3-03): " + "abcdefgh".split("").map((x) => `[ ] W3-04${x}`).join(" · "),
  "- [ ] W3-05 DB verification + migration doctrine · tag `en-w3-db`", "- [ ] W3-06 routes", "- [ ] W3-07 contracts · tag `en-w3`",
  "", "## W4 — finishing (parallel) — [tickets/W4-W5-finish.md](tickets/W4-W5-finish.md)", "",
  ...["W4-00 generate string scopes", "W4-STR-01…nn (list added by W4-00)", "W4-INPUT", "W4-KIT", "W4-BRAND", "W4-RELEASE", "W4-DOCTRINE", "gate · tag `en-w4`"].map((t) => `- [ ] ${t}`),
  "", "## W5 — test reconciliation (parallel)", "",
  ...["W5-00 full run + split", "W5-T01…nn (list added by W5-00)", "gate · tag `en-w5`"].map((t) => `- [ ] ${t}`),
  "", "## W6 — final review (Claude)", "", "- [ ] full gates, browser QA, regressions, merge to `main`, tag `v1.0.0`", "");
writeFileSync(join(ROOT, "docs/english-migration/TRACKER.md"), L.join("\n"));
console.log({ code: s.code.length, docs: s.docs.length });
