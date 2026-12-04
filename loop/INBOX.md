# INBOX.md — pro human lineup (format + rules)

The inbox is Loop Engineering's "escalate to human only what's stuck": the loop
solve what you can, and what you can't achieve reaches its owner **chewed** - never
a gross error.

**Scope**: this inbox is EXCLUSIVE to **gov-loop** (epic construction loop of
governance). Product runtime alerts follow DeskcommCRM's own channels
(Sentry, audit log) — mixing the two channels is a defect.

**Where you live**: `loop/inbox.items.md` — not `loop/inbox.md`, because in filesystem
case-insensitive (the default APFS of the owner's macOS) `loop/inbox.md` and
`loop/INBOX.md` are the SAME file. It is an **operational file, outside of git**
(gitignored): the human's response cannot dirty the working tree — the security guard
LOOP.md clean floor §0.6 would stasharia the answer as orphan. Auditability comes
copy of the open items in the checkpoint report (rule 6) and progress.md.
Editam: o loop (abrir/incrementar/fechar) e o humano (responder).

## Item format (append at the end of `loop/inbox.items.md`)

```markdown
## [INBOX-003] G2-02 — papel de membro editável pós-convite
- status: open            <!-- open | answered | closed -->
- tipo: needs_human       <!-- needs_human | transient | human_input -->
- opened: 2026-07-20T03:10-03:00 (sessão s07)
- sessions_seen: 1
- bloqueio: o acceptance pede audit do PATCH de role, mas a spec 13 §4 não define
  se manager pode promover para admin ou só admin promove.
- tentei: (1) implementei o endpoint + RLS — PASS parcial; (2) busquei a decisão
  na spec 13 e nas respostas de G1-06 — ausente. Findings do gov-verifier:
  acceptance 2/3 ok, 3º ambíguo.
- stash: "G2-02 failed-verify 2026-07-20T03:10-03:00" — recupere com
  `git stash list | grep G2-02` (NUNCA por índice stash@{N}: o índice desloca a
  cada stash novo, inclusive os orphan da guarda de chão limpo).
- preciso do humano: manager pode promover até que role? (A) só admin promove;
  (B) manager promove até manager.
- resposta do humano:     <!-- o dono escreve AQUI e muda status pra answered -->
```

Mandatory fields: sequential id, feature, status, type, opened, sessions_seen,
block (1-3 lines), tried (which was actually done, with commit refs/
findings), stash (the MESSAGE of the stash, if any), need the human (question
objective, ideally with A/B options).

## Operating rules

1. **Feature with item `open` is FROZEN** — no session chooses it. THE
freezing is immediate for `needs_human` and `human_input`.
2. **`transient`** (network down, provider 429, docker unavailable, resource
temporarily out): the NEXT session can re-try ONCE (and increment
`sessions_seen`). This is the ONLY exception to the freeze — and it is written too
in LOOP.md §1.4, for the session that follows the canonical prompt to the letter, do not leave
   transients apodrecerem.
3. **Anti-rot**: item with `sessions_seen > 2` (saw 3+ sessions pass)
is frozen UNCONDITIONALLY — including `transient`. The loop does not retry,
Don't "give it one more chance", don't recreate a duplicate item for the same feature. Rational:
re-attempting without new information is the loop burning budget to fail the same.
Each session that opens the inbox and sees the item open increments `sessions_seen` (that's all).
4. **Only the human unlocks**: write to `resposta do humano`, change `status: answered`.
The next session that reads an `answered` item applies the response —
**the operational hook is at LOOP.md §1.7**: BEFORE implementing, read the
human's response, retrieve the stash via the message (`git stash list | grep
   '<FEATURE-ID>'`), incorporate the instruction into the gov-implementer's briefing, try
the feature again (entitled to the normal implementer→verifier cycle) and, at the same time,
conclude, change the item to `status: closed` with an ending line. If the
response requires change of acceptance → this is a human act (commit with
`DESKCOMM_GOV_PLAN_EDIT=1`), and the item is `answered` until features.json
reflect the change.
5. **One item per feature per lock.** NEW lock on the same feature = new item
referencing the previous one.
6. **Checkpoint lists the inbox**: every phase report COPIES the items `open` —
phase approval is also the natural moment for the owner to reset the inbox (and the copy
in the report it is the auditable record in git, since the inbox is operational).
7. **PII never enters the inbox.** The 7 backlog axes came from real feedback already
abstracted by theme — user/contact data is referenced by path/id,
never pasted (LGPD, 1st order constraint of the repo).
8. **New/changed feature also goes through here**: the loop does not change the plan —
proposal becomes item `needs_human`; the human approves and commits to
   `DESKCOMM_GOV_PLAN_EDIT=1`.
