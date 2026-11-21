import { describe, expect, it } from "vitest";

import {
  apurarComRetorno,
  apuraDonoDaPromessa,
  nomesDasFerramentasChamadas,
} from "@/lib/agent-engine/agent/operator-turn";

/** O caso base: papel ligado, com mão, rodou, e nada aconteceu. */
const RODOU_COM_MAO = {
  ferramentasChamadas: [] as readonly string[],
  temRetornoVivo: false,
  operadorRodou: true,
  operadorTemFerramentas: true,
};

describe("apuraDonoDaPromessa — quem ficou responsável", () => {
  it("ferramenta chamada neste turno assume a promessa", () => {
    expect(
      apuraDonoDaPromessa({ ...RODOU_COM_MAO, ferramentasChamadas: ["crm_schedule_followup"] }),
    ).toEqual({ assumida: true, por: "ferramenta_do_operador" });
  });

  it("caso esperando uma pessoa assume a promessa — a pergunta já está com a equipe", () => {
    expect(apuraDonoDaPromessa({ ...RODOU_COM_MAO, temCasoAberto: true })).toEqual({
      assumida: true,
      por: "caso_aberto",
    });
  });

  it("retorno já agendado assume a promessa, mesmo sem o turno agir", () => {
    expect(apuraDonoDaPromessa({ ...RODOU_COM_MAO, temRetornoVivo: true })).toEqual({
      assumida: true,
      por: "retorno_agendado",
    });
  });

  it("ORDEM: ferramenta E retorno juntos — vence a ferramenta deste turno", () => {
    expect(
      apuraDonoDaPromessa({
        ...RODOU_COM_MAO,
        ferramentasChamadas: ["crm_move_lead_stage"],
        temRetornoVivo: true,
      }),
    ).toEqual({ assumida: true, por: "ferramenta_do_operador" });
  });

  it("retorno vivo assume mesmo com o Operador PULADO — o papel desligado não desfaz o que existe", () => {
    expect(
      apuraDonoDaPromessa({ ...RODOU_COM_MAO, temRetornoVivo: true, operadorRodou: false }),
    ).toEqual({ assumida: true, por: "retorno_agendado" });
  });

  it("rodou, tinha mão, e não agiu — ninguém assumiu", () => {
    expect(apuraDonoDaPromessa(RODOU_COM_MAO)).toEqual({
      assumida: false,
      porque: "operador_nao_agiu",
    });
  });

  it("ORDEM: rodou SEM capacidade marcada — vence `operador_sem_ferramentas`", () => {
    expect(apuraDonoDaPromessa({ ...RODOU_COM_MAO, operadorTemFerramentas: false })).toEqual({
      assumida: false,
      porque: "operador_sem_ferramentas",
    });
  });

  it("não rodou e não há retorno — ninguém assumiu, e o motivo é outro", () => {
    expect(
      apuraDonoDaPromessa({ ...RODOU_COM_MAO, operadorRodou: false, operadorTemFerramentas: false }),
    ).toEqual({ assumida: false, porque: "operador_nao_rodou" });
  });
});

describe("nomesDasFerramentasChamadas — de onde se lê a ação", () => {
  it("conta chamada do PRIMEIRO passo — o caso que `result.toolCalls` perderia", () => {
    const saida = {
      result: {
        steps: [
          { toolCalls: [{ toolName: "crm_schedule_followup" }] },
          { toolCalls: [] },
        ],
      },
    };
    expect(nomesDasFerramentasChamadas(saida)).toEqual(["crm_schedule_followup"]);
  });

  it("junta os passos, na ordem", () => {
    const saida = {
      result: {
        steps: [
          { toolCalls: [{ toolName: "crm_update_lead" }] },
          { toolCalls: [{ toolName: "crm_move_lead_stage" }] },
        ],
      },
    };
    expect(nomesDasFerramentasChamadas(saida)).toEqual(["crm_update_lead", "crm_move_lead_stage"]);
  });

  it("sem chamada de modelo (saída nula) devolve lista vazia, não estoura", () => {
    // O caminho do papel ligado sem capacidade marcada: `mcp` é null e o modelo
    // nunca é chamado. Estourar aqui derrubaria o job por causa do registro.
    expect(nomesDasFerramentasChamadas(null)).toEqual([]);
  });

  it("passo sem toolCalls não conta como ação", () => {
    expect(nomesDasFerramentasChamadas({ result: { steps: [{}, {}] } })).toEqual([]);
  });
});

describe("apurarComRetorno — o fio entre a busca e a regra", () => {
  const entrada = {
    ferramentasChamadas: [] as readonly string[],
    operadorRodou: true,
    operadorTemFerramentas: true,
    conversationId: "conv",
  };
  const semCaso = async () => false;

  it("retorno VIVO no banco vira `retorno_agendado` — o fio carrega", async () => {
    const dono = await apurarComRetorno({} as never, "org", "lead", 1, entrada, async () => ({
      id: "r-1",
    }), semCaso);
    expect(dono, "sem o fio, a Central volta a acusar quem acabou de agendar").toEqual({
      assumida: true,
      por: "retorno_agendado",
    });
  });

  it("SEM retorno no banco, o desfecho é outro — a sonda distingue", async () => {
    const dono = await apurarComRetorno({} as never, "org", "lead", 1, entrada, async () => null, semCaso);
    expect(dono).not.toEqual({ assumida: true, por: "retorno_agendado" });
  });

  it("caso aberto NA CONVERSA do turno vira `caso_aberto` — o fio carrega a conversa", async () => {
    const perguntas: string[] = [];
    const dono = await apurarComRetorno({} as never, "org", "lead", 1, entrada, async () => null, async (t, c) => {
      perguntas.push(`${t}/${c}`);
      return true;
    });
    expect(dono).toEqual({ assumida: true, por: "caso_aberto" });
    expect(perguntas).toEqual(["org/conv"]);
  });
});
