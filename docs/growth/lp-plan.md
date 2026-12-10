# Landing Page Plan — deskcomm.com.br

> Content plan, layout, narrative and art direction. **Not code.**
> Stuck decisions: hero **A Mesa Viva** · axis **business owner** with parallel tracks for dev · banner HostGator **rebuilt responsive** with their brand preserved.

---

## 0. The tension that needs your decision first and foremost

`docs/design-system/07-motion-language.md` prohibits, with these words:

> ❌ **Decorative parallax.** Hero scroll with 3 layers moving at different speeds. It doesn't fit with soft-tech.

And you asked exactly for layers with motion on the scroll. It's not your contradiction — it's scope: **that document governs the application**, where the operator spends 8 hours and free movement becomes fatigue. A sales page is another artifact, with another job.

**The reconciliation I propose** maintains the spirit of the document, which is what matters. He defines four tests, and the first is: *"Can I explain what this animation communicates in one sentence? If the answer is 'it looks beautiful', remove it."*

So the LP rule is: **the layer that moves needs to be explaining the product.** The lead crossing the table moves because **that's what the lead does**. The agent's piece lights up when his turn starts because **that's when he acts**. Depth for depth — three planes sliding at different speeds just to give a 3D sensation — remains prohibited here too.

In practice this separates two things that look the same:

| Allowed on LP | Still banned |
|---|---|
| Layer moves because it represents a real step in the system | Layer moves to give a sense of depth |
| State changes when the scroll reaches the point that explains it | Element fades just because it entered the viewport |
| Movement has a beginning and end linked to a product fact | Continuous motion background, decorative |

**✅ APPROVED by Rafael on 07/27/2026.** It becomes a new document — `docs/design-system/10-landing-motion.md` — declaring the scope. So it is not a silent violation of doctrine; it is a registered extension of it. `09-anti-patterns.md` himself says that anti-patterns are the memory database of the design system and must be updated by PR.

---

## 1. Page strategy

### The pipeline, and why it is not linear

The three objectives are not a sequential pipeline — they are **three outputs** that the same page serves for different people:

| Objective | Who does it | Where the page offers |
|---|---|---|
| ⭐ Star in repo | dev/technical evaluating | header, proof block, footer |
| 📦 Installation on VPS | technician or reseller | sections 9 and 10, persistent CTA |
| 💳 VPS Subscription | business owner | final banner + hero CTA |

The main narrative speaks to **the business owner**. He is the one who pays for the VPS, and the page is in PT-BR. The dev isn't ignored — he has an entire block made for his skepticism (§7), but that block doesn't hijack the story.

### Golden rule of content

Each section answers **one** question that the visitor actually has, in this order: *what is this? · why should I care? Does this really work? Does it work for my case? · how do I start? · how much does it cost?*

Section that does not respond to any of them leaves the plan.

---

## 2. Non-negotiable restrictions

**Do design system** (`09-anti-patterns.md`):
Atkinson Hyperlegible + IBM Plex Mono · no Inter/Geist · **no purple/blue/pink gradient** · Sage solid primary button `#67885d` · no glassmorphism · Phosphor duotone (never Lucide, never Sparkles icon for AI — use `Brain`) · background `#faf9f6`, never pure white · shadows `rgba(20,18,14,X)`, never pure black · no `transition: all`.

**From GEO** (27/07 survey):
Server-side rendering required — **no AI crawlers run JavaScript**. All textual content exists in the served HTML; scrollytelling is layered on top. `<html lang="pt-BR">`, `og:locale=pt_BR`, hreflang at `<head>`. Update date visible on the page.

**Performance:**
Layers only animate `transform` and `opacity` (GPU). AVIF images with WebP fallback. Only the hero has loading priority; the rest is lazy. Budget: LCP < 2.5s on 4G.

**Accessibility:**
`prefers-reduced-motion` drops to the final static state of each scene — the page continues telling the entire story without any movement. Every image has `alt` which describes the **fact**, not the aesthetics.

---

## 3. Page structure

