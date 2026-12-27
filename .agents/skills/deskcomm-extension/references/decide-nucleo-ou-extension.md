# Core or extension — the rule, and both sides of it

The law is [`docs/doctrine/extensions.md`](../../../../docs/doctrine/extensions.md). Here it is
applied, with examples on both sides, because the rule is short and its application is what deceives.

## The deciding question

> **If no organization on this installation activates this, does ordinary operation remain complete?**

If **yes**, it may be an extension. If **no** — because identity, authorization, isolation, auditing,
contracts, or the delivery chain depend on it — it is core.

Note what the question is **not**: it is not *"does this serve many people?"*. Being useful to several sectors
is a sign of reuse, not an obligation to be on for everyone. A commission routine serves the
clinic, real estate agency, and store, and remains an extension; the audit log serves only those who audit,
and it is core.

## The four destinations

| Destination | What supports the classification |
|---|---|
| **Core** | Ordinary operation or shared guarantee: contacts, conversations, pipelines, identity, authorization, action trail, AI infrastructure, delivery chain. Fixing behavior already shipped stays in the responsible component. |
| **Extension** | Additional journey, appearance, integration, or niche specialization, with its own configuration, data, and maintenance, whose absence does not compromise ordinary operation. |
| **Both** | A generic hook in the core and an extension that consumes it. The hook only enters with a real consumer, a contract, and proof on both sides — there is no inventory of hypothetical hooks. |
| **Infrastructure / documentation** | Build, CI, installation kit, internal tooling, documentation. An `update.sh` that was failing is infrastructure. |

## Extension — examples

- **Barber shop ledger**, **salesperson commission**, **loyalty card**: a niche journey
  with its own data; turned off, nobody loses a conversation, pipeline, or send.
- **Visual theme**, **a set of guidelines for a sales method**: appearance and content.
- **Integration with a segment-specific ERP**: those who do not use that ERP lose nothing.
- **A clinic post-service script** (this skill's example package): text that guides
  and leads to screens that already exist.

## Core — examples, and why they hurt

- **Finance: accounts, payment methods, chart of accounts, one-off entry.** It is core **by
  the product owner's decision**, not by deduction from the rule — it is written in the doctrine. What becomes an
  extension is what sits **on top of** it. "Finance" is not a single destination.
- **Roles, permissions, MFA, isolation between organizations**: they are the shared guarantee. An
  installation without them is not a simpler installation, it is a broken one.
- **Auditing and receipts**: if they could be turned off, proof of who did what would be optional.
- **WhatsApp delivery chain, anti-ban, STOP detection**: the whole ordinary operation
  depends on it; and an opt-out rule that applied only to whoever installed something is a legal liability.
- **Fixing behavior that has already been distributed.** If the pipeline gets a calculation wrong, the fix is in the
  pipeline. Classifying it as "would be an extension" does not authorize removing from the core what is already on someone's VPS:
  that requires demonstrated equivalence and an explicit migration.

## "Both" — the most common case of a large PR

You want a niche journey, and it needs a hook the core does not offer. The destination is
**both**: a generic hook in the core, with a contract, and the extension that consumes it. The condition is
deliberately hard — the hook enters **together with the real consumer**, not before. An inventory of
hooks that someone might use is debt wearing the clothes of architecture.

In practice, that almost always means: open an issue describing the whole journey and wait for the
hook's design, instead of sending the hook alone.

## What to do when the destination is "extension" and the tool does not exist yet

This is the most frequent case today, and an honest answer matters more than the rule.

The declarative package that exists has **no table, screen, menu, or code**. Ledger, commission, and
loyalty are extensions by the rule and **cannot be built as a package today** — they need to store
data. Their path is the native module from
[ADR-0002](../../../../docs/adr/0002-tables-of-module-in-a-database-only.md), accepted on 2026-09-17 and
**not yet built**. There is no date, and this guide does not invent one.

The doctrine anticipates exactly this situation: *"while the platform is being built, 'extension' is a
destination, not a requirement to use a tool that does not yet exist"*. So:

1. Do not throw the work away. Record the journey in an issue, with what it needs to store.
2. If part of what you did is generic and useful to the core today (a fix, a hook that ordinary operation
   already uses), separate that part — it enters through the normal PR path.
3. If what remains is content — guidance, a script, a sequence of steps — that **is** packageable
   today. Turn it into a declarative package and submit it.
4. Every PR that changes behavior declares the destination and the reason (Definition of Done item 18).
   Declaring "extension, and the data-carrying journey waits for ADR-0002" is a complete answer.
