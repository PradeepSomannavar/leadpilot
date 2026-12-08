# Deskcomm in action — visual journeys on the course

**Condition:** approved by owner on 10/26/2026 ("You can continue with this"). The presentation decisions below follow the approved recommendation. Destination: teaching infrastructure; does not change the core or install extensions in organizations.

## Purpose and audience

Those who have already installed it can show a customer how service progresses from the first message to concrete action and continuation by the team. Each story has business context, product screens and explanation of the benefit, as well as a path to learn how to configure it.

## Decisions adopted

- Permanent entry **Deskcomm in action** in the menu and opening the existing course.
- Ten niches: clinics, e-commerce, real estate, insurance, consortium, infoproducts, law, accounting, schools/courses and workshops/technical assistance. Three specific stories per niche.
- Two modes: **Present to client** (one scene at a time, timeline, forward/backward, keyboard, full screen, and direct link) and **Understand assembly** (resources, requirements, and links to existing lessons).
- The course remains static, without login, without depending on VPS or an AI call when presented. Presentation in scenes, with no automatic playback or commercial duration promised.
- Each scene distinguishes **The customer**, **In the operation** and **Why it helps**. Companies, people, messages, values and deadlines in the example are fictitious; They are not system default rules.
- Use actual product photos and measured notes. A staged story is identified as **Demonstrative script**; only observed execution of the engine with real provider gets this name. Do not confuse real photo, script and AI proof.
- Validation pilots: appointment booking, order consultation, infoproduct support with handover to the team. External data requires configured integration; Clinical, legal, tax, credit and coverage decisions are assigned to the responsible person.

## Contract and architecture

`course/jornada.ts` validates the content; `course/demonstracoes/*.json` stores one file per niche. Niche: `id`, `titulo`, `resumo`, `jornadas`. Journey: `id`, `titulo`, `empresa`, `contexto`, `resultado`, `tipo` (`roteiro-demonstrativo` or `execucao-observada`), `nota`, `dependencias` (text), `montagem` (array of `{modulo, licao, porque}`), `cenas` (array of `{id, titulo, cliente, operacao, valor, captura}`). `captura` is a key from the `curso/saida/capturas.json` manifest, never HTML nor external URL.

The assembler loads and validates niches, references to lessons, unique IDs and existing photos. Includes only the captures referenced by the assembled content. The journey renderer lives in `course/site/demonstracoes.js` and receives course utilities through a small interface; does not duplicate geometry/SVG or change existing routes. New hash routes: `#acao`, `#acao.<nicho>`, `#demo.<nicho>.<jornada>.<cena>` and `#montagem.<nicho>.<jornada>`.

## Global restrictions

- Preserve all existing lessons, their hashes, search, simulator, zoom and progress.
- Do not add runtime dependencies or routes/tables to the product.
- Private content, accounts, sessions, tokens and customer data never enter public assets.
- Never run the destructive seed against hg-vps. It only accepts local banks on the vps-test bench.
- hg-vps / organization Deskcomm Admin has been authorized for access to AI configuration; keys become opaque and no real client receives messages.
- Actual photo does not prove an AI action. Roadmaps and external integrations must be named accurately.
- Use clear PT-BR and the course's visual identity, with contrast, visible focus, cell phone and movement reduction.

## Aceite

All ten niches have three complete stories and valid links for assembly. Each scene has an existing photo and explains context, action and benefit without promising commercial results. Presentation works via mouse, keyboard, direct link and cell phone; back and forth restore navigation. Search finds niches and stories. The editor refuses a missing photo or lesson. Pilots are reproduced on the bench and the evidence states exactly what was measured (including the agent/tool pair when there is AI action). Visual proof of the generated and published course, with decoded images and no browser errors.
