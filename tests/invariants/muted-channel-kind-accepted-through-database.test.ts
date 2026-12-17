import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const KIND = "canal_mudo_sem_numero";


function valuesOfCheck(): string[] {
  const raw = sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
      where k.contype = 'c'
        and c.relname = 'agent_inbox_items'
        and k.conname = 'agent_inbox_items_kind_check'`,
  );
  return [...raw.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
}

describe("the mute channel warning fits into the bank's vocabulary", () => {
  it("CHECK exists and did not come empty (liveness control)", () => {


    expect(valuesOfCheck().length).toBeGreaterThan(20);
  });

  it(`aceita '${KIND}'`, () => {
    expect(valuesOfCheck()).toContain(KIND);
  });

  it("refuses an invented kind — the fence remains closed", () => {


    expect(valuesOfCheck()).not.toContain("kind_que_nao_existe");
  });

  it("the list has not shrunk: the values that already existed are still there", () => {
    const ancient = [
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
    const now = valuesOfCheck();
    expect(ancient.filter((v) => !now.includes(v))).toEqual([]);
  });
});