```
HEADER (sticky, fino)
 ├─ 1. HERO — A Mesa Viva
 ├─ 2. O problema — dois vilões nomeados
 ├─ 3. A virada — Sistema Operacional Comercial Vivo
 ├─ 4. SCROLLYTELLING — A vida de um lead        ◄ peça central
 ├─ 5. Como o sistema pensa — o turno do agente  ◄ vista explodida 3D
 ├─ 6. Nada morre — o Radar e o follow-up
 ├─ 7. Prova — bloco técnico (trilha do dev)     ◄ CTA de star
 ├─ 8. Um núcleo, N nichos
 ├─ 9. Para quem instala para clientes
 ├─ 10. Instalação — um comando
 ├─ 11. Quanto custa — honestidade como argumento
 ├─ 12. FAQ citável
 ├─ 13. BANNER HostGator (reconstruído)          ◄ conversão VPS
FOOTER
```

---

## HEADER

Thin, sticky, background `#faf9f6` with `border-bottom` of 1px that only appears after 40px of scrolling.

```
[■ DeskcommCRM]     Como funciona · Prova · Instalar · Preço      [GitHub ⭐] [Instalar na VPS]
```

- `[GitHub ⭐ 116]` — secondary, ghost, **with live counter**. Rafael's decision, against my initial recommendation and with a better argument than mine: 116 for a Brazilian CRM with 3 months of life reads as real traction, not as a hobby — the ~1k rule that the research uses is for an English-speaking infrastructure project, another market. The number is fetched from the GitHub API and cached; never hardcoded (handwritten social proof rots and becomes smaller than reality).
- `[Instalar na VPS]` — Sage solid primer.
- Mobile: logo + primary button; the rest becomes a menu.

---

## 1. HERO — A Mesa Viva

### O conceito

The name of the product becoming an image. **Deskcomm = Desk + comm — the commercial table.** The hero is an isometric table seen from above, where the entire commercial operation is **a single surface**: the conversation, the pipeline, the agent, the follow-up — distinct pieces linked by visible tracks.

Why this is the right choice and not another: it is the only image on this page that **no competitor can use**, because it comes from the etymology of its name. A generic CRM might show a kanban. None can show "the table".

And it conveys the thesis without needing to say it: if everything is on the same table and the pieces are connected, **nothing falls to the floor**. It is the "living system" as a visual fact, not as an adjective.

### Layout

Asymmetrical, not centered. Copy on the left taking up ~42%, table on the right bleeding out of the margin — suggests that the table continues beyond the screen.

```
┌──────────────────────────────────────────────────────────────┐
│  Desk + comm                                                  │
│  ─────────────                            ╱▔▔▔▔▔▔▔▔▔╲        │
│                                        ╱   ▢     ▢   ╲       │
│  Sua operação comercial                │  ╲   ╱ ╲   ╱ │      │
│  numa mesa só.                         │   ▢─────▢    │      │
│  E nada morre em cima dela.            │  ╱   ╲ ╱   ╲ │      │
│                                        ╲   ▢     ▢   ╱       │
│  Agentes de IA atendem no WhatsApp,     ╲▁▁▁▁▁▁▁▁▁▁▁╱        │
│  qualificam e movem o funil — no                              │
│  seu servidor, sem mensalidade.        ● lead entra           │
│                                                               │
│  [Instalar na VPS]  [Ver no GitHub]                          │
│  MIT · sem plano pago · roda em 2 GB                         │
└──────────────────────────────────────────────────────────────┘
```

### Copy

> **Eyebrow:** `Desk + comm — o comercial de mesa`
>
> **H1:** Your commercial operation in one table.
> **And nothing dies on top of it.**
>
> **Sub:** AI agents respond to WhatsApp, qualify the lead and move the pipeline — with everything recorded and auditable. On your server, without monthly fees per user.
>
> **Primary CTA:** Install on my VPS
> **Secondary CTA:** See code at GitHub
> **Microcopy:** MIT license · no paid version · runs on a 2 GB VPS

The second line of the H1 is the phrase that anchors the category. It comes from the doctrine (`sistema-vivo.md`) and is the only promise on this page that competitors **cannot repeat without lying**.

