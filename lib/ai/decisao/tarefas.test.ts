import { describe, expect, it } from "vitest";

import { idDaTarefaSchema, lerConfigDoJev, type ConfigDoJev } from "@/lib/ai/decisao/config";
import {
  algumFluxoQueClassifica,
  algumRoteadorQuePergunta,
  estadoAoLigar,
  estadoEfetivoDaTarefa,
  estadoGravadoDaTarefa,
  TAREFA_DA_MANIPULACAO,
  TAREFA_DA_URGENCIA,
  TAREFA_DO_CLIMA,
  TAREFAS_DO_JEV,
  tarefaEhNova,
  tarefaSemCamada,
  tarefaSemRoteador,
  TAREFA_DO_ROTEADOR,
  MEMBROS_NO_MAXIMO,
  PEDIDOS_DO_CLIENTE,
  rotuloDaChamadaDoJev,
  TAREFA_DO_PEDIDO_DE_HUMANO,
  TAREFA_DO_PEDIDO_PARA_PARAR,
  TAREFA_DO_FOLLOWUP,
  tarefaPodeDecidir,
  tarefaSemFluxo,
  type TarefaDoJev,
} from "@/lib/ai/decisao/tarefas";
import { CONFERENCIA_DE_ENTRADA, CONFERENCIAS_DE_SAIDA } from "@/lib/ai/guardrails/lista-de-conferencia";
import { PONTOS_DE_IA } from "@/lib/ai/pontos/registro";

const ADMIN = "22222222-2222-4222-8222-222222222222";
const CONSENT = { em: "2026-09-23T12:00:00.000Z", por: ADMIN };
const WHEN = { alterado_em: "2026-09-24T12:00:00.000Z", alterado_por: ADMIN };


const NEW_MESSAGE = { id: "futura", alcance: "mensagem" } as const;
const NEW_CONVERSATION = { id: "futura_da_conversa", alcance: "conversa" } as const;

function config(jev: unknown): ConfigDoJev {
  return lerConfigDoJev({ jev });
}

describe("TAREFAS_DO_JEV", () => {
  it("one writable key per task and one task per key", () => {
    expect(TAREFAS_DO_JEV.map((t) => t.id).sort()).toEqual([...idDaTarefaSchema.options].sort());
  });

  it("every point marked as a quick decision has a Jev task", () => {
    const pointsWithTasks = new Set(TAREFAS_DO_JEV.flatMap((t) => (t.ponto ? [t.ponto] : [])));
    const marked = PONTOS_DE_IA.filter((p) => p.decisaoRapida !== undefined);
    expect(marked.length, "a varredura enxerga os pontos marcados").toBeGreaterThan(0);
    expect(marked.filter((p) => !pointsWithTasks.has(p.id)).map((p) => p.id)).toEqual([]);
  });

  it("a point task matches the registry description and declared primitive", () => {
    const divergent = TAREFAS_DO_JEV.flatMap((t) => {
      if (!t.ponto) return [];
      const p = PONTOS_DE_IA.find((x) => x.id === t.ponto);
      const equal =
        p?.decisaoRapida !== undefined &&
        p.decisaoRapida.primitiva === t.primitiva &&
        p.decisaoRapida.oQueOJevFaz === t.oQueFaz;
      return equal ? [] : [t.id];
    });
    expect(divergent).toEqual([]);
  });

  it("the task layer matches the SAME point check in Security", () => {
    const reviews = [CONFERENCIA_DE_ENTRADA, ...CONFERENCIAS_DE_SAIDA];
    const withLayer = TAREFAS_DO_JEV.filter((t) => t.camada !== undefined);
    expect(withLayer.map((t) => t.id)).toEqual([TAREFA_DA_MANIPULACAO.id]);
    expect(
      withLayer.filter((t) => reviews.find((c) => c.nome === t.ponto)?.camada !== t.camada).map((t) => t.id),
    ).toEqual([]);
  });

  it("cascade tasks: no point, yes/no, individual messages, and deciding only notifies", () => {
    const cascade = TAREFAS_DO_JEV.filter((t) => t.familia === "cascata");
    expect(cascade.map((t) => t.id)).toEqual([
      TAREFA_DO_PEDIDO_DE_HUMANO.id,
      TAREFA_DO_PEDIDO_PARA_PARAR.id,
      TAREFA_DA_URGENCIA.id,
    ]);
    for (const t of cascade) {
      expect(t.ponto, t.id).toBeUndefined();
      expect(t.aoDecidirNoPonto, t.id).toBeUndefined();
      expect(t.primitiva, t.id).toBe("noul");
      expect(t.alcance, t.id).toBe("mensagem");
      for (const phrase of [t.aoDecidir, t.aoConfirmarDecidir]) {
        expect(phrase, t.id).toContain("abre um aviso na Central");
        expect(phrase, t.id).toMatch(/nunca (passa a conversa|bloqueia)/);
      }
    }

    const on = config({ ligado: true, modo: "decide", aceite: CONSENT });
    expect(cascade.map((t) => [estadoEfetivoDaTarefa(on, t), tarefaEhNova(on, t)])).toEqual([
      ["observando", true],
      ["observando", true],
      ["observando", true],
    ]);
  });

  it("Jev calls have human-readable names: point calls by task, request calls by request", () => {
    expect(rotuloDaChamadaDoJev("sentiment_classify")).toBe(TAREFA_DO_CLIMA.rotulo);
    expect(rotuloDaChamadaDoJev(PEDIDOS_DO_CLIENTE.purpose)).toBe(PEDIDOS_DO_CLIENTE.rotulo);
    expect(rotuloDaChamadaDoJev("stage_classifier")).toBeNull();
  });

  it("tarefaSemCamada: only the organization-disabled layer stops its task", () => {
    const enabledItems = { jailbreak: true, promessa_semantica: false, afirmacao_clinica: false };
    const withoutManipulation = { jailbreak: false, promessa_semantica: true, afirmacao_clinica: false };
    expect(tarefaSemCamada(TAREFA_DA_MANIPULACAO, enabledItems)).toBe(false);
    expect(tarefaSemCamada(TAREFA_DA_MANIPULACAO, withoutManipulation)).toBe(true);

    expect(tarefaSemCamada(TAREFA_DO_CLIMA, withoutManipulation)).toBe(false);
  });
});

