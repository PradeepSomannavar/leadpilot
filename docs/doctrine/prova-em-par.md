# Pair Proof Doctrine — the case of acceptance that goes through the agent

> Amendment to item 12 of the Definition of Done (`CLAUDE.md`), the "proven by the screen as a layman
> would." **Does not replace this item: it is its amendment**, for the case in which the user path
> passes as an AI agent. Complements [`sistema-vivo.md`](./sistema-vivo.md) — it is also not
> aspiration, is acceptance criteria. Source: validation of v1.12.0 in production, 2026-09-02 (#489).

## The rule

**Every acceptance case that goes through the agent comes in conjunction with the direct measurement of the tool, with
the SAME raw text.** It's not "beyond": it's "alongside". **The pair is the unit** — one side alone does not say
what was measured.

| side of the pair | what it measures | who measures |
|---|---|---|
| by agent (screen) | the entire service, end to end | the person, in the browser, in a cool environment |
| by tool (direct) | the bottom layer, with the text the person wrote | the pure function, called outside the agent |

The result only counts as proof when **both parties agree**. When they disagree, what is being
measured is the **model**, and the defect remains where it was.

## Why it exists: the case that produced the rule

The new catalog had a known and registered defect (#476): number that the customer says is not
product attribute eliminated the entire catalog. `"quero 2 iphone 15"` returned zero, because the
`2` filtrava a busca.

This case was put on the acceptance list **expecting to be rejected** — it was what separated what the
v1.12.0 delivered what was still in PR. He **passed**: the agent responded asking if it was
the 128 or the 256, correct service from beginning to end.

And the obvious conclusion would be wrong. The tool, measured directly with the same text, returned
**zero**. What happened in the middle was the model **reformulating the query on its own**, removing the `2`
before calling the search:

```
"quero 2 iphone 15"
   pelo agente     -> "é o 128 ou o 256?"        VERDE  (e o verde era real)
   pela ferramenta -> []                          VERMELHO
```

The green wasn't fake. It measured something else: **the model's ability to compensate for
tool**. And compensation is no guarantee — the same sentence with another phrasing, another model or
another temperature may not be compensated, and then the defect appears on a customer.

O agravante: a `description` da tool (`lib/mcp/tools/comercio.ts`) **manda** o modelo passar o
raw text ("Say what the person wrote, the way they wrote it"). The instruction exists, it is
explicit, and the model reformulated anyway. So you can't count on compensation **or**
with the instruction. What remains is for the tool to be robust to raw text — which is the fix, not the
contorno.

## How do you know if you've fallen into it?

**The green of the agent and the red of the tool disagree.** With just one of the two, there is no way to know
which one did you measure. This is why the pair must be collected together: **disagreement is the instrument**,
and it only exists if both sides are measured.

Both sides of the example pair were measured on 2026-09-02, in v1.12.0 validation: the case
`"quero 2 iphone 15"` in the acceptance battery (expecting to fail, and passing) and the same sentence in the
busca, chamada direto, devolvendo zero.

## The honest limit, so the rule doesn't become absolute

The on-screen test continues to be **the only one** that captures what a certain tool does not guarantee: a prompt that
does not call the tool, an agent that escalates instead of answering, a response that comes out without the price. On the same night
the screen found two defects that no pure function measurement would find—a poorly understood knowledge base.
sliced and a threshold of feeling climbing too soon.

**The pair does not replace the screen.** It prevents the green on the screen from being read as proof of the
baixo.

## The minute the next person will live

This is here at the request of those who came across it, and it's the most useful part.

Whoever assembled the battery had written, in all letters, that this case was **waiting
disapprove**. When it passed, there was a minute of "so the defect didn't exist". The only reason
not being read like this is that the tool **had already been measured before**, directly, and the zero was
anotado.

Without that prior measurement, a real defect would have been considered resolved by a green measuring
something else — and no one would have any reason to suspect, because the service was impeccable.