### Layers and motion

Five PNGs stacked, order from bottom to top:

| # | Camada | Comportamento |
|---|---|---|
| 1 | Table top (shadow + surface) | static |
| 2 | Connection tracks between parts | light up in sequence when entering (once) |
| 3 | Pieces: conversation, pipeline, agent, follow-up, log | static |
| 4 | Floating part labels | fade + 8px rise, stagger 50ms |
| 5 | The lead (a sage point) | travels the conversation path to the pipeline |

**Scroll movement:** the camera **doesn't** do depth parallax. It does just one, explainable thing: as the scroll descends, the table **tilts slightly** (from ~18° to ~12° of isometry), like someone approaching to take a closer look. One sentence: *"you're getting closer to the table"*. It is the transition to §4, which takes place **on the same table**.

`prefers-reduced-motion`: table at final angle, tracks lit, lead positioned midway. Entire story, zero movement.

---

## 2. THE PROBLEM — two named villains

We do not compare with any product. We name **two situations** that the visitor recognizes in the operation itself. This repositions the competitor from “another CRM” to “the way you work today” — and no one defends the way you work today.

> **Title:** You don't lose sales due to lack of leads.
>
> **Villain 1 — The CRM that is a beautiful spreadsheet.**
> The lead comes in, someone registers, and nothing happens. Next thing you know, he's gone — and no one can say when or why. The system saved his name and lost the story.
>
> **Villain 2 — The robot that responds and disappears.**
> Answers quickly, responds to anything, and disappears. If you promised a deadline that doesn't exist, you find out from the customer. It is not possible to audit what he said, much less why he said it.
>
> **The twist:** Both have the same root: the system is not responsible for what happens next.

Layout: two columns, each villain with a small 3D illustration (see §Images: `viloes-01`, `viloes-02`). No generic icons.

---

## 3. THE TURN — Vivo Commercial Operating System

Here the category is named and — crucially — **defined by verifiable criteria**. Category without criteria is an adjective; with discretion, it is standard.

> **Title:** A **live** commercial operating system.
>
> **Sub:** Vivo has a definition, and the definition is written in the repository before being on this page. There are five rules that every part of the system must comply with:

Five items, each with a mini-diagram and verifiable wording:

| # | Rule | How does it happen |
|---|---|---|
| 1 | **Nothing is an island** | every piece has an entrance and exit — the architecture map is public |
| 2 | **No lead dies without diagnosis** | stopped demand appears on the Radar classified by risk |
| 3 | **Every AI action is auditable** | 7 checks per submission, each one becomes a record — including those that block |
| 4 | **Invisible log is dead log** | every relevant mutation becomes an activity on the timeline, on the screen |
| 5 | **Follow-up is the anti-death** | open demand with no next step is treated as a leak |

> **Closing:** This is not what we promised. It is the criteria that a change must pass to enter the system — it is at `docs/doctrine/living-system.md`, and the checklist of seven questions is answered before each merge.

---

## 4. SCROLLYTELLING — The life of a lead ◄ centerpiece

**The most important section of the page.** This is where the promises become something that the visitor *sees happen*.

Formato: **sticky image on the right, scrolling text on the left.** The visitor descends, and the same table scene changes state with each block of text. One scene, seven states.

Why sticky instead of a sequence of loose images: it maintains the spatial continuity that the design system values — the table doesn’t disappear and return, it **evolves**. It's the same table as the hero, now seen up close.

### The seven beats

