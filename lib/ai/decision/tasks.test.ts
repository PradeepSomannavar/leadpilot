import { describe, expect, it } from "vitest";

import { taskIdSchema, readJevConfig, type JevConfig } from "@/lib/ai/decision/config";
import {
  hasClassifyingWorkflow,
  hasQueryableRouter,
  stateWhenEnabled,
  effectiveTaskState,
  savedTaskState,
  MANIPULATION_TASK,
  URGENCY_TASK,
  MOOD_TASK,
  JEV_TASKS,
  isNewTask,
  isTaskLayerDisabled,
  isTaskMissingRouter,
  ROUTER_TASK,
  MAX_MEMBERS,
  CUSTOMER_REQUESTS,
  jevCallLabel,
  HUMAN_REQUEST_TASK,
  STOP_REQUEST_TASK,
  FOLLOWUP_TASK,
  canTaskDecide,
  isTaskMissingWorkflow,
  type JevTask,
} from "@/lib/ai/decision/tasks";
import { INPUT_CHECK, OUTPUT_CHECKS } from "@/lib/ai/guardrails/check-list";
import { AI_POINTS } from "@/lib/ai/points/record";

const ADMIN = "22222222-2222-4222-8222-222222222222";
const CONSENT = { em: "2026-09-23T12:00:00.000Z", por: ADMIN };
const WHEN = { alterado_em: "2026-09-24T12:00:00.000Z", alterado_por: ADMIN };


const NEW_MESSAGE = { id: "futura", alcance: "mensagem" } as const;
const NEW_CONVERSATION = { id: "futura_da_conversa", alcance: "conversa" } as const;

function config(jev: unknown): JevConfig {
  return readJevConfig({ jev });
}

describe("TAREFAS_DO_JEV", () => {
  it("one writable key per task and one task per key", () => {
    expect(JEV_TASKS.map((t) => t.id).sort()).toEqual([...taskIdSchema.options].sort());
  });

  it("every point marked as a quick decision has a Jev task", () => {
    const pointsWithTasks = new Set(JEV_TASKS.flatMap((t) => (t.ponto ? [t.ponto] : [])));
    const marked = AI_POINTS.filter((p) => p.decisaoRapida !== undefined);
    expect(marked.length, "a varredura enxerga os pontos marcados").toBeGreaterThan(0);
    expect(marked.filter((p) => !pointsWithTasks.has(p.id)).map((p) => p.id)).toEqual([]);
  });

  it("a point task matches the registry description and declared primitive", () => {
    const divergent = JEV_TASKS.flatMap((t) => {
      if (!t.ponto) return [];
      const p = AI_POINTS.find((x) => x.id === t.ponto);
      const equal =
        p?.decisaoRapida !== undefined &&
        p.decisaoRapida.primitiva === t.primitiva &&
        p.decisaoRapida.oQueOJevFaz === t.oQueFaz;
      return equal ? [] : [t.id];
    });
    expect(divergent).toEqual([]);
  });

  it("the task layer matches the SAME point check in Security", () => {
    const reviews = [INPUT_CHECK, ...OUTPUT_CHECKS];
    const withLayer = JEV_TASKS.filter((t) => t.camada !== undefined);
    expect(withLayer.map((t) => t.id)).toEqual([MANIPULATION_TASK.id]);
    expect(
      withLayer.filter((t) => reviews.find((c) => c.nome === t.ponto)?.camada !== t.camada).map((t) => t.id),
    ).toEqual([]);
  });

  it("cascade tasks: no point, yes/no, individual messages, and deciding only notifies", () => {
    const cascade = JEV_TASKS.filter((t) => t.familia === "cascata");
    expect(cascade.map((t) => t.id)).toEqual([
      HUMAN_REQUEST_TASK.id,
      STOP_REQUEST_TASK.id,
      URGENCY_TASK.id,
    ]);
    for (const t of cascade) {
      expect(t.ponto, t.id).toBeUndefined();
      expect(t.aoDecidirNoPonto, t.id).toBeUndefined();
      expect(t.primitiva, t.id).toBe("noul");
      expect(t.alcance, t.id).toBe("mensagem");
      for (const phrase of [t.aoDecidir, t.aoConfirmarDecidir]) {
        expect(phrase, t.id).toMatch(/opens? an? (?:notice|alert) in the (?:Notification center|Center)/);
        expect(phrase, t.id).toMatch(/never (hands off|blocks)/);
      }
    }

    const on = config({ ligado: true, modo: "decide", aceite: CONSENT });
    expect(cascade.map((t) => [effectiveTaskState(on, t), isNewTask(on, t)])).toEqual([
      ["observando", true],
      ["observando", true],
      ["observando", true],
    ]);
  });

  it("Jev calls have human-readable names: point calls by task, request calls by request", () => {
    expect(jevCallLabel("sentiment_classify")).toBe(MOOD_TASK.rotulo);
    expect(jevCallLabel(CUSTOMER_REQUESTS.purpose)).toBe(CUSTOMER_REQUESTS.rotulo);
    expect(jevCallLabel("stage_classifier")).toBeNull();
  });

  it("tarefaSemCamada: only the organization-disabled layer stops its task", () => {
    const enabledItems = { jailbreak: true, promessa_semantica: false, afirmacao_clinica: false };
    const withoutManipulation = { jailbreak: false, promessa_semantica: true, afirmacao_clinica: false };
    expect(isTaskLayerDisabled(MANIPULATION_TASK, enabledItems)).toBe(false);
    expect(isTaskLayerDisabled(MANIPULATION_TASK, withoutManipulation)).toBe(true);

    expect(isTaskLayerDisabled(MOOD_TASK, withoutManipulation)).toBe(false);
  });
});

