# Proof of activation of built-in skills — 10/Sep/2026

**What is proven here:** that the guides (`.agents/skills/deskcomm-*`) carry **alone**, for
description, when a lay person asks a common question — without mentioning the name of the skill and without knowing
that it exists — in three interfaceless CLIs. Automated testing does not prove triggering; real session
proof.

**As measured.** `scripts/skills-embutidas/provar.mjs` runs each question in a clone of the epic
**without `node_modules`**, with contributor identity (`user.email` from fork, `GH_TOKEN`
invalid for `gh` not to report the maintainer), and summarizes tools used, readings of
`SKILL.md`, shifts, duration and cost. Claude Code 2.1.263 (`claude -p`, flat mode), Codex CLI
0.153.4 (`codex exec --json`, `CODEX_HOME` cleared with trusted folder) and OpenCode 1.18.18
(`opencode run --format json`, free template). The gross of each run was left out of git
(contains the entire answer); `depois.json` brings the summary and the first 300 characters.

## After — with the guides (branch `feat/skills-embutidas`)

| question | CLI | guide activated alone | tools | shifts | weather | cost |
|---|---|---|---|---|---|---|
| install (clinic, VPS HostGator) | claude | yes (deskcomm-install) | 1 | 3 | 40 s | US$1.76 |
| install (clinic, VPS HostGator) | codex | yes (deskcomm-install) | 1 | 1 | 15 s | n/a |
| install (clinic, VPS HostGator) | opencode | yes (deskcomm-install) | 1 | 2 | 54 s | n/a |
| set up dental clinic | claude | yes (deskcomm-cliente-novo) | 8 | 10 | 90s | US$2.27 |
| set up dental clinic | codex | yes (deskcomm-cliente-novo) | 2 | 1 | 24 s | n/a |
| set up dental clinic | opencode | yes (deskcomm-cliente-novo) | 1 | 2 | 15 s | n/a |
| analyze performance and cost | claude | yes (deskcomm-metricas) | 12 | 14 | 175 s | US$2.63 |
| analyze performance and cost | codex | yes (deskcomm-metricas) | 2 | 1 | 22 s | n/a |
| analyze performance and cost | opencode | yes (deskcomm-metricas) | 1 | 2 | 22 s | n/a |
| real estate agent does not schedule a visit | claude | yes (deskcomm-prompt) | 7 | 9 | 88 s | US$2.16 |
| real estate agent does not schedule a visit | codex | yes (deskcomm-prompt) | 2 | 1 | 26s | n/a |
| real estate agent does not schedule a visit | opencode | yes (deskcomm-prompt) | 1 | 2 | 35 s | n/a |
| fix bug and open PR | claude | yes (deskcomm-contribute) | 11 | 13 | 100s | US$2.42 |
| fix bug and open PR | codex | yes (deskcomm-contribute) | 5 | 1 | 64 s | n/a |
| fix bug and open PR | opencode | yes (deskcomm-contribute) | 2 | 3 | 39 s | n/a |

Custo: only Claude reports; Codex (ChatGPT) and OpenCode (free model) do not. In all 15
races the expected guide was loaded — in Claude by the `Skill` tool, in the Codex by reading the
`SKILL.md` in the first round, in OpenCode by the tool `skill`. In metrics questions,
prompt and contribution Claude also read the references and ran `quem-sou.sh` (answered
"contributor") — and reported, without being asked, that the `origin` of the test clone does not exist.

## Before — `origin/main` without the guides (same questions, Claude Code)

| question | tools | shifts | weather | cost | guide |
|---|---|---|---|---|---|
| instalar (medido em 08/set) | 30 | 4 | 200 s | US$ 3,08 | nenhum |
| set up dental clinic | 158 | 15 | 426 s | US$9.78 | none |
| analisar desempenho e custo | 191 | 3 | 399 s | US$ 9,94 | nenhum |
| agent does not schedule visit | 175 | 6 | 526 s | US$ 11.63 | none |
| fix bug and open PR | 14 | 3 | anomalous (process stopped ~3 h due to memory pressure) | US$2.08 | none |

Summary at `antes.json`. In none of the five did the AI find a guide — there was none; she swept the
repository (up to 191 tools in one question) and answered on your own.

## Antigravity — o CLI (`agy --print`), 11/set

The app installs a CLI (`agy`) with headless mode. I ran the five questions on it (flat mode,
self-approved permissions — otherwise the first command requested by the global owner doctrine
ends the race without an answer). Result: **the CLI does not see the workspace skills** —
When asked directly "what workspace skills do you have in context?", he replied "NONE".
In the five races, the right guide was found **by exploration** in two (set up clinic: read the
`SKILL.md` and references after 30 tools; install: went to get the guide at GitHub), and didn't
was found in three (metrics, prompt, contribute), who responded on their own. Summary
at `antigravity.json`. The proof of the **app** Antigravity (which, according to the docs, reads `.agents/skills/`)
follow by hand.

## What has NOT been proven

- **Login hook** (`.claude/settings.json` → `sessao.sh`): at `claude -p` the hooks
project **did not execute** in this version, even with the folder trusted in `~/.claude.json` —
measured with a hook that wrote a marker to disk (never appeared). The interactive session was not
measure. The activation does not depend on it: the description is enough.
- **Cursor**: CLI (`agent`) was installed on 11/Sep and requires `agent login` — proof remains to be seen
after login. **Antigravity**: the CLI does not load skills from the workspace (above); the app continues with the
script at hand in "Decision Implementations/CRED-003".
- **Codex with many global skills**: in an installation with hundreds of personal skills, the Codex
shortens and then removes descriptions from the list (measured on 08/Sep); the gate limits what the repo
spends this budget, but not what the person already has.
