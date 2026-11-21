# W1-D01 … W1-D20 — documentation to English (parallel)

**Wave:** W1. All 20 tickets run at the same time, together with W1-C.
**Scope:** `docs/english-migration/tickets/scope/W1-Dnn.txt`, an exact list of Markdown files.
**Prompt:**
> Do ticket W1-D05 of the LeadPilot English migration. Read `docs/english-migration/AGENT-BRIEF.md`, then `docs/english-migration/tickets/W1-D.md`. Your scope file is `docs/english-migration/tickets/scope/W1-D05.txt`.

## Do
- **Translate each file to natural technical English.**
  - Keep the Markdown structure exactly: headings, lists, tables, links, front matter **keys**, HTML, blank lines.
  - Use the brief §3 terms.
- **Do not translate:**
  - code blocks and inline code
  - identifiers, file paths, URLs, env var names, commands, issue numbers
  - quoted UI strings that the code still contains verbatim
- **Do not rename files.** File names change in W3-02 from the W2-PATHS map, which also rewrites links to them.
- Historical files (handoffs, plans, reports, audits, research) still get translated. Keep them faithful; don't rewrite history.
- `.agents/skills/**`: translate content only. The `deskcomm-*` → `leadpilot-*` rename is W4-DOCTRINE. Don't touch `.claude/skills/**` (generated mirror).

## Done when
- `node tools/english-migration/scan.mjs text --scope <scope>` is ~0 lines.
- No code block or link target changed: compare with `git diff` and look only at prose lines.
- `pnpm vitest run tests/unit` tests that read docs still pass. Find them with `grep -rl "docs/" tests/unit | head`. Run the ones that read your files.