describe("estadoEfetivoDaTarefa", () => {
  it("master switch off disables every task regardless of stored state", () => {
    const c = config({ ligado: false, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "decidindo" } } });
    expect(effectiveTaskState(c, MOOD_TASK)).toBe("desligada");
    expect(effectiveTaskState(c, NEW_MESSAGE)).toBe("desligada");
  });

  it("enabled without consent means disabled (already rejected on read)", () => {
    expect(effectiveTaskState(config({ ligado: true }), MOOD_TASK)).toBe("desligada");
  });

  it("sentiment without stored state uses wave 1 `modo` without rewriting", () => {
    expect(effectiveTaskState(config({ ligado: true, modo: "observacao", aceite: CONSENT }), MOOD_TASK)).toBe(
      "observando",
    );
    expect(effectiveTaskState(config({ ligado: true, modo: "decide", aceite: CONSENT }), MOOD_TASK)).toBe(
      "decidindo",
    );
  });

  it("stored task state overrides `modo`", () => {
    const c = config({ ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "desligada", ...WHEN } } });
    expect(effectiveTaskState(c, MOOD_TASK)).toBe("desligada");
  });

  it.each(JEV_TASKS.map((t) => [t.id, t] as const))(
    "%s with unreadable value disables without a New badge; other configuration remains",
    (id, task) => {
      const c = config({ ligado: true, modo: "decide", aceite: CONSENT, tarefas: { [id]: { estado: "turbo" } } });
      expect(c.ligado).toBe(true);
      expect(effectiveTaskState(c, task)).toBe("desligada");
      expect(isNewTask(c, task)).toBe(false);
    },
  );

  it("a new message-scoped task starts observing automatically (DEC-012 #3), with a New badge", () => {
    const c = config({ ligado: true, modo: "decide", aceite: CONSENT });
    expect(effectiveTaskState(c, NEW_MESSAGE)).toBe("observando");
    expect(isNewTask(c, NEW_MESSAGE)).toBe(true);
  });

  it("a new task never inherits `modo`: deciding sentiment does not make it decide", () => {
    const c = config({ ligado: true, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "decidindo" } } });
    expect(effectiveTaskState(c, NEW_MESSAGE)).toBe("observando");
  });

  it("a conversation-scoped task with individual-message consent stays off even if stored as deciding", () => {
    const withoutScope = config({ ligado: true, aceite: CONSENT });
    const withScope = config({ ligado: true, aceite: { ...CONSENT, alcance: "mensagem" } });
    for (const c of [withoutScope, withScope]) {
      expect(effectiveTaskState(c, NEW_CONVERSATION)).toBe("desligada");
      expect(isNewTask(c, NEW_CONVERSATION)).toBe(false);
    }
    const storedDeciding: JevConfig = { ...withScope, tarefas: { clima: { estado: "decidindo" } } };
    const inConversation = { ...NEW_CONVERSATION, id: "clima" };
    expect(effectiveTaskState(storedDeciding, inConversation), "falha fechada pelo alcance").toBe("desligada");
  });

  it("conversation consent honors stored conversation-task state but never starts it automatically", () => {
    const c = config({ ligado: true, aceite: { ...CONSENT, alcance: "conversa", versao: 2 } });
    expect(effectiveTaskState(c, NEW_CONVERSATION)).toBe("desligada");
    const stored: JevConfig = { ...c, tarefas: { clima: { estado: "observando" } } };
    expect(effectiveTaskState(stored, { ...NEW_CONVERSATION, id: "clima" })).toBe("observando");
  });

  it("consent with unknown scope is no consent: everything off", () => {
    const c = config({ ligado: true, aceite: { ...CONSENT, alcance: "tudo" } });
    expect(c.ligado).toBe(false);
    expect(effectiveTaskState(c, MOOD_TASK)).toBe("desligada");
  });
});

