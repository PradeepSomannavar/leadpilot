# W1-C01 … W1-C24 — file-local English in code (parallel)

**Wave:** W1. All 24 tickets run at the same time; they share no files.
**Scope:** `docs/english-migration/tickets/scope/W1-Cnn.txt`, an exact list of `.ts`/`.tsx` files. Edit nothing else.
**Prompt to give the agent:**
> Do ticket W1-C07 of the LeadPilot English migration. Read `docs/english-migration/AGENT-BRIEF.md`, then `docs/english-migration/tickets/W1-C.md`. Your scope file is `docs/english-migration/tickets/scope/W1-C07.txt`.

## Do, in every file of your scope
1. **Comments → English.** `//`, `/* */` and JSDoc. Follow brief §5.
2. **Test titles → English.** The first argument of `describe`/`it`/`test`/`bench`, including `.each`/`.skip`/`.only`/`.todo`.
3. **Local identifiers → English.** Rename every Portuguese name that is declared in the file and **not exported**: local variables, parameters, non-exported functions/consts/types/interfaces/components, and destructured bindings. Follow brief §5, and never touch serialized names (brief §4).

## Do NOT
- Change string literals, regexes or fixtures (W4 does those).
- Change exported names (W2-EXP/W3-01) or file names (W2-PATHS/W3-02).
- Touch files outside the scope file, even if they import yours. Since you only rename non-exported names, no other file needs to change.

## Done when
- The scan of your scope shows comments and local identifiers at ~0. The rest is listed with reasons.
- Typecheck, eslint on changed files, and vitest on your test files plus `vitest related` all pass as before.
- The PR uses the brief §7 template.

## Tips
- Work folder by folder and commit per folder.
- Big test files (`tests/unit`, `tests/invariants`) are mostly comments and titles: do those first.
- `node tools/english-migration/scan.mjs local-identifiers --scope <scope>` writes `tools/english-migration/node_modules/.cache/out/local-identifiers.json` with file, line and name for every hit. Use it as your checklist.
