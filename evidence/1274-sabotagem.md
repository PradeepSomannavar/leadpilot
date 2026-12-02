# 1274 — PREDICTED SABOTAGE, written BEFORE the fix

Escopo: filter by MULTIPLE tags (AND/OR) in the three lists (Inbox, pipeline, Contacts),
with singular `?tag=` preserved.

Date written: **before** any line of the fix. Team Rule: A Written Prediction
after green is rationalization, not proof.

## The six sabotages, and what EACH one has to disapprove of

| # | Sabotage | Test that has to turn RED | Why this test is the right one |
|---|---|---|---|
| S1 | Delete the branch `modo === "ou"` and let the E fall into the OR path (copy-paste bug) | `tests/unit/filtro-multi-etiqueta.test.ts` → case "OR with two labels" | AND and OR with TWO labels produce the SAME `or=(tags.cs.{a},tags_do_contato.cs.{a},…)` byte for byte when the branch is lost. The difference only appears in the OPERATOR (`ov` vs `cs`) and in the SINGLE TERM of the disjunction. Only a test that compares the TWO forms byte by byte takes. |
| S2 | Swap `tags.cs.{a,b},tags_do_contato.cs.{a,b}` for `tags.cs.{a},tags.cs.{b},tags_do_contato…` in E mode | same file → case "E with two labels" | The `cs` of just one value each is OR; "vip AND budget" would become "vip OR budget" and the list would grow. The test asserts the LITERAL of the array with the two labels in each box. |
| S3 | Delete line `modo` from `_handler.ts` (`aplicarMarcadores(query, q.tag, q.modo)`) | `tests/unit/filtro-multi-etiqueta.test.ts` → case "the handler applies the mode that came from the URL" | `modo` has Default (`"e"`), so TypeScript DOES NOT complain about omitting: the signature remains valid and the UI choosing "OR" would simply filter by AND, without error. Only a test that passes `modo: "ou"` to the handler and compares the `or=` issued will work. |
| S4 | Return the schema to `tag: conversationTagSchema.optional()` (without `string[]`) | same file → case "the schema accepts `?tag=vip&tag=orçamento`" | With the singular scheme, `getAll` returns array and `safeParse` REFUSES with 422: the multi-selector screen would be red in the operator's face. The test passes the array to the schema and claims that it passes. |
| S5 | Change the compatibility of singular `?tag=`: make the path of SIZE 1 pass through the plural and produce `cs.{vip}` by another path | same file → case "`?tag=vip` continues byte by byte the `or=` from before" + `tests/unit/inbox-filtro-de-tag-le-as-duas-caixas.test.ts` (already existing) | Singularity is today's CONTRACT (link saved, tab open, API call). The regression is silent: the list almost comes back, because `cs.{vip}` and `ov.{vip}` match the same conversation — the symptom is "the filter stopped filtering", and no count test notices. The test asserts BYTE-BYTE EQUALITY with the usual singular form. |
| S6 | In the pipeline, leave `applyFilters` matching `cardTemMarcadores` with the ENTIRE list instead of the mode (i.e. ignore `tagMode`) | `tests/unit/filtro-multi-etiqueta.test.ts` → case "pipeline: AND and OR give different lists" + `tests/unit/funil-filtro-de-tag-le-as-duas-caixas.test.ts` (existing) | The pipeline filters on the CLIENT, without error and without 422: the difference between AND and OR is just the SIZE of the list, and no one reads the symptom. Comparing the two lists with the SAME set of leads is what makes this red. |

## What is NOT sabotage (and why it doesn't make the list)