describe("estadoAoLigar — what ready to enable promises", () => {
  it("with Jev off, uses stored state: disabled sentiment stays disabled rather than following `modo`", () => {
    expect(stateWhenEnabled(config({ ligado: false, modo: "decide", aceite: CONSENT }), MOOD_TASK)).toBe("decidindo");
    const sentimentDisabled = config({ ligado: false, modo: "decide", aceite: CONSENT, tarefas: { clima: { estado: "desligada" } } });
    expect(stateWhenEnabled(sentimentDisabled, MOOD_TASK)).toBe("desligada");
  });

  it("without consent yet, uses the screen-requested consent: individual messages", () => {
    expect(stateWhenEnabled(config({}), MOOD_TASK)).toBe("observando");
    expect(stateWhenEnabled(config({}), NEW_MESSAGE)).toBe("observando");
    expect(stateWhenEnabled(config({}), NEW_CONVERSATION), "falha fechada pelo alcance").toBe("desligada");
  });

  it("when enabled, uses effective state", () => {
    const c = config({ ligado: true, aceite: CONSENT, tarefas: { clima: { estado: "decidindo", ...WHEN } } });
    expect(stateWhenEnabled(c, MOOD_TASK)).toBe(effectiveTaskState(c, MOOD_TASK));
  });
});

describe("tarefaEhNova / estadoGravadoDaTarefa", () => {
  it("sentiment is never new: `modo` already represents its choice", () => {
    expect(isNewTask(config({ ligado: true, aceite: CONSENT }), MOOD_TASK)).toBe(false);
    expect(savedTaskState(config({ ligado: true, aceite: CONSENT }), "clima")).toBe("observando");
  });

  it("disabled is not new: the badge appears only on running tasks", () => {
    expect(isNewTask(config({ ligado: false, aceite: CONSENT }), NEW_MESSAGE)).toBe(false);
  });

  it("a task without stored settings has no chosen state", () => {
    expect(savedTaskState(config({ ligado: true, aceite: CONSENT }), "futura")).toBeUndefined();
  });
});

describe("the router Jev may ask", () => {
  const withValue = (n: number) => ({ intencoes: [{ count: n }] });
  it("from 1 to MEMBROS_NO_MAXIMO intents", () => {
    expect(hasQueryableRouter([withValue(0)])).toBe(false);
    expect(hasQueryableRouter([withValue(1)])).toBe(true);
    expect(hasQueryableRouter([withValue(MAX_MEMBERS)])).toBe(true);
    expect(hasQueryableRouter([withValue(MAX_MEMBERS + 1)])).toBe(false);
  });
  it("one suffices; none or an unreadable count means no", () => {
    expect(hasQueryableRouter([withValue(0), withValue(3)])).toBe(true);
    expect(hasQueryableRouter([])).toBe(false);
    expect(hasQueryableRouter([{ intencoes: null }, { intencoes: [{ count: "2" }] }])).toBe(false);
  });
  it("only the router task depends on it", () => {
    expect(isTaskMissingRouter(ROUTER_TASK, false)).toBe(true);
    expect(isTaskMissingRouter(MOOD_TASK, false)).toBe(false);
  });
});