| # | Text (left) | What changes in the scene (right) |
|---|---|---|
| 1 | **09:41 — a message arrives.** "Do you deliver to Salvador?" Before any response, the system already knows who it is: history, requests, what was agreed last time. | Conversation piece lights up. A context card appears next to it with the contact details. |
| 2 | **The agent reads before speaking.** He searches **your company's** knowledge base — your deadline, your policy, your catalog. Don't invent it. | Line connecting the agent to the knowledge base piece; documents light up in sequence. |
| 3 | **Seven checks before sending.** Unsubscribe, LGPD, anti-ban, text variation, deterministic promise, semantic promise, automation warning. In that order, always. | Seven small gates appear in a row. Six pass green; **an amber slash** and the message returns. |
| 4 | **Including what he decided NOT to send.** The agent was going to promise delivery within 24 hours. Promise verification failed: this deadline does not exist in your catalogue. It is recorded what he was going to say and why he didn't say it. | Zoom into the amber gate; a record materializes with the reason for the refusal. |
| 5 | **The lead moves alone.** Once qualified, it changes stage in the pipeline. The etiquette comes in, the person responsible is defined — and each movement has a reason recorded. | The lead point travels along the track to the pipeline piece and sits on a new column. |
| 6 | **When it's human time, they get context — not raw talk.** Summary of what happened, what was agreed upon, what objections came up, and what the next step is. | The agent's piece passes the baton to the attendant's piece; a summary card moves between them. |
| 7 | **And if no one responds, the system won't let it die.** Scheduled follow-up. If it cools, the lead appears on the Radar classified by risk — before turning into a loss. | Follow-up part lights up; a time counter starts; the lead gets an amber "at risk" ring. |

**Motion:** each state change is `opacity` + `transform` of a layer, triggered when the corresponding text block enters the central area of the viewport. Nothing moves continuously. Nothing moves without the text next to it explaining what it is.

`prefers-reduced-motion`: becomes a vertical stack — each beat with its final state image, no sticky, no transition.

**Mobile:** sticky does not work well on small screens. It becomes a sequence: text, image, text, image. The story is the same.

---

## 5. HOW THE SYSTEM THINKS — the agent’s shift

Here comes the **3D exploded view** — the piece that satisfies “see how the system thinks”.

> **Title:** What happens between the question and the answer.
>
> **Sub:** Not a call for an AI model. It's a shift with stages, and each one leaves a trace.

A 3D part exploded into stacked horizontal layers, each labeled, with the connections visible between them:

```
        ╔═══════════════════════╗
        ║  MENSAGEM CHEGA       ║
        ╚═══════════╤═══════════╝
        ╔═══════════▼═══════════╗
        ║  CONTEXTO             ║  histórico + contato + funil
        ╚═══════════╤═══════════╝
        ╔═══════════▼═══════════╗
        ║  CONHECIMENTO         ║  busca na base da SUA empresa
        ╚═══════════╤═══════════╝
        ╔═══════════▼═══════════╗
        ║  DECISÃO              ║  responder · mover · escalar
        ╚═══════════╤═══════════╝
        ╔═══════════▼═══════════╗
        ║  7 VERIFICAÇÕES       ║  ◄ pode vetar e devolver
        ╚═══════════╤═══════════╝
        ╔═══════════▼═══════════╗
        ║  ENVIO + REGISTRO     ║
        ╚═══════════════════════╝
```

**Motion:** when entering the viewport, the layers separate vertically (the "explosion") **once**, in 320ms with the `ease-out-slow` curve of the design system. Then they stop. A pulse travels down the connections once, showing the path.

Worthwhile detail: the checks layer arrow **returns** to the decision. It's the instructive veto — the gate doesn't just stop it, it returns reason to the model. It's a fact of code (`lib/agent-engine/guardrails/before-send.ts`) and almost no product can draw this.

---

## 6. NOTHING DIES — Radar

Short, high-impact section, anchoring the most salable invariant.

> **Title:** The question no CRM answers: **How many leads are dying right now?**
>
> **Body:** Radar responds. All open demand is classified — **critical**, **at risk**, **in flight** — by the time without interaction and by what was pending. It's not last month's report; is the state now.
>
> **Closing:** A number on the screen that doesn't change a decision is noise. This changes.

Imagem: 3D composition of the Radar with three concentric rings, leads distributed by risk range.

---

## 7. PROOF — the dev block ◄ parallel track

Deliberately technical and dense. The business owner jumps; the skeptical dev stops here. It's also the most citable block by LLM, because it's where the verifiable numbers live.

> **Title:** Don't believe it. Check it out.
>
> Four cards, each with the path in the repository:

