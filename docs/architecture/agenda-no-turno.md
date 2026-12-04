# Agenda in context and agent closing

The reservation persisted at `calendar_appointments` is the source of date, time and status.
The contact summary preserves the conversation; does not replace consultation of the agenda.

```mermaid
flowchart LR
    Banco[calendar_appointments] --> Abertura[Compromissos do contato no fuso da reserva]
    Abertura --> Resposta[Modelo e ferramentas de agenda]
    Resposta --> Acoes[Ações nativas concluídas ou recusadas]
    Acoes --> Releitura[Agenda atual depois das ações]
    Banco --> Releitura
    Releitura --> Fechamento[Modelo de fechamento]
    Fechamento --> Resumo[lead_checkpoints]
    Resumo --> Proximo[Próximo turno]
    Banco --> Proximo
    Banco --> Revisor[Revisor semântico antes do envio]
    Revisor --> Envio[Confirmação fiel ou veto visível na execução]
```

## Contracts

- A reservation made in a previous shift does not leave a receipt for the next shift. When the
semantic review has commercial evidence and the shift did not try to change the agenda,
the shift reads `calendar_appointments` the `confirmed` and future reservations of the
contact (`lerReservasConfirmadasDoContato`), with organization and contact filter
in SQL, and delivers them to `evidencias_agendamento`, the same field as receipts. See
  [`docs/specs/promessas-com-evidencias-consultadas.md`](../specs/promessas-com-evidencias-consultadas.md).
`pending` doesn't prove it. No reservation authorizes price, gratuity or promise
of result. The fixed follow-up text does not receive this reading.

- `compromissos-do-contato.ts` maintains the section by organization, contact,
uncancelled commitments and future termination. Displays local time with zone
of the reserve and the same instant in ISO with offset, in addition to the location that the reviewer
  confere. O teto continua em cinco;
the truncation warning and Google Meet status remain.
- `crm_list_appointments` and agenda writing results include labels
locations. Absolute fields used to perform actions are preserved.
A business refusal remains a refusal, even when the transport
of the tool ends successfully.
- `agendaNoFechamento` rereads after the tools if the opening had reservations
or whether the shift used a scheduling tool. Does not add call to
model. This reading is not done for preview proposals that have not yet been executed.
- Closing uses `result.responseMessages`, the complete tape of all
steps. `result.response.messages` only contains the last step in the current SDK
and you can omit the marking made before sending. The parts of
tool of this ribbon reach the closure as TEXT (`toolPartsAsText`, in
`prune-tool-results.ts`): the closing call goes without `tools`, and the API
Anthropic refuses tool_use/tool_result without tools defined. Each result has
  teto em `PRUNE_TOOL_RESULTS_MIN_RESULT_TOKENS`.
- The closure receives the new reading and guidance to replace facts
overcome, preserving requests and preferences. An empty list means
absence of active and future commitments in this section, no free agenda.
- Reread failure is recorded as ignorance. Does not become an empty list
nor does it cause repetition of a message already sent. The model still writes
the summary: this change improves your sources, it does not validate every generated sentence.

## Scope and limits

In the original closure described in this section, writers, permissions, isolation, human confirmation, distribution of
service and external integrations do not change. There is no new configuration or
change of database. Activity and events continue to come from writers
natives; summary does not execute or undo a reservation.

Reproducible Tests:

- `tests/unit/agenda-horarios-locais-no-turno.test.ts`: zones, daylight saving time,
re-reading, lack of reservation and consultation failure.
- `tests/unit/mcp-escrita-de-agenda-tem-horario-local.test.ts`: local contract
of the results and conservation of refusals, situation and moments.
- `tests/invariants/agenda-atual-no-fechamento.test.ts`: complete engine with
PostgreSQL disposable, change during shift and persisted checkpoint.
Uses a model double; does not measure the semantics of a real provider.

## Scheduled services

The opt-in expansion is described in `docs/testing/agendas-de-servicos.md`. It adds programming/occurrence/capacity and destiny Google to the writer while maintaining closure as the reader. The common factual context reads the current states after the tool, including participant, saved rule, service review, and verifiable publication. Consultation does not prove reservation; Reservation does not prove communication, publication or presence. The class list of other contacts is not included in the context of this service.
