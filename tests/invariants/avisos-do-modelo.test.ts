import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const KIND = "channel_template_review_direct";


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

describe("the model status notice fits into the bank's vocabulary", () => {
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
      "assinatura_desconectada",
      "aviso_de_caso_nao_entregue",
      "canal_mudo_sem_numero",
      "canal_pausado",
      "channel_number_alert",
      "channel_template_review",
      "cliente_sem_resposta_na_queda",
      "cobranca",
      "email_de_login_trocado",
      "other",
      "recuperacao_da_queda",
      "task_due",
      "task_overdue",
    ];
    const now = valuesOfCheck();
    expect(ancient.filter((v) => !now.includes(v))).toEqual([]);
  });
});