| Affirmation | Where to check it out |
|---|---|
| **Isolation between clients is tested with each change.** The CI goes up a clean Postgres and runs 364 invariant tests. One of them creates two organizations and proves that one does not see any rows from the other — and a control case first proves that the rows exist, otherwise the test would pass with the table empty. | `tests/invariants/rls-isolation.test.ts` |
| **Seven checks before each submission, in a fixed and versioned order.** Each evaluation becomes a durable, exportable record — including those that have been blocked. | `lib/agent-engine/guardrails/before-send.ts` |
| **Updating does not break.** The update path is tested: the schema is applied to a new database and reapplied to an existing database, proving idempotence. | `scripts/test-db.sh` |
| **MIT, no paid version, no locked functionality.** What you install is the complete product. | `LICENSE` |

> **Block CTA:** ⭐ Star GitHub — *this is what helps other people find the project.* `[116 estrelas]`

Clean star request, no reward. Encouraging stars with freebies violates GitHub policy — and **90.42% of repositories with fake star campaigns were deleted**.

---

## 8. ONE CORE, N NICHES

> **Title:** The same system serves those who sell consultations and those who sell sneakers.
>
> **Body:** The pipeline vocabulary is configurable: *lead* becomes **Customer**, **Patient** or **Buyer**; *won* becomes **Paid**, **Scheduled** or **Closed**. It's not a theme, it's not a fork, it's not a "clinic version" — it's the same core, configured.

Light interactive: four tabs (E-commerce · Clinic · Real estate · Services). Changing the tab swaps the labels in the same pipeline diagram. One image, four states — **not** four images.

---

## 9. FOR THOSE WHO INSTALL FOR CUSTOMERS

> **Title:** Install for your customers. With your brand.
>
> **Body:** Two variables in `.env` exchange names and logos throughout the interface — without touching code, because edited code is lost in the next update. MIT License: can modify, host for third parties and charge. No royalty.
>
> **Honesty that sells:** colors and fonts still require changing the design system, and branding is by installation, not by organization. It's all written in the guide.
>
> **CTA:** Read the agency guide →

Imagem: the same screen on two different brands, side by side.

---

## 10. INSTALLATION

> **Title:** A command. Two hours of setup. No monthly fees ever again.

Real, copiable code block:

```bash
git clone https://github.com/melgarafael/DeskcommCRM.git
cd DeskcommCRM/hostgator-setup-kit
bash install.sh
```

Three support columns:

- **2 GB of RAM is enough** — the server doesn't compile anything, it downloads a ready-made image.
- **Automatic HTTPS** — certificate issued on first access.
- **Changed? There is an assistant** — open Claude Code inside the VPS and he will guide you through conversation, with nine environmental traps already mapped.

> ⚠️ **We do not promise installation time anywhere on this page.** The kit does not state this and we do not measure it. The real bottleneck is creating the bank account and DNS propagation, not the script. Promising "30 seconds" is the first broken promise.

---

## 11. QUANTO CUSTA

> **Title:** The software is free. You pay the server.
>
> **Body:** There is no paid version, there is no locked functionality, there is no charge per user. Your team grows, your account doesn't. What you pay for is the VPS it runs on and the AI keys it consumes.
>
> **Contrast, without mentioning anyone:** Closed platform charges per attendant. Five people in the commercial cost five times. Here, five or fifty cost the same VPS.

No plan table — we have no plans. Just one, honest block.

> ⚠️ **Whose promise is this.** "There is no charge per user" and "we have no plans" are
> Promises **from the project** about the software: neither the maintainer nor a paid version charge for
> person. Those who install and resell can charge their own customers with plans that limit people —
> is his installation, not ours ([ADR-0004](../adr/0004-cobranca-do-revendedor.md)). This section
> talk to someone who installs it for you; do not extend the promise to a reseller's end customer.

---

## 12. QUOTABLE FAQ

Deliberate format (this is what GEO research measured as effective): **literal question as visible H2**, direct answer in first two sentences, verifiable number when available. As visible HTML — not as hidden JSON-LD, which Google deprecated for the FAQ.

