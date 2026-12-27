# Extensions platform — architecture search

**14/Sep/2026. Approved architecture; experimental bench executed, corrected and revised. Integrated CRM extension journey still pending.**

Code reference: `25edc35b05c8d522e2bfe313863e6003f47b8f56`, obtained from `origin/main` for this research. The paths and lines in the reports describe this photograph; other branches or commits may behave differently.

## Input to monitor and decide

| Document | Content |
|---|---|
| PROG-016 — Plan and progress *(internal decision document)* | Context, findings, delivery status and next steps |
| PROG-017 — Architecture and contracts *(internal decision document)* | Summary of alternatives and recommended design |
| PROG-018 — Tests and delivery sequence *(internal decision document)* | Feasibility experiments and planned journeys on screen |
| DEC-004 — Publication, incidents and metrics *(internal decision document)* | Product choices with alternatives, recommendation and answer space |

## Three distinct and parallel investigations

| Front | Responsibility |
|---|---|
| [1 — What impacts](01-o-que-impacta.md) | Existing bases that condition the new platform: data, access, events, agents, navigation and distribution |
| [2 — What will be impacted](02-the-that-will-be-impactado.md) | Journeys, components, and appointments that need to continue functioning when an extension joins, changes, or leaves |
| [3 — What could impact](03-the-that-can-impactar.md) | Future failures, external dependencies, execution alternatives, compatibility, authenticity and operational cost |

The reports were produced by different agents and reconciled in the synthesis. Two fronts also reviewed the consolidated proposal; corrections are recorded in the PROG-016 timeline. Evidence of reading is not proof of execution: **CONFIRMED**, **INFERRED** and **PROPOSED** have separate meanings in the documents.

## Scope and preservation of existing work

The search was carried out in its own worktree, without incorporating or reversing changes from other sessions. The decisions it fed into are internal documents, outside this repository; what is valid for PR is in the [extensions doctrine](../../doctrine/extensions.md) and [ADR-0002](../../adr/0002-tables-of-module-in-a-database-only.md).

The proposal diagram describes future responsibilities. It was not published as a map of already operational components, nor does it authorize declaring the implemented architecture. Technical choices that depend on measurement remain explicit in the test plan.

## Experiments implemented

| Report | Reach |
|---|---|
| [04 — Executor](04-bancada-executor.md) | Concrete Wasmtime, synthetic capabilities, limits and proper paths |
| [05 — Events](05-bancada-events.md) | Capture/deliveries, concurrency, resumption and uncertain HTTP effect |
| [06 — Status and data](06-bancada-state-and-data.md) | True legacy task compatibility, fixture RLS, deactivation and anonymization |
| [07 — Container profile](07-profile-comparison-executor.md) | Still image, real Docker round, exercised limits and bounded comparison |

The [bench runbook](../../../experiments/extensions/README.md) allows you to repeat experiments in your own environment. PROG-020 *(internal decision document)* is the synthesis to monitor the execution without reading the code.

## First CRM integration

The bench has been preserved in the branch of this PR, which incorporates `origin/main`. PROG-021 *(internal decision document)* accompanies implementation and evidence of milestone 2. [Contract v1](../../specs/extensions-declarativas-v1.md) defines the declarative package, admission and journey.

| Research | Focus of this integration |
|---|---|
| [08 — Bases](08-integration-bases.md) | Skills, download, trust and existing operations |
| [09 — Impacts](09-integration-impactos.md) | RLS, navigation, audit and consumer in Tasks |
| [10 — Risks](10-integration-risks.md) | Parser, compatibility, networking and recovery |

Persistence has been implemented and reviewed; the integrated journey on screen remains pending execution. The public catalog and external code profile remain outside this delivery.
