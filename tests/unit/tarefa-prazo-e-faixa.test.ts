import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  agrupaPorPrazo,
  calcularUrgenciaDoPrazo,
  diaLocalDoPrazo,
  estaAtrasada,
  estaEncerrada,
  faixaDePrazo,
  proximoEstadoAoAlternar,
  type Tarefa,
} from "@/lib/tarefas/tipos";

/** Quarta-feira, 2026-09-02, 10:00 local. */
const AGORA = new Date(2026, 8, 2, 10, 0, 0);

function tarefa(p: Partial<Tarefa>): Tarefa {
  return {
    id: "t",
    organization_id: "o",
    title: "t",
    description: null,
    due_date: null,
    priority: "medium",
    status: "pending",
    lead_id: null,
    contact_id: null,
    demanda_id: null,
    assigned_to: null,
    created_by: null,
    // A série (#4595): nula = tarefa avulsa, que é o caso de todo o histórico.
    recurrence: null,
    created_at: AGORA.toISOString(),
    updated_at: AGORA.toISOString(),
    ...p,
  };
}

/** ISO com o offset LOCAL da máquina — é assim que o navegador manda o prazo. */
function local(ano: number, mes: number, dia: number, hora = 9, min = 0): string {
  return new Date(ano, mes - 1, dia, hora, min, 0).toISOString();
}

describe("prazo da tarefa", () => {
  it("sem prazo nunca está atrasada — a coluna é nullable de propósito", () => {
    expect(estaAtrasada(tarefa({ due_date: null }), AGORA)).toBe(false);
    expect(faixaDePrazo(tarefa({ due_date: null }), AGORA)).toBe("sem_prazo");
  });

  it("prazo vencido e ainda aberta está atrasada", () => {
    expect(estaAtrasada(tarefa({ due_date: local(2026, 9, 1) }), AGORA)).toBe(true);
  });

  it("encerrada não atrasa, mesmo com o prazo vencido", () => {
    // Senão a lista de atrasadas encheria de coisa que já foi feita, e ela
    // deixaria de ser lida — que é como um alerta morre.
    for (const status of ["done", "cancelled"] as const) {
      expect(estaAtrasada(tarefa({ due_date: local(2026, 9, 1), status }), AGORA)).toBe(false);
      expect(faixaDePrazo(tarefa({ due_date: local(2026, 9, 1), status }), AGORA)).toBe("encerrada");
    }
  });

  it("hoje mais cedo AINDA é hoje, não 'atrasada' — a faixa é do DIA", () => {
    // Às 10h, uma tarefa das 8h está tecnicamente vencida...
    expect(estaAtrasada(tarefa({ due_date: local(2026, 9, 2, 8) }), AGORA)).toBe(true);
    // ...mas a lista a mostra em "Hoje": mandar para "Atrasadas" o que ainda dá
    // para fazer hoje transforma o grupo urgente em ruído toda manhã.
    expect(faixaDePrazo(tarefa({ due_date: local(2026, 9, 2, 8) }), AGORA)).toBe("hoje");
  });

  it("as faixas cobrem a semana e o depois", () => {
    expect(faixaDePrazo(tarefa({ due_date: local(2026, 9, 4) }), AGORA)).toBe("esta_semana");
    expect(faixaDePrazo(tarefa({ due_date: local(2026, 9, 8) }), AGORA)).toBe("esta_semana");
    expect(faixaDePrazo(tarefa({ due_date: local(2026, 9, 30) }), AGORA)).toBe("mais_tarde");
  });

  it("o agrupamento sai na ordem da tela e não devolve grupo vazio", () => {
    const grupos = agrupaPorPrazo(
      [
        tarefa({ id: "a", due_date: local(2026, 9, 30) }),
        tarefa({ id: "b", due_date: local(2026, 9, 1) }),
        tarefa({ id: "c", due_date: local(2026, 9, 2, 15) }),
      ],
      AGORA,
    );
    expect(grupos.map((g) => g.faixa)).toEqual(["atrasada", "hoje", "mais_tarde"]);
    expect(grupos.flatMap((g) => g.tarefas.map((t) => t.id))).toEqual(["b", "c", "a"]);
  });
});