1. Quanto custa o DeskcommCRM?
2. Do I need programming skills to install it?
3. Which VPS do I need?
4. Does it work with common WhatsApp?
5. For what type of business?
6. Can I install it for my customers and charge them?
7. How do I update later?
8. Does my data stay in Brazil?
9. What happens if the AI makes a mistake?
10. Do I need a credit card to test?

Number 9 is the most important and almost no one responds: *"Each message goes through seven checks before leaving, and all of them are recorded — including those that blocked sending. When the agent should not continue alone, he passes it on to a human with a summary of what happened."*

---

## 13. BANNER HOSTGATOR — rebuilt

Rebuilt in fluid HTML (the original is a fixed 1680×600 and breaks on mobile), **maintaining the HostGator** visual cues — orange `#F67922`, navy `#073f60` — as a clearly delimited **partner block**. The palette break becomes intentional rather than accidental: a full-width strip, with a breather before and after, reads as "here something else begins."

Removidos: **OpenClaw** and **Hermes** — are unrelated to Deskcomm and dilute the conversion.

> **Eyebrow:** Official partner
> **Title:** Sovereignty with AI is at HostGator
> **Body:** Datacenter in Brazil: CRM stores your data without taking it out of the country. That's where DeskcommCRM was made to run.
> **CTA:** Subscribe to VPS with partnership discount →
> **Microcopy:** partnership link — subscribing to it supports the project

⚠️ The body said "no international data transfer", and this is only complete as long as no foreign AI provider is connected: the customer service AI sends the conversation to the connected provider, and the Jev, when connected, sends each customer message to the TypeSafe AI, in the USA, one at a time and without the rest of the conversation. The full caveat is in [`docs/white-label.md`](../white-label.md), "The legal argument that closes the sale in Brazil".

---

## FOOTER

Four columns + bottom bar.

| Product | Documentation | Community | Project |
|---|---|---|---|
| How it works | Installation Guide | GitHub Discussions | MIT License |
| For agencies | Guide for agencies | Issues | Changelog |
| Price | Architecture | YouTube | Security |
| FAQ | Living System Doctrine | Instagram | Contribute |

Bottom bar: `DeskcommCRM · MIT · Feito no Brasil` · **`Página atualizada em [data]`** — visible, not just in the schema: research measured that **75% of pages cited by AI were updated in the last 12 months**, and the update date discriminates better than the publication date.

---

## Image inventory

**11 images.** All 3D, generated later in ChatGPT based on the prompts in the next section.

| ID | Where | What it shows | Layers |
|---|---|---|---|
| `mesa-01` | Hero | The complete isometric table | 5 (top · tracks · parts · labels · lead) |
| `viloes-01` | §2 | Table with disconnected parts, a lead falling through the gap | 1 |
| `viloes-02` | §2 | Robot part talking to itself, no exit track | 1 |
| `cena-01..07` | §4 | Seven states of the same scene in close-up | 4 each, shared |
| `turno-01` | §5 | Exploded view of agent shift, 6 layers | 7 (6 layers + pulse) |
| `radar-01` | §6 | Radar with three risk rings | 3 |
| `nichos-01` | §8 | Neutral pipeline, labels as separate layer | 2 (base + 4 label variants) |
| `marca-01` | §9 | Same screen on two brands | 1 |

**Total files:** ~28 PNGs (counting layers). In AVIF this is under 1.2 MB in total, with only hero in priority loading.

---

## Art direction for 3D images

⚠️ **This is the biggest quality risk for the entire page.** Eleven images generated in different sessions become eleven different styles, and the page starts to look like a collage. The defense is a fixed style block, pasted **the same** into every prompt, and generates everything in the same session.

### Style block (paste at all prompts)