- **New migration.** #1274 does not ask for a column: the filter is on `conversations.tags` (0033) and
the calculated field `tags_do_contato` (0323), which already accepts "contains all" and "overlaps".
A migration here would be an unordered schema change — prohibited by the scope of this slice.
- **Box mixing** ("VIP in conversation AND quote in contact"). The issue records this
as a pending product decision, and is the reason the E is "same box". Sabotage it
it would be implementing what the issue did NOT ask for.
- **Ceiling of 20 tags.** Above 20 no tags written today would be filterable
(it's the same ceiling as `conversationTagsSchema`), so the limit doesn't take anything away from whoever filters.

## How each is performed

Each sabotage is an EXACT change of text in a production file, applied by a
script that (1) fails out loud if the old text no longer exists, (2) copies the
file before, (3) run the target suite by `dk-heavy.sh`, (4) restore the file from
copy. The script runs ONLY once, with the six sabotages in sequence, and at the end
run the suite again: the final `rc=0` is proof that no files were left
sabotaged. Without the measurement, the table above is just an intention — and an intention not
it is proof of coverage.

Command (always outside the gateway terminal):

```
export PATH=/root/.hermes/node/bin:$PATH
/root/workspace/bin/dk-heavy.sh /root/workspace/wt-dk1274 onda4-1274-sab2 \
  'python3 /root/.hermes/profiles/webtecnica/cache/scratch/sab-1274.py'
/root/workspace/bin/dk-heavy.sh --wait onda4-1274-sab2 280
```

Target suite for each sabotage: `tests/unit/filtro-multi-etiqueta.test.ts` +
`tests/unit/funil-filtro-de-tag-le-as-duas-caixas.test.ts`.

## RESULTADO MEDIDO (2026-09-28, rc lido do `/tmp/dk-onda4-1274-sab2.log`)

**BASE without sabotage: rc=0. AFTER restoring the six: rc=0.** The six sabotages:
rc=1 RED, and in all the MIRADO tests it was the one that broke.

| # | rc | The targeted test broke | Other tests that also turned red |
|---|---|---|---|
| S1 | 1 (RED) | YES — `E com DUAS etiquetas: \`cs\` com a LISTA nas DUAS caixas` | `E e OU com as MESMAS etiquetas só diferem no OPERADOR`; `conversas, modo E: um \`or=\` só, com \`cs\` e as DUAS etiquetas num literal` (6 in total) |
| S2 | 1 (RED) | YES — `E com DUAS etiquetas` | 12 tests including `conversas, modo E` and `conversas, modo OU` |
| S3 | 1 (RED) | YES — `conversas, modo OU: o MESMO literal com o operador \`ov\`` | just him (2 counts of the same case) |
| S4 | 1 (RED) | YES — `a repetição na URL vira LISTA no schema` | `\`?tag=vip\` (um só) continua sendo ACEITO`; `o marcador é normalizado item a item`; `\`mode\` fora dos dois é RECUSADO (422)`; `CONTROLE: mais etiquetas que o teto é recusado` (10 in total) |
| S5 | 1 (RED) | YES — `UMA etiqueta pelo caminho plural é IDÊNTICA ao caminho singular` | `conversas, uma etiqueta só: continua o \`or=\` singular de sempre` (4 in total) |
| S6 | 1 (RED) | YES — `OU devolve quem tem QUALQUER uma — e a lista CRESCE` | `CONTROLE: a diferença entre E e OU é o TAMANHO`; **`E do funil NÃO aceita mistura de caixas`** (6 in total) |

### Two corrections to what was predicted above (the prediction is from before the fix)

1. **S3 — the predicted case does not exist.** The table predicted the case "the handler applies the
way that came from the URL"; it was never written with that name. The case that fulfills the
same function is `conversas, modo OU: o MESMO literal com o operador \`ov\``, from
new handler block, and it was the one that broke.
2. **S5 — sabotage as written is a BLACKOUT, not an exchange.** Do the
path of length 1 passing through the plural does NOT change the byte: `listaDeValoresParaOr(["vip"])`
produces exactly `arrayDeUmValorParaOr("vip")`, because the list of one is the
literal of an item. Changing just the path would leave the test green — and a
green under sabotage is not proof. EXECUTED sabotage changes the OPERATOR in the
singular (`cs` → `ov` in the marker predicate), which is the same class of
regression (the `?tag=vip` is no longer the same as usual) but is detectable: the case
byte by byte and the handler case turned red.
**Corollary for those who come later:** delegation of size 1 for the function
singular is redundant by construction — whoever removes it is not caught by this
file, but by the operator. What holds the contract is the byte-by-byte comparison
byte with the singular function, not the path offset.

### A finding that the S6 sabotage revealed (and that the fix had already corrected)

When the `passaMarcador` of the pipeline was sabotaged to `every` about the union of the three
boxes, NOT only the AND/OR cases turned red, but also
`E do funil NÃO aceita mistura de caixas`. This is the case: the first version of this
slice (written before this measurement) did exactly that `every` — accepted
"VIP in conversation AND budget in business", which the server refuses. The test that
covered the mix of boxes is what turned a silent defect (two screens
with different responses for the same filter) in red.
