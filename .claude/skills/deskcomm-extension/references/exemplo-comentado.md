# The example package, annotated

The file is [`pacote-de-exemplo.json`](./pacote-de-exemplo.json). It is valid: it passes
`parseManifest()` and the host's `checkCompatibility()`, and the command that proves it is the same one
you will run on yours:

```bash
bash .agents/skills/deskcomm-extension/scripts/validar-pacote.sh \
  .agents/skills/deskcomm-extension/references/pacote-de-exemplo.json
```

Copy the file, replace `publisher`, `name`, the texts, and the cards' `id`s, and validate it again.
**Do not copy the `sha256` from anywhere** — it is calculated from your bytes.

## What it is

A clinic post-service script: two cards in the CRM hub, each with a button that leads to
a screen that already exists. It uses **two** ports — Conversas and Agenda — to show the whole
vocabulary, and both are declared in `permissions`.

## Line by line, what is a decision and what is an obligation

```json
"host_api": { "min": 2, "max": 2 }
```
**Decision.** It is the window the author guarantees. `min: 2` because the package uses ports that only exist from
version 2 of the host contract; a package that uses only `tasks.open` may declare `min: 1`
and remain honest. A `max` greater than the current host is a promise about a contract you have not
read — do not do it.

```json
"permissions": ["navigation.inbox", "navigation.agenda"]
```
**Obligation.** One permission for each port the cards use, with nothing extra. This list is what the screen
shows to whoever will accept the extension — it is the sentence "this extension will take you to Conversas and
Agenda", written in machine vocabulary.

```json
"data": { "mode": "none" },
"dependencies": []
```
**Obligation, and it is the format's honesty.** The package stores nothing and depends on no one.
If your idea needs to store something, it does not fit here — see the last section of `SKILL.md`.

```json
"configuration": { "density": "comfortable", "show_description": true }
```
**Decision, with a short shelf life.** These are the defaults with which the extension is created in an organization.
Once someone has configured it, a new version's defaults do **not** reach that organization — what the administrator
chose is worth more than what you changed your mind about.

```json
"id": "quem-nao-remarcou"
```
**A decision that becomes a contract.** It is what the guide URL carries. Keep it across versions; renaming
breaks the link someone left open.

```json
"blocks": [ { "heading": …, "body": … } ]
```
**The content.** This is where the value of a declarative extension lives: the text a receptionist reads before
clicking. Note what the example's blocks do — they say **what to do first** and **why**, with
a specific instruction ("offer two time slots"), not generic advice. A card that says
"organize your tasks" does not justify an installation.

```json
"action": { "label": { "pt-BR": "Abrir conversas" }, "capability": "inbox.open" }
```
**A decision within a closed vocabulary.** The label is yours; the port is chosen from a list of
six. There is no address in the package — and the label must tell the truth about where the click leads.

## What the example deliberately does not have

- **No URL.** Not the project site, not documentation, not an image. The spec refuses asset URLs in the
  package, and a clickable address inside a third-party package, rendered on the screen of whoever
  installed it, is a deception vector. Authorship and project site are **catalog** metadata — the
  artifact that goes through human review (ADR-0003, D3).
- **No `<b>`, no markdown.** Text is rendered as text.
- **No integration promise.** The package does not talk to an ERP, does not send messages, does not read a task
  or conversation. Whoever writes a `summary` suggesting it does is advertising what does not exist.
