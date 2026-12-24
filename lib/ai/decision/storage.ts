import type { JevConfig, TaskId, TaskState } from "./config";

// Jev's question IDs and the settings API still use the original vocabulary.
export const storedTask = {
  clima: "mood",
  manipulacao: "manipulation",
  roteador: "router",
  humano: "human",
  opt_out: "opt_out",
  followup: "followup",
  campo_do_negocio: "deal_field",
  sinal_de_urgencia: "urgency_signal",
  afirmacao_de_fato: "factual_claim",
} as const satisfies Record<TaskId, string>;

export const storedState = {
  observando: "observing",
  decidindo: "deciding",
  desligada: "disabled",
} as const satisfies Record<TaskState, string>;

const stamp = { alterado_em: "changed_at", alterado_por: "changed_by" };
const settings = {
  ...stamp, ligado: "enabled", modo: "mode", modo_roteador: "router_mode",
  origem: "origin", aceite: "consent", tarefas: "tasks",
};
const consent = { em: "at", por: "by", alcance: "scope", versao: "version" };
const taskFields = { ...stamp, estado: "status" };
const values = {
  ...storedState, observacao: "observation", comparacao: "comparison",
  sob_demanda: "on_demand", mensagem: "message", conversa: "conversation",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function convert(value: unknown, write: boolean) {
  const translate = (map: Record<string, string>, key: string) => {
    if (write) return Object.hasOwn(map, key) ? map[key]! : key;
    return Object.keys(map).find((k) => map[k] === key) ?? key;
  };
  function fields(input: unknown, names: Record<string, string>): unknown {
    if (!isObject(input)) return input;
    return Object.fromEntries(Object.entries(input).map(([key, item]) => {
      const target = translate(names, key);
      const field = write ? key : target;
      if (field === "aceite") return [target, fields(item, consent)];
      if (field === "tarefas" && isObject(item)) {
        return [target, Object.fromEntries(Object.entries(item).map(([id, task]) =>
          [translate(storedTask, id), fields(task, taskFields)]))];
      }
      const enumField = ["estado", "modo", "modo_roteador", "alcance"].includes(field);
      return [target, enumField && typeof item === "string" ? translate(values, item) : item];
    }));
  }
  return fields(value, settings);
}

export function fromStoredConfig(value: unknown) {
  return convert(value, false);
}

export function toStoredConfig(config: JevConfig, previous: unknown) {
  const result = convert(config, true) as Record<string, unknown>;
  // Preserve unknown future tasks verbatim, even when their fields resemble ours.
  const prevTasks = isObject(previous)
    ? isObject(previous.tasks)
      ? previous.tasks
      : isObject(previous.tarefas)
        ? previous.tarefas
        : null
    : null;
  if (prevTasks) {
    const known: string[] = [...Object.values(storedTask), ...Object.keys(storedTask)];
    const foreign = Object.entries(prevTasks).filter(([id]) => !known.includes(id));
    if (foreign.length) {
      result.tasks = {
        ...Object.fromEntries(foreign),
        ...(isObject(result.tasks) ? result.tasks : {}),
      };
    }
  }
  return result;
}