describe("estadoEfetivoDaTarefa", () => {
  it("master switch off disables every task regardless of stored state", () => {
    const c = config({ ligado: false, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "decidindo" } } });
    expect(estadoEfetivoDaTarefa(c, TAREFA_DO_CLIMA)).toBe("desligada");
    expect(estadoEfetivoDaTarefa(c, NEW_MESSAGE)).toBe("desligada");
  });

  it("enabled without consent means disabled (already rejected on read)", () => {
    expect(estadoEfetivoDaTarefa(config({ ligado: true }), TAREFA_DO_CLIMA)).toBe("desligada");
  });

  it("sentiment without stored state uses wave 1 `modo` without rewriting", () => {
    expect(estadoEfetivoDaTarefa(config({ ligado: true, modo: "observacao", aceite: CONSENT }), TAREFA_DO_CLIMA)).toBe(
      "observando",
    );
    expect(estadoEfetivoDaTarefa(config({ ligado: true, modo: "decide", aceite: CONSENT }), TAREFA_DO_CLIMA)).toBe(
      "decidindo",
    );
  });

  it("stored task state overrides `modo`", () => {
    const c = config({ ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "desligada", ...WHEN } } });
    expect(estadoEfetivoDaTarefa(c, TAREFA_DO_CLIMA)).toBe("desligada");
  });

  it.each(TAREFAS_DO_JEV.map((t) => [t.id, t] as const))(
    "%s with unreadable value disables without a New badge; other configuration remains",
    (id, task) => {
      const c = config({ ligado: true, modo: "decide", aceite: CONSENT, tarefas: { [id]: { estado: "turbo" } } });
      expect(c.ligado).toBe(true);
      expect(estadoEfetivoDaTarefa(c, task)).toBe("desligada");
      expect(tarefaEhNova(c, task)).toBe(false);
    },
  );

  it("a new message-scoped task starts observing automatically (DEC-012 #3), with a New badge", () => {
    const c = config({ ligado: true, modo: "decide", aceite: CONSENT });
    expect(estadoEfetivoDaTarefa(c, NEW_MESSAGE)).toBe("observando");
    expect(tarefaEhNova(c, NEW_MESSAGE)).toBe(true);
  });

  it("a new task never inherits `modo`: deciding sentiment does not make it decide", () => {
    const c = config({ ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "decidindo" } } });
    expect(estadoEfetivoDaTarefa(c, NEW_MESSAGE)).toBe("observando");
  });

  it("a conversation-scoped task with individual-message consent stays off even if stored as deciding", () => {
    const withoutScope = config({ ligado: true, aceite: CONSENT });
    const withScope = config({ ligado: true, aceite: { ...CONSENT, alcance: "mensagem" } });
    for (const c of [withoutScope, withScope]) {
      expect(estadoEfetivoDaTarefa(c, NEW_CONVERSATION)).toBe("desligada");
      expect(tarefaEhNova(c, NEW_CONVERSATION)).toBe(false);
    }
    const storedDeciding: ConfigDoJev = { ...withScope, tarefas: { clima: { estado: "decidindo" } } };
    const inConversation = { ...NEW_CONVERSATION, id: "clima" };
    expect(estadoEfetivoDaTarefa(storedDeciding, inConversation), "falha fechada pelo alcance").toBe("desligada");
  });

  it("conversation consent honors stored conversation-task state but never starts it automatically", () => {
    const c = config({ ligado: true, aceite: { ...CONSENT, alcance: "conversa", versao: 2 } });
    expect(estadoEfetivoDaTarefa(c, NEW_CONVERSATION)).toBe("desligada");
    const stored: ConfigDoJev = { ...c, tarefas: { clima: { estado: "observando" } } };
    expect(estadoEfetivoDaTarefa(stored, { ...NEW_CONVERSATION, id: "clima" })).toBe("observando");
  });

  it("consent with unknown scope is no consent: everything off", () => {
    const c = config({ ligado: true, aceite: { ...CONSENT, alcance: "tudo" } });
    expect(c.ligado).toBe(false);
    expect(estadoEfetivoDaTarefa(c, TAREFA_DO_CLIMA)).toBe("desligada");
  });
});

