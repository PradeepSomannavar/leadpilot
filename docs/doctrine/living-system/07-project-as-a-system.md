# 7. The project as a system

> The same invariants apply one level higher: the project that produces the software is also a system, and fails for the same reasons.

---

# Principle

## 7.1 The meta-invariant

An open software project is a system with elements (code, documentation, people), relationships (contribution, adoption, funding), and a purpose. Therefore, it is subject to the seven invariants — and the most violated, by far, is the fifth: **information with purpose**.

The recurring irony: teams build impeccable observability for the customer's customer and **none for themselves**. They know how many leads the user lost, and they don't know how many installations of the software itself there are, where they get stuck, or what no one uses.

> If you can't answer "how many instances are alive and where they fail", your design violates invariant 5 at level meta — and is flying in the dark.

## 7.2 Three audiences, three distinct loops

The most common strategic mistake is to treat this as a single pipeline. There are three systems with different incentives, and each has its own friction.

| Public | What do you want | What holds back | Fatal friction |
|---|---|---|---|
| **Who implements** | Let it work today, on its infrastructure | Installation without surprises; first week without scare | Error on first deploy |
| **Who contributes** | Understand quickly and see the code itself enter | First contribution accepted in a short time | Red check it's not his fault |
| **Who sponsors** | Justify budget internally | Number that grows and can be shown | No metrics other than apparent popularity |

Each requires a different artifact, and none of them are "more code."

## 7.3 The adoption reinforcement loop — and why it stays open

There is a boost loop available in every open project:

```
implantação real → caso de uso concreto → conteúdo → atenção
       ↑                                                  │
       └──────────── mais implantação ←───────────────────┘
```

He is the entire engine. And **it stays open for a banal technical reason: self-hosted software is blind.** Without a signal back, whoever builds it doesn't know how many instances there are, where they break, which was abandoned in the first week. The loop does not close because the feedback is missing — invariant 7, applied to the project.

This has three consequences that accumulate:

1. **Priority is guessed.** We work on what seems important, and not on what really stops people.
2. **The sponsor does not have a number.** Popularity in a repository does not convert into a budget, because it does not translate into anything it measures.
3. **The use case doesn't come back.** Every successful deployment is potential content that no one knows exists.

## 7.4 Telemetry with integrity

Closing this loop requires feedback, and feedback in self-hosted software is a delicate matter—deservedly so. Doing it right is possible, and the difference lies in five rules:

1. **Explicit consent.** Ask at installation, with the default answer being the one the user chose — not the one that favors the collector.
2. **Content declared in full.** A page that lists each field sent, in common language. Not a legal policy.
3. **Switchable by command**, documented in the same place it is activated.
4. **Nothing identifiable.** No end customer data, no message content, no identifier to reconstruct who you are. Version, platform, triggered functionality, error occurred — and that’s it.
5. **Aggregate returned to the public.** Whoever contributed the data sees the result.

The fifth rule is the one that transforms collection into reciprocity, and it pays triple: it is the sponsor's metric, it is the map of where the product fails, and it is content in itself — a public adoption panel for an open project is promotional material that updates itself.

Without these five, telemetry is extraction, and extraction in an open project costs reputation — which is the only capital it has.

## 7.5 Contribution friction

The same analysis as in chapter 3 applies to those who contribute. The outcome is: **first contribution accepted.** Everything before that is friction.

Where it accumulates, in order of mortality:

| Friction | Why it kills |
|---|---|
| **Red check by configuration, not by code** | The person concludes that they broke something and gives up before asking |
| **Environment that does not go up in one attempt** | The cost of entry exceeds curiosity |
| **No actual input tasks** | Without a door, only those who already know the system can get started |
| **Slow review** | Interest has a short half-life; a week has already dissipated |
| **Implicit doctrine** | The contribution is refused due to an unwritten rule — and no one comes back after that |

The last one is the most expensive and the least noticed. **A written doctrine is, among other things, a welcoming instrument**: it allows someone from the outside to get it right on the first try. A doctrine that only exists in the head of those who maintain the project turns all external contributions into trial and error — and no one tries twice.

## 7.6 The right metric is not the popular one

Popularity in repository measures intent, not usage. Someone schedules a project and never comes back.

The outcome that matters depends on the model. For software that installs:

| Signal | Measure | Valley |
|---|---|---|
| Stars | Momentary intention | Little |
| Repository copies | Intention to move | Something |
| **Installations that survive the first week** | Actual use | **Very** |
| **Contributions accepted from outside** | Community health | **Very** |
| Active instances by period | Retention | Very |

Apply rule 3.3 here, from the efficiency/damage pair: **the adoption counter-metric is mortality** — how many facilities died in the first week, and why. A project that only publishes adoption is publishing half the truth, and it's the half that doesn't help improve anything.

## 7.7 Support without charging the end user

When funding comes from third parties who benefit from growth — rather than user subscription — the incentive design changes and needs to be explicit:

- The sponsor needs **a number that he already knows how to interpret**, linked to his benefit.
- The number needs to be **verifiable and published**, not an assertion by those asking for sponsorship.
- The sponsor's interest must be **aligned with the user's**, not in conflict. Financing that pushes the product in a direction that the user does not want erodes the basis that financed it.

The sanity test: **if the product improves a lot for the user, does the sponsor earn more or less?** If it earns more, the alignment is structural and the arrangement lasts. If you earn less, the arrangement has an expiration date and it's best to know that from the beginning.

## 7.8 Doctrine is the artifact that travels

A strategic observation, and it applies beyond this project.

**The code is a sample. Doctrine is what replicates itself.**

A system solves a domain; it competes with all others that solve the same domain. A method crosses domains and does not compete with anyone, because the category is usually empty. Whoever establishes himself as a systems architect establishes himself through a **text that other people start to use to think** — and the software is proof that the text works.

Practical consequences:

- The doctrine must **exist outside** the product repository. Buried in a documentation folder, it only finds those who have already arrived — it is a screen without a door, in the vocabulary of invariant 6.
- It needs to be **applicable to another system**, which requires a principle/application separation (see the README of this manual). A doctrine that only works by citing the product's own tables was never a doctrine.
- The product is now presented as a **reference implementation** of the method — not as a product that happens to have a method.

---

# Reference application — DeskcommCRM

**Model:** open distribution, installation on own infrastructure, monetization through sponsorship of companies that benefit from the growth of the installed base — notably infrastructure providers, whose product is sold by those who upload the application. The alignment passes the 7.7 test: the better the product for the user, the more installs, the more benefit for the sponsor.

**What's open today:**

| Item | Status |
|---|---|
| Opt-in telemetry | Does not exist — 7.3 loop is open |
| Public Adoption Panel | Does not exist — sponsor without verifiable number |
| Checking an external copy of the repository | Stop by default — fatal friction of 7.5, already identified |
| Entrance tasks for arrivals | Not systematized |
| Doctrine published outside the repository | No — this manual is the first step |

**Order of lowest cost and highest effect:** unlock external copy verification (days) → opt-in telemetry with public panel (week) → publish the doctrine as its own artifact (week). The three attack different open loops and none depend on the other.
