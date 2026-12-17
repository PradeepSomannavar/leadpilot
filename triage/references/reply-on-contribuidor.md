# Reply to contributor

> Pull on passes 1 and 10, and on 12-ter when only part of a PR entered. This reference is **how to speak**; what to measure is in
> `complemento-do-ci.md`.

The goal is not to be nice. It means that the person knows exactly where they are, what was measured, and what
missing — and that nothing she reads is a charge for something that no one told her.

---

## Welcome (pass 1) — in minutes, without a review line

**She leaves alone in fork PR**, for `.github/workflows/acolhida.yml`, in minutes and without depending
of someone being screened — which was the real bottleneck: the refusal rate here is zero, what it cost was the
time until someone looks. Pass 1 human only writes this when the robot has not written it (internal PR, or
workflow turned off); and the robot gives up on its own if there is already any `triagem-de-pr:v1:` anchor in the
PR — including yours.

Two sentences from the template below the robot **cannot** say, and that is why his text is not a copy
literal: "I just released it" (it doesn't release it — approving a fork run means executing code from outside in the
our runners, and is refused in writing in the workflow header) and a negotiated deadline if the
case (he promises "within one business day", fixed). Changing the text here without changing it there makes both versions
diverge; `tests/unit/acolhida-not-rings-in-fork.test.ts` keeps the essentials over there.

Three pieces of information, in this order. Nothing more.

```markdown
<!-- triagem-de-pr:v1:pass=1 -->
Recebido, @<login> — obrigado por isto.

Uma coisa vai parecer erro seu e não é:

- Os workflows ficam parados esperando liberação no primeiro PR de quem nunca contribuiu — política
  do GitHub, não sua. **Acabei de liberar**, o CI já está rodando.

Quando eles terminarem, o que trava o merge são só os checks marcados **Required** no seu PR — é essa
lista que vale, não qualquer outro vermelho que apareça. No terminal, `gh pr checks <número> --required`
mostra os obrigatórios que **já reportaram**, e só esses: enquanto um deles não rodou, ele não aparece
ali. Se um reprovar, a saída dele diz o que falta; se não estiver claro, me diga aqui — não feche o PR.

Vou revisar de verdade — rodando os gates e reproduzindo o comportamento, não só lendo o diff — e
volto com o resultado <prazo>. Se eu achar algo, venho com a medição junto, nunca com um "acho que".
```

**Why the welcome doesn't evaluate:** this is what makes it safe to be automatic. She can't be
wrong about merit because it doesn't talk about merit. A “looks great!” posted before measuring is the
seed of the stamp — and stamp is worse than silence, because it washes.

**Deadline:** promise what you deliver. If you don't know, say "today" or "see you tomorrow", not an hour
exata.

---

## Veredito (passe 10)

Structure, and each part has a function:

1. **What PR does**, in one sentence, when you read it. It's for him to correct you if you understand
wrong — before discussing the solution.
2. **What you measured**, with the command and output. I didn't "test it and it works": *the command, and what it does
   imprimiu*.
3. **What you did NOT measure.** Required. It is the field that separates measurement from reporting.
4. **What's missing, if missing** — each item with the measurement that proves the defect attached.
5. **The credit**, by name, for what he found or measured.

### The three hard rules

**Credit by name.** If the PR revealed a hole in the project, say this out loud: *"your PR made the
people discover that X"*. It's the strongest thing you can say to someone who contributed for free.

**Never charge a gate that is not documented as an oversight.** Today, CONTRIBUTING asks for things that
the CI does not measure, and the CI requires things that CONTRIBUTING does not mention — you can check the checklist
in good faith and be reproached for something that was never known to exist. When this happens:

> "`lint:channels` failed here, and that wasn't in the CONTRIBUTING — our fault, not yours. Now
> corrected the documentation in this PR: <link>. What it requires is <one-sentence explanation>."

**Never order without measurements attached.** If you didn't reproduce, it's not a request — it's a question, and it will
worded as a question. We already sent a contributor to fix a bug that didn't exist in `main`; he
would have written code for a non-existent defect. A public fix costs less than that, but the
It's right to measure first.

---

## When the verdict is HOLD

The tone doesn't change. What changes is that the blocker needs to be **actionable**: file, line, the defect, and
**how to reproduce**. If it can't reproduce what you wrote, the blocker isn't working.
ready to be published.

And tell him what **isn't** a blocker, so he doesn't waste time on what's already good.

```markdown
<!-- triagem-de-pr:v1:pass=10 -->
Medi, e tem um bloqueador — o resto está bom e eu digo o que está bom, para você não mexer à toa.

**Bloqueia:** `hostgator-setup-kit/install.sh:412` — o script termina com "Instalação concluída"
mesmo quando o site não responde de fora, porque a sonda roda dentro do contêiner. Reproduzi assim:
<comando> → <saída>. Num produto que a pessoa instala sozinha, isso é o pior desfecho: ela não
descobre que quebrou.

**Não bloqueia, e é bom:** <o que está certo>.

**Sugestão, se fizer sentido pra você:** <opção>. Mas o desenho é seu — se preferir outro caminho,
me diz que eu meço o seu.
```

---

## When only part of the PR entered

The partially incorporated PR is only open if what remains has a destination (decision of the owner in
09/16/2026; pass 12-ter). The comment starts the same in both cases — **what entered**, with the link, and
**what didn't make it**, with the reason for each part — and changes at the end:

- **The rest has its destiny** (pending decision, planned follow-up, waiting for his response,
extension target): say which one, and that's why the PR remains open. PR open without destination
written reads as forgotten.
- **The rest was discarded:** the PR closes — by whoever has the authority to close it in that round
(`TRIAGEM.md` border); without it, the comment says what was entered and the closure goes to the
report to the maintainer. The reason is about the part, not about
it — for example, *"serves your installation and not all"*, or *"`main` already resolves this elsewhere
way, here"*.

Credit does not depend on the outcome: what entered is in the commits with him as the author. Say that, with
the link — is what he will look for in his own profile.

```markdown
<!-- triagem-de-pr:v1:pass=12-ter -->
Parte deste PR entrou na `main`, nos commits com você como autor: <o que entrou> — <link>.

**O que não entrou, e por quê:** <a parte> — <o motivo, com a medição quando houver>.

<!-- se o resto tem destino -->
Por isso o PR continua aberto: <o destino — a decisão que falta e de quem ela é, o acompanhamento
planejado, ou o que eu preciso de você>.

<!-- se o resto foi descartado, e só quando quem escreve tem a autoridade de fechar nesta rodada -->
Por isso estou fechando o PR. Fechar aqui só registra que o resto não entra; o que entrou está
dentro, com o seu nome.
```

---

## Proibido

| do not write | why |
|---|---|
| "Great contribution!", "Good question!" as opening | filler; the person wants the result |
| "All you had to do was run the tests" | he probably ran the ones that were documented |
| order without measurement | could be ghost |
| correction or class tone | he doesn't work here |
| link to internal Discord | is a dead end for outsiders — send it to **Discussions** |
| promise a deadline that you don't meet | unfulfilled promises cost more than silence |

---

## The number that screening reports

**Time between opening the PR and the first human response.** It is the only reception metric that
mede o que a triagem controla.

That crediting measurement makes the contributor come back is **hypothesis** — no one asked him. Don't write
as if it were fact. The cheapest test to convert hypothesis into data is literally to ask,
and it's worth doing it with those who have already returned.
