# W1-C02 retained-name ledger

Scope: `tickets/scope/W1-C02.txt`. The remaining original-scanner hits are not permission
to leave arbitrary Portuguese locals. This ledger records the actual contracts after
the final binding pass. These exceptions must be reconciled during G1 before claiming
the whole repository is English; W1 permits documented protected names.

| Files / bindings | Evidence / reason |
|---|---|
| `conversations/counts/route.ts`: `soNaoLidas`, `auxiliares` | `tests/unit/badge-espelha-o-filtro.test.ts:141–148` checks both names inside the shared count factory. |
| Same route: `automaticoDaOrg`, `semOFiltroDaTela`, `contagensPorFila`, `idDaFila`, the `coluna` binding in the sector-filter removal | `tests/unit/fila-visivel-no-inbox.test.tsx:96–101` checks exact queue-count construction, shared queue predicate and removal of the screen's sector filter. Three distinct unguarded `coluna` bindings are translated. |
| Cron routes declaring `PASSOS_DEPOIS_DO_PORTAO` | `tests/unit/cron-passa-pelo-portao.test.ts:118–164` looks up that exact declaration and derives actual top-level post-gate statement labels; lines 168–194 compare every label and order. |
| `agenda-google-sync`: `conexoesElegiveis`, `janela`, loop binding `quantidade` | Actual top-level post-gate variable/for-of labels, compared by the guard above. |
| `agenda-reminder` handler: `agora`, `erroLimpeza`, `linhas`, `enviados`, `enviadosPorModelo`, `motivos`, `pular`, `organizacoes`, `organizacaoDe`, `linha`, `pulados` | Actual declarations/if/for-of labels in its `PASSOS_DEPOIS_DO_PORTAO` array. Distinct helper-local names have been translated; name overlap alone is not an exception. |
| `channel-health`: `sessoes`, `verificadas`, `desfechos`, `ignoradas` | Actual post-gate declaration labels. |
| `historico-import` handler: outer `agora`, `recuperacoes`, `passo`, `operantes`, `prazo`, `linhas`, `rodadas`, `puladas`, `falhas` | Actual post-gate labels. Helper time parameter and nested lock timestamp are separate bindings and are translated. |
| `handoff-devolucao`, `rodizio-devolucao`, `task-reminder`: handler `resultado` | Actual post-gate declaration and effect-condition labels. Helper counters are translated with original response property keys preserved. |
| `webhook-replay`: `efeito`, `agora`, `porQr`, `aceitas` | Actual post-gate declaration/condition labels. |
| `data-retention`: `drenar` parameters `nome`, `dias` | `tests/unit/poda-de-nonces-aceita-os-nomes-das-irmas.test.ts:78` checks the exact RPC call and retention argument. |
| Same route: `drenar`, `executarDreno`, outer `falhas`, `telemetriaDeIa` | `tests/unit/retencao-do-traco-do-turno.test.ts:170` checks the exact trace-purge call. Adapter/helper parameters are separate bindings and already translated. |
| Same route: `apagarRascunhos`, `enfileirarMidia` | Object/interface method keys are protected contracts, not local symbol names. |
| `lgpd/requests/[id]/atestado`: `atestado`, `EXPIRA_EM_SEGUNDOS` | `tests/unit/atestado-no-worker.test.ts:374–375` verifies the signed-URL source and its 900-second lifetime. |
| `limitParam`, `stateParam` | Already English; vocabulary false positives. |
| `NINE_AM_IN_SAO_PAULO` | English constant with a proper place name; vocabulary false positive. |

No fixture value, property/interface key, external protocol, path or exported name is
renamed to reduce a scanner count. The final comment-audit candidates are only protected
route/payload references, an intentional test filename, and a library path.

Final original local scan: 68 candidates, all covered above. The stronger split-word
binding audit additionally identifies `auxiliares`, `rodadas` and `puladas`, also covered
above; exported constants are excluded rather than silently renamed.
The high-recall title pass leaves seven candidates: three `$campo` placeholders, three
route-path references and the proper place name São Paulo. None is untranslated prose.
The normal all-token comment pass leaves four protected-reference candidates.