describe("o dia do calendário é o dia de QUEM OLHA", () => {
  const fusoOriginal = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/Sao_Paulo";
  });
  afterAll(() => {
    if (fusoOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = fusoOriginal;
  });

  it("prazo à noite não pula para o dia seguinte", () => {
    const iso = local(2026, 12, 31, 21);
    expect(diaLocalDoPrazo(iso)).toBe("2026-12-31");
    expect(diaLocalDoPrazo(iso)).not.toBe(iso.slice(0, 10));
  });

  it("prazo de manhã também casa com o próprio dia", () => {
    expect(diaLocalDoPrazo(local(2026, 3, 5, 9))).toBe("2026-03-05");
  });
});

describe("alternar a caixa da lista (#2549)", () => {
  it("cancelada reabre para pendente — NUNCA para concluída", () => {
    // Previsto na `main` antiga: `cancelled` não era `done`, a condição caía no
    // ramo falso e o PATCH saía com {"status":"done"}. Medido aqui: `pending`.
    expect(proximoEstadoAoAlternar("cancelled")).toBe("pending");
    expect(proximoEstadoAoAlternar("cancelled")).not.toBe("done");
  });

  it("concluída reabre para pendente — o caso que já funcionava", () => {
    expect(proximoEstadoAoAlternar("done")).toBe("pending");
  });

  it("o que ainda pede ação vira concluída", () => {
    expect(proximoEstadoAoAlternar("pending")).toBe("done");
    expect(proximoEstadoAoAlternar("in_progress")).toBe("done");
  });

  it("a caixa e o cliente partilham a MESMA regra do que é encerrada", () => {
    // Se a função voltar a divergir de `estaEncerrada`, a tela mostra
    // "Reabrir a tarefa" e o cliente grava outra coisa — que era o defeito.
    for (const status of ["pending", "in_progress", "done", "cancelled"] as const) {
      const proximo = proximoEstadoAoAlternar(status);
      const reabriu = proximo === "pending";
      expect(reabriu).toBe(estaEncerrada({ status }));
    }
  });
});

describe("farol preventivo de prazos (calcularUrgenciaDoPrazo)", () => {
  it("sem prazo ou encerrada retorna 'normal'", () => {
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: null }), AGORA)).toBe("normal");
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: local(2026, 9, 1, 10), status: "done" }), AGORA)).toBe("normal");
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: local(2026, 9, 1, 10), status: "cancelled" }), AGORA)).toBe("normal");
  });

  it("prazo vencido retorna 'atrasada'", () => {
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: local(2026, 9, 1, 10) }), AGORA)).toBe("atrasada");
  });

  it("prazo em até 24h úteis retorna 'vence_hoje'", () => {
    // AGORA = 2026-09-02 10:00 (quarta). Mesma quarta às 18:00 (8h úteis)
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: local(2026, 9, 2, 18) }), AGORA)).toBe("vence_hoje");
  });

  it("prazo entre 24h e 48h úteis retorna 'atencao_48h'", () => {
    // Quinta-feira às 18:00 (32h úteis)
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: local(2026, 9, 3, 18) }), AGORA)).toBe("atencao_48h");
  });

  it("prazo além de 48h úteis retorna 'normal'", () => {
    // Segunda-feira da próxima semana
    expect(calcularUrgenciaDoPrazo(tarefa({ due_date: local(2026, 9, 7, 10) }), AGORA)).toBe("normal");
  });

  it("proteção de fim de semana: sexta-feira à tarde alertando para segunda de manhã", () => {
    // Sexta-feira 16h (2026-09-04 16:00)
    const sexta16h = new Date(2026, 8, 4, 16, 0, 0);
    // Segunda-feira 10h (2026-09-07 10:00)
    const segunda10h = local(2026, 9, 7, 10, 0);

    // Com padrão Seg-Sex: fim de semana é ignorado, restam 18h úteis -> 'vence_hoje'
    expect(
      calcularUrgenciaDoPrazo(tarefa({ due_date: segunda10h }), sexta16h, { diasUteis: [1, 2, 3, 4, 5] }),
    ).toBe("vence_hoje");

    // Se a empresa trabalha sábado: restam 42h úteis -> 'atencao_48h'
    expect(
      calcularUrgenciaDoPrazo(tarefa({ due_date: segunda10h }), sexta16h, { diasUteis: [1, 2, 3, 4, 5, 6] }),
    ).toBe("atencao_48h");
  });
});