describe("estadoAoLigar — what ready to enable promises", () => {
  it("with Jev off, uses stored state: disabled sentiment stays disabled rather than following `modo`", () => {
    expect(estadoAoLigar(config({ ligado: false, modo: "decide", aceite: CONSENT }), TAREFA_DO_CLIMA)).toBe("decidindo");
    const sentimentDisabled = config({ ligado: false, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "desligada" } } });
    expect(estadoAoLigar(sentimentDisabled, TAREFA_DO_CLIMA)).toBe("desligada");
  });

  it("without consent yet, uses the screen-requested consent: individual messages", () => {
    expect(estadoAoLigar(config({}), TAREFA_DO_CLIMA)).toBe("observando");
    expect(estadoAoLigar(config({}), NEW_MESSAGE)).toBe("observando");
    expect(estadoAoLigar(config({}), NEW_CONVERSATION), "falha fechada pelo alcance").toBe("desligada");
  });

  it("when enabled, uses effective state", () => {
    const c = config({ ligado: true, aceite: CONSENT, tarefas: { clima: { estado: "decidindo", ...WHEN } } });
    expect(estadoAoLigar(c, TAREFA_DO_CLIMA)).toBe(estadoEfetivoDaTarefa(c, TAREFA_DO_CLIMA));
  });
});

describe("tarefaEhNova / estadoGravadoDaTarefa", () => {
  it("sentiment is never new: `modo` already represents its choice", () => {
    expect(tarefaEhNova(config({ ligado: true, aceite: CONSENT }), TAREFA_DO_CLIMA)).toBe(false);
    expect(estadoGravadoDaTarefa(config({ ligado: true, aceite: CONSENT }), "clima")).toBe("observando");
  });

  it("disabled is not new: the badge appears only on running tasks", () => {
    expect(tarefaEhNova(config({ ligado: false, aceite: CONSENT }), NEW_MESSAGE)).toBe(false);
  });

  it("a task without stored settings has no chosen state", () => {
    expect(estadoGravadoDaTarefa(config({ ligado: true, aceite: CONSENT }), "futura")).toBeUndefined();
  });
});

describe("the router Jev may ask", () => {
  const withValue = (n: number) => ({ intencoes: [{ count: n }] });
  it("from 1 to MEMBROS_NO_MAXIMO intents", () => {
    expect(algumRoteadorQuePergunta([withValue(0)])).toBe(false);
    expect(algumRoteadorQuePergunta([withValue(1)])).toBe(true);
    expect(algumRoteadorQuePergunta([withValue(MEMBROS_NO_MAXIMO)])).toBe(true);
    expect(algumRoteadorQuePergunta([withValue(MEMBROS_NO_MAXIMO + 1)])).toBe(false);
  });
  it("one suffices; none or an unreadable count means no", () => {
    expect(algumRoteadorQuePergunta([withValue(0), withValue(3)])).toBe(true);
    expect(algumRoteadorQuePergunta([])).toBe(false);
    expect(algumRoteadorQuePergunta([{ intencoes: null }, { intencoes: [{ count: "2" }] }])).toBe(false);
  });
  it("only the router task depends on it", () => {
    expect(tarefaSemRoteador(TAREFA_DO_ROTEADOR, false)).toBe(true);
    expect(tarefaSemRoteador(TAREFA_DO_CLIMA, false)).toBe(false);
  });
});