describe("the follow-up task", () => {
  const on = (tasks?: unknown) => config({ ligado: true, aceite: CONSENT, ...(tasks ? { tarefas: tasks } : {}) });

  it("uses the existing classifier point, chooses among outcomes, individual messages, observation only", () => {
    expect(FOLLOWUP_TASK).toMatchObject({
      id: "followup",
      ponto: "followup_classify",
      primitiva: "choice",
      alcance: "mensagem",
      familia: "substitui",
    });
    const asTask: JevTask = FOLLOWUP_TASK;
    expect(asTask.aoDecidir).toBeUndefined();
    expect(asTask.aoConfirmarDecidir).toBeUndefined();
    expect(asTask.aoDecidirNoPonto).toBeUndefined();
    expect(jevCallLabel("followup_classify")).toBe(FOLLOWUP_TASK.rotulo);
  });

  it("tarefaPodeDecidir: only follow-up and fact checking cannot decide", () => {
    expect(JEV_TASKS.filter((t) => !canTaskDecide(t)).map((t) => t.id)).toEqual([
      FOLLOWUP_TASK.id,
      "afirmacao_de_fato",
    ]);
  });

  it("starts observing for existing enabled Jev users (R7), with the New badge", () => {
    expect(effectiveTaskState(on(), FOLLOWUP_TASK)).toBe("observando");
    expect(isNewTask(on(), FOLLOWUP_TASK)).toBe(true);
  });

  it("a stored deciding value from a rolled-back version counts as observing; other tasks still decide (control)", () => {
    const c = on({ followup: { estado: "decidindo" }, roteador: { estado: "decidindo" } });
    expect(effectiveTaskState(c, FOLLOWUP_TASK)).toBe("observando");
    expect(stateWhenEnabled({ ...c, ligado: false }, FOLLOWUP_TASK)).toBe("observando");
    expect(effectiveTaskState(c, ROUTER_TASK)).toBe("decidindo");

    expect(effectiveTaskState(on({ followup: { estado: "desligada" } }), FOLLOWUP_TASK)).toBe("desligada");
  });

  describe("algumFluxoQueClassifica — a follow-up with an AI classification step Jev can answer", () => {
    const TWO = ["quer", "não quer"];
    const no = (type: unknown, classes: unknown = TWO) => (type === "ai_classify" ? { type, config: { classes } } : { type });
    const withValue = (...types: unknown[]) => ({ versao: { graph: { nodes: types.map((type) => no(type)) } } });
    it("one step in a flow suffices", () => {
      expect(hasClassifyingWorkflow([withValue("trigger", "action"), withValue("trigger", "ai_classify")])).toBe(true);
    });
    it("a step with ONE outcome or rejected outcomes does not count: Jev is never asked there", () => {
      const onlyWith = (classes: unknown) => ({ versao: { graph: { nodes: [no("trigger"), no("ai_classify", classes)] } } });
      expect(hasClassifyingWorkflow([onlyWith(["respondeu"])])).toBe(false);
      expect(hasClassifyingWorkflow([onlyWith(["quer", "quer"])])).toBe(false);
      expect(hasClassifyingWorkflow([onlyWith(["quer", " "])])).toBe(false);
      expect(hasClassifyingWorkflow([onlyWith("quer,não quer")])).toBe(false);
      expect(hasClassifyingWorkflow([{ versao: { graph: { nodes: [{ type: "ai_classify" }] } } }])).toBe(false);

      expect(hasClassifyingWorkflow([onlyWith(["respondeu"]), onlyWith(TWO)])).toBe(true);
    });
    it("without the step or flow, or with unreadable version, returns no", () => {
      expect(hasClassifyingWorkflow([])).toBe(false);
      expect(hasClassifyingWorkflow([withValue("trigger", "match_reply", "end")])).toBe(false);
      expect(
        hasClassifyingWorkflow([{ versao: null }, { versao: { graph: null } }, { versao: { graph: { nodes: "x" } } }, {}]),
      ).toBe(false);
      expect(hasClassifyingWorkflow([withValue(null, 7)])).toBe(false);
    });
    it("only the follow-up task depends on it", () => {
      expect(isTaskMissingWorkflow(FOLLOWUP_TASK, false)).toBe(true);
      expect(isTaskMissingWorkflow(FOLLOWUP_TASK, true)).toBe(false);
      expect(JEV_TASKS.filter((t) => isTaskMissingWorkflow(t, false)).map((t) => t.id)).toEqual([FOLLOWUP_TASK.id]);
    });
  });
});
