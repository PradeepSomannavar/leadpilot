# Query from CNPJ — BrasilAPI refused Node's `User-Agent` default

Proof on screen (DoD 12) of repair of `lib/brasil-api/client.ts`.

## O sintoma

On the **Companies** (`/app/companies`) screen, "Consult CNPJ" always returned
_"It was not possible to consult CNPJ."_ — and, together, the tip _"BrasilAPI refused to
query (403). It could be temporary blocking; try again later."_

Both sentences sent it to the wrong place. The first is the **reservation text**
of `app/app/companies/_client.tsx:97`, which only appears when the actual error is not
he arrives; the second stated "temporary" over something that was permanent and
deterministic.

## The measurement that isolated the cause

The `curl` here responded 200 and the application responded 403, on the same machine and in the
same minute. The difference wasn't in the network or the IP: it was in the header. THE
client defined only `Accept: application/json`, and when the code does not define
`User-Agent`, Node 22's `fetch` sends `User-Agent: node` alone. This is the value
that the edge refuses.

Even CNPJ (`00000000000191`), four variations (the first two come from Node
with `User-Agent: node` — checked later with a local server that echoes the
received header):

```
403  fetch com { Accept } apenas        ← era exatamente o que daqui saía (UA: node)
403  fetch sem header nenhum            (UA: node)
200  fetch + User-Agent: curl/8.7.1
200  fetch + User-Agent próprio
```

Control from the other side, with `curl`:

```
200  curl padrão (manda User-Agent sozinho)
429  curl -H 'User-Agent:'  (cabeçalho esvaziado à força)
```

The `curl -H 'User-Agent:'` removes the header, and the refusal came as 429, no
403. In screening, measuring again, `User-Agent: node` was rejected with 403 in a
round and 429 in another; without header or with it empty, 429; with
`self-hosted-crm/1.0`, 200 in all. The refusal came from the edge that serves the
BrasilAPI (`id: gru1::…`; the answer reads `server: cloudflare`), not from our
code is no one's business. **It broke down in every installation**, and in all three
paths that this client uses: the registry lookup, the enrichment of
`lib/crm-b2b/enrich.ts` and the batch import of `lib/crm-b2b/import-process.ts`.

Also reproduced by the route, authenticated, before repair:

```
GET /api/v1/companies/lookup?cnpj=00000000000191
HTTP 502  {"error":{"code":"upstream_error","message":"BrasilAPI respondeu 403."}}
```

## Then, on the screen

Opening **New company** and typing CNPJ:

![The "New company" dialog with CNPJ 00.000.000/0001-91 typed, before consulting](1-cnpj-preenchido.png)

By clicking on "Consult CNPJ", the entire form is filled in — company name,
trade name, telephone number, address, neighborhood, city, State and CEP — with the warning "Data
filled audiences. Review before creating.":

![The same dialogue after the consultation, with BANCO DO BRASIL SA, GENERAL MANAGEMENT, address in BRASILIA/DF and CEP 70040912 filled in](2-consulta-respondida.png)

## Why `User-Agent` is neutral

It **doesn't** reuse `APP_USER_AGENT` from `lib/nuvemshop/config.ts`. There the name of the
product has a line in the brand allowlist because it identifies an application
**registered** on the Nuvemshop platform; There is no record here — the
BrasilAPI only refuses the default Node value (and its absence). Sending the brand name would give away the
reseller to a third party, would vary by installation (leaving traffic precisely
unidentifiable) and would ask for a new line in an allowlist which, by doctrine, only
encolhe.

## A cerca

`lib/brasil-api/client.test.ts`, new — this client had no tests
co-located. It does not fix the header text, but fails the three values that the
edge refuses: absent (which the Node exchanges for `node`), empty and `node` itself.
Exchange for another value is free.

Proven with sabotage: removing client header, `1 failed | 2 passed`
(`expected null to be truthy`); restaurando, `3 passed`. Na triagem, a sabotagem
was repeated with explicit `User-Agent: node`, which the previous version of the fence
let it pass — see the screening comment in the PR.