```
Isometric 3D render, 30-degree camera angle, orthographic projection.
Matte clay material — soft, slightly rough, no gloss, no chrome, no glass, no neon.
Palette strictly limited to: warm off-white #faf9f6 background, surface #ffffff,
warm greige #e7e3da for structure, desaturated sage green #506d48 for active
elements, muted amber #b8863b for warnings only. No other colors.
Soft studio lighting from upper left, long soft shadows in warm grey rgba(20,18,14,0.10).
No text, no labels, no UI chrome, no icons inside the render.
Generous empty space around the subject. Calm, precise, architectural.
Transparent background (PNG with alpha).
Style reference: architectural maquette, not videogame asset.
```

### Layer rules

Each layer is generated as a separate PNG **with alpha**, in the same frame and scale. The way to achieve this: generate the complete scene first, then ask for each isolated element *"same scene, same camera, same lighting, only the [X], everything else fully transparent"*.

Labels **never** go into the image — they are HTML on top. Three reasons: text in images is not read by search engines or AI crawlers, cannot be translated, and is jagged on the retina.

### Hero prompt (`mesa-01`)

```
[BLOCO DE ESTILO]

An isometric 3D scene of a single large rounded rectangular desk surface,
floating, seen from above at 30 degrees. On the desk sit five distinct low-profile
modules connected by thin recessed channels carved into the desk surface:
1. a rounded module suggesting a conversation thread (stacked soft plates)
2. a module of four vertical columns of small tiles (a pipeline)
3. a central rounded module, slightly taller, in sage green (the agent)
4. a small circular module with a subtle ring (follow-up timer)
5. a flat wide module of thin horizontal lines (the log)
The channels connecting them are recessed grooves, sage green at the bottom.
A single small sage sphere sits at the entrance of the conversation module.
Nothing is detached; every module touches at least two channels.
```

Then, one pass per layer: `tampo`, `trilhas`, `peças`, `lead`.

---

## What do I need you to perform

| # | Item | Why |
|---|---|---|
| 1 | **Approve motion extension** (§0) | otherwise the LP violates the doctrine that the repo declares |
| 2 | **`deskcomm.com.br` pointed** | I'll let you know when the LP is ready to deploy |
| 3 | **Generate the 11 images** with the prompts | you do it on ChatGPT; I deliver the ready-made prompts, one per file |
| 4 | **Confirm site repo** | `deskcomm-site` public, separate from CRM (so clone does not receive LP) |

---

*Plan written on July 27, 2026.*

---

## Appendix — approved reference standards

References sent by Rafael on 07/27: **Google CodeWiki** and **Twenty CRM**. We take advantage of the *mechanism*; the palette remains ours.

### Do CodeWiki — the solid that opens into its own faces

A wireframe cube that, when rolled, unfolds into the faces that compose it, each carrying an icon. It's the best motion reference there is for **§5 (agent's turn)**: a closed block turning its layers.

**We adopt:** the closed → open mechanics, fired once, with the parts maintaining alignment on the same axis.
**We reject:** black background and blue radial *glow*. They violate anti-pattern #3 (`gradiente roxo/azul/rosa`) and #4 (`bg cool-gray`). Our highlight equivalent is **absence of shadow**, not emitted light — consistent with matte clay material.

### Do Twenty — trilho numerado + visual sticky

Large title on the left, short paragraph at the bottom, **numbered vertical rail** (`01`, `02`, `03`) on the left margin marking the current step, and the visual on the right evolving according to the scroll.

**We fully adopt it in §4.** The numbered trail solves a real problem in scrollytelling: the visitor always knows which step they are on and how many are left. Without it, long sticky becomes disorientation.

**Rail specification:** 1px vertical line at `border`, with the active segment at `accent` and the number at IBM Plex Mono. The current step number is `text`, the others are `text-muted`. 200ms transition only in `color` and `background`.

### Do Twenty — the substrate texture

Isometric landscape of thousands of micro-rectangles, very low contrast, which reads like "the mass of data underneath". It gives density without competing with the content.

**We adopted** as the background of the technical sections (§5 and §7), at `#e7e3da` over `#faf9f6`, with opacity ≤ 8% and `pointer-events: none`. See `textura-01-substrato` in the prompts.

**Caution:** this texture is pure decoration — it doesn't explain anything. That's why it is **static**. Moving it would be exactly the decorative parallax that §0 keeps prohibited.