describe("the follow-up task", () => {
  const on = (tasks?: unknown) => config({ ligado: true, aceite: CONSENT, ...(tasks ? { tarefas: tasks } : {}) });

  it("uses the existing classifier point, chooses among outcomes, individual messages, observation only", () => {
    expect(TAREFA_DO_FOLLOWUP).toMatchObject({
      id: "followup",
      ponto: "followup_classify",
      primitiva: "choice",
      alcance: "mensagem",
      familia: "substitui",
    });
    const asTask: TarefaDoJev = TAREFA_DO_FOLLOWUP;
    expect(asTask.aoDecidir).toBeUndefined();
    expect(asTask.aoConfirmarDecidir).toBeUndefined();
    expect(asTask.aoDecidirNoPonto).toBeUndefined();
    expect(rotuloDaChamadaDoJev("followup_classify")).toBe(TAREFA_DO_FOLLOWUP.rotulo);
  });

  it("tarefaPodeDecidir: only follow-up and fact checking cannot decide", () => {
    expect(TAREFAS_DO_JEV.filter((t) => !tarefaPodeDecidir(t)).map((t) => t.id)).toEqual([
      TAREFA_DO_FOLLOWUP.id,
      "afirmacao_de_fato",
    ]);
  });

  it("starts observing for existing enabled Jev users (R7), with the New badge", () => {
    expect(estadoEfetivoDaTarefa(on(), TAREFA_DO_FOLLOWUP)).toBe("observando");
    expect(tarefaEhNova(on(), TAREFA_DO_FOLLOWUP)).toBe(true);
  });

  it("a stored deciding value from a rolled-back version counts as observing; other tasks still decide (control)", () => {
    const c = on({ followup: { estado: "decidindo" }, roteador: { estado: "decidindo" } });
    expect(estadoEfetivoDaTarefa(c, TAREFA_DO_FOLLOWUP)).toBe("observando");
    expect(estadoAoLigar({ ...c, ligado: false }, TAREFA_DO_FOLLOWUP)).toBe("observando");
    expect(estadoEfetivoDaTarefa(c, TAREFA_DO_ROTEADOR)).toBe("decidindo");

    expect(estadoEfetivoDaTarefa(on({ followup: { estado: "desligada" } }), TAREFA_DO_FOLLOWUP)).toBe("desligada");
  });

  describe("algumFluxoQueClassifica — a follow-up with an AI classification step Jev can answer", () => {
    const TWO = ["quer", "não quer"];
    const no = (type: unknown, classes: unknown = TWO) => (type === "ai_classify" ? { type, config: { classes } } : { type });
    const withValue = (...types: unknown[]) => ({ versao: { graph: { nodes: types.map((type) => no(type)) } } });
    it("one step in a flow suffices", () => {
      expect(algumFluxoQueClassifica([withValue("trigger", "action"), withValue("trigger", "ai_classify")])).toBe(true);
    });
    it("a step with ONE outcome or rejected outcomes does not count: Jev is never asked there", () => {
      const onlyWith = (classes: unknown) => ({ versao: { graph: { nodes: [no("trigger"), no("ai_classify", classes)] } } });
      expect(algumFluxoQueClassifica([onlyWith(["respondeu"])])).toBe(false);
      expect(algumFluxoQueClassifica([onlyWith(["quer", "quer"])])).toBe(false);
      expect(algumFluxoQueClassifica([onlyWith(["quer", " "])])).toBe(false);
      expect(algumFluxoQueClassifica([onlyWith("quer,não quer")])).toBe(false);
      expect(algumFluxoQueClassifica([{ versao: { graph: { nodes: [{ type: "ai_classify" }] } } }])).toBe(false);

      expect(algumFluxoQueClassifica([onlyWith(["respondeu"]), onlyWith(TWO)])).toBe(true);
    });
    it("without the step or flow, or with unreadable version, returns no", () => {
      expect(algumFluxoQueClassifica([])).toBe(false);
      expect(algumFluxoQueClassifica([withValue("trigger", "match_reply", "end")])).toBe(false);
      expect(
        algumFluxoQueClassifica([{ versao: null }, { versao: { graph: null } }, { versao: { graph: { nodes: "x" } } }, {}]),
      ).toBe(false);
      expect(algumFluxoQueClassifica([withValue(null, 7)])).toBe(false);
    });
    it("only the follow-up task depends on it", () => {
      expect(tarefaSemFluxo(TAREFA_DO_FOLLOWUP, false)).toBe(true);
      expect(tarefaSemFluxo(TAREFA_DO_FOLLOWUP, true)).toBe(false);
      expect(TAREFAS_DO_JEV.filter((t) => tarefaSemFluxo(t, false)).map((t) => t.id)).toEqual([TAREFA_DO_FOLLOWUP.id]);
    });
  });
});
