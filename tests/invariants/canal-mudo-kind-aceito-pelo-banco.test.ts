import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const KIND = "canal_mudo_sem_numero";

/** Os valores que o CHECK aceita hoje, lidos do catálogo do Postgres. */
function valoresDoCheck(): string[] {
  const bruto = sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
      where k.contype = 'c'
        and c.relname = 'agent_inbox_items'
        and k.conname = 'agent_inbox_items_kind_check'`,
  );
  return [...bruto.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
}

describe("o aviso do canal mudo cabe no vocabulário do banco", () => {
  it("o CHECK existe e não veio vazio (controle de vivacidade)", () => {
    // Sem isto, um nome de constraint errado devolveria lista vazia e os dois
    // casos abaixo passariam sobre nada.
    expect(valoresDoCheck().length).toBeGreaterThan(20);
  });

  it(`aceita '${KIND}'`, () => {
    expect(valoresDoCheck()).toContain(KIND);
  });

  it("recusa um kind inventado — a cerca continua fechada", () => {
    // Se o CHECK tivesse sido afrouxado (kind virando texto livre), o caso
    // acima passaria e esta tabela aceitaria qualquer coisa.
    expect(valoresDoCheck()).not.toContain("kind_que_nao_existe");
  });

  it("a lista não encolheu: os valores que já existiam continuam lá", () => {
    const antigos = [
      "appointment_outcome_required",
      "appointment_recovery_review",
      "budget_exceeded",
      "budget_warning",
      "capabilities_missing",
      "case_stale",
      "channel_number_alert",
      "channel_template_review",
      "conhecimento_nao_indexado",
      "contact_proposal_expired",
      "event_dead",
      "followup_dead",
      "followup_sem_agente",
      "handoff",
      "job_dead",
      "judge_unaligned",
      "message_send_stuck",
      "midia_nao_lida",
      "next_action_ambiguous",
      "other",
      "promise_unfulfilled",
      "promotion_review",
      "qr_rescan",
      "reactivation_expired",
      "risk_backlog_seeded",
      "routing_unassigned",
      "snooze_expired",
      "voice_call_missed",
    ];
    const agora = valoresDoCheck();
    expect(antigos.filter((v) => !agora.includes(v))).toEqual([]);
  });
});
