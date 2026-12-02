# Deskcomm in action Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use $superpowers-subagent-driven-development to implement this task-by-task plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** add visual journeys by niche to the course, useful for commercial presentation and learning.

**Architecture:** declarative content validated by Zod and course photo manifesto; dedicated static renderer, integrated into the current assembler and utilities. Captures and evidence on the isolated bench, publication on the existing website.

**Tech Stack:** TypeScript, Zod, HTML/CSS/JavaScript no existing dependencies, Playwright and Vitest.

**Spec:** `docs/superpowers/specs/2026-10-26-curso-em-acao-design.md`.

## Global Constraints

- Preserve all existing lessons, their hashes, search, simulator, zoom and progress.
- Do not add runtime dependencies or routes/tables to the product.
- Private content, accounts, sessions, tokens and customer data never enter public assets.
- Never run the destructive seed against hg-vps. It only accepts local banks on the vps-test bench.
- Actual photo does not prove an AI action. Roadmaps and external integrations must be named accurately.
- Use clear PT-BR and the course's visual identity, with contrast, visible focus, cell phone and movement reduction.

### Task 1: Contract and journey interface

**Files:** Create `curso/jornada.ts`, `curso/jornada.test.ts`, `curso/site/demonstracoes.js`, `curso/site/demonstracoes.css`; modify `curso/montar.ts`, `curso/site/app.js`, `curso/site/pagina.html`.

**Interfaces:** consume exact schema of the spec; export `Nicho` (Zod + type), `validarJornadas(nichos, modulos, capturas)` to check ids, lessons and photos; renderer with an explicit factory function receiving data/utilities from the app and exposing route recognition, render, post-render, search and title inputs. Pin the concrete signatures to the report for the content task. `captura` identifies an existing manifest key.

- [ ] Write behavioral tests for schema and integrity, covering repeated ids, missing lesson reference, missing photo, and valid content. Run `pnpm exec vitest run curso/jornada.test.ts` and confirm failure before deploying.
- [ ] Implement contract, assembler reader and dedicated renderer. Menu and home have input; catalog allows you to choose niche/story. Scenes with customer/operation/benefit and annotated photo reuse `figura`/`legenda`; Montage mode connects the lessons. Do not include public placeholders or change NAV_CATALOG.
- [ ] Implement previous/next, timeline, arrows (without capturing keys in inputs), full screen with fallback and exit, copy link with success/failure message. Invalid hash retrieves catalog without error. The search includes stories and niches.
- [ ] Validate with fixture content in the test and in the browser; do not leave fake fixtures in public content. `pnpm exec vitest run curso/jornada.test.ts curso/licoes.test.ts`; `pnpm typecheck`; `pnpm lint`. Record visual limitations that depend on final content.
- [ ] Commit only the task and report files with tests, interfaces and visual decisions.

### Task 2: Content of the ten niches

**Files:** Create `curso/demonstracoes/{clinicas,e-commerce,imobiliarias,seguros,consorcio,infoprodutos,advocacia,contabilidade,educacao,servicos}.json`; modify `curso/jornada.test.ts` for actual catalog integrity.

**Interfaces:** consume `Nicho` from task 1. Each niche has three journeys and each journey at least four scenes. IDs of journeys are unique in the entire catalog, so the capture keys do not collide; use niche prefix. Start as `roteiro-demonstrativo` and explain that the photos show real screens with fictitious data and that the service is a script. Do not assert proof of the engine without evidence of task 3.

- [ ] Read real lessons and canonical sources of the feature that each journey presents. Use existing captures to illustrate features while new photos are prepared; never describe the person/company in the photo as if it were already the one in the script.
- [ ] Write three different stories by niche, with beginning, qualification, action and continuity. Vary between agenda, pipeline, task, human service, case and external integration; avoid thirty paraphrases of the same text.
- [ ] Name requirements and limits for each story; no promise of diagnosis, credit approval, universal order consultation, automatic external system update, tax deadline or commercial result. Example values and deadlines must be stated as examples.
- [ ] Link exact lessons in assembly mode and validate with `pnpm exec vitest run curso/jornada.test.ts curso/licoes.test.ts`; set up a course with `CURSO_BASE=/curso/ pnpm exec tsx curso/montar.ts`.
- [ ] Commit and report all stories and references.

### Task 3: Playback and own captures

**Files:** Create `curso/capturar-jornadas.ts`, `curso/semear-jornadas.ts` and focused helpers if necessary; modify minimum sharing of `curso/capturar.ts` only to avoid duplication, `curso/demonstracoes/*.json` to point to new photos; document in `docs/testing/curso-em-acao.md`.

**Interfaces:** capture names `demo-<jornada>--historia--<cena>`. The new scripts only accept Supabase and localhost app, reuse security/metering and private bench credentials. Do not insert real credentials in seed or public files.

- [ ] Prepare the vps-test bench while preserving volumes. Reproduce clinical pilots/agenda, request via external data and infoproduct/case. Use DeskcommAdmin's authorized configuration for AI without printing or persisting keys. Store evidence of execution and limits separately from assets.
- [ ] Create recipes from fictitious data and photograph the scenes in the real states of the product. Distinguish seeded state, action performed by user/tool and observed AI execution. Use coherent names/contexts by niche.
- [ ] For AI action, measure agent and direct tool in the same raw text; if they differ, keep the route label and record the defect. Do not allege behavior that enforcement did not demonstrate.
- [ ] Validate all references, photos and geometry, assemble and browse the catalog/scenes/assembly mode on the desktop and cell phone browser. Record visual capture and absence of errors.
- [ ] Commit scripts, scripts and sanitized public report. The photos/manifesto remain ignored until published on the website.

### Task 4: Publishing and final verification

**Files:** website `/Users/rafaelmelgaco/deskcomm-site-curso/public/curso/index.html` and `public/curso/capturas/*.jpg`; documentation of evidence in the product and release fragment only if real effect on the operator requires it.

**Interfaces:** publish only referenced HTML and JPEGs, without private files. Preserve 61 existing modules without relying on frozen counting; measure the count on the generated.

- [ ] Run relevant tests, typecheck/lint/build of the product; site tests/typecheck/build. Validate navigation and decode all images with Playwright, including existing streams.
- [ ] Perform independent review of the complete diff; correct relevant findings and review corrections.
- [ ] Open PRs with exact content and evidence; track checks. Publish according to continuity authorization already given and repository practices, without changing the shared branch directly.
- [ ] Confirm public URL `/curso/#acao`, direct links, images, modes and cell phone after deploy. Report delivery and any measured limitations.
