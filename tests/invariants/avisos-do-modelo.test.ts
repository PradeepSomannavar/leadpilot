import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const KIND = "channel_template_review_direct";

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

describe("o aviso de status do modelo cabe no vocabulário do banco", () => {
  it("o CHECK existe e não veio vazio (controle de vivacidade)", () => {
    // Sem isto, um nome de constraint errado devolveria lista vazia e os casos
    // abaixo passariam sobre nada.
    expect(valoresDoCheck().length).toBeGreaterThan(20);
  });

  it(`aceita '${KIND}'`, () => {
    expect(valoresDoCheck()).toContain(KIND);
  });

  it("recusa um kind inventado — a cerca continua fechada", () => {
    expect(valoresDoCheck()).not.toContain("kind_que_nao_existe");
  });

  it("a lista não encolheu: os valores que já existiam continuam lá", () => {
    // A guarda contra o apagamento silencioso: esta lista só pode CRESCER.
    const antigos = [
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
    const agora = valoresDoCheck();
    expect(antigos.filter((v) => !agora.includes(v))).toEqual([]);
  });
});
