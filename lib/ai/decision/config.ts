
import { z } from "zod";

import { DEFAULT_SOURCE, JEV_SOURCES } from "./source";

import type { createAdminClient } from "@/lib/supabase/admin";

export const TASK_STATES = ["observando", "decidindo", "desligada"] as const;
export type TaskState = (typeof TASK_STATES)[number];

export const QUERYING_TASK_STATES = ["observando", "decidindo"] as const satisfies readonly TaskState[];
export type QueryingTaskState = (typeof QUERYING_TASK_STATES)[number];


export const SCOPES = ["mensagem", "conversa"] as const;
export type Scope = (typeof SCOPES)[number];

const storedTaskSchema = z.object({
  estado: z.enum(TASK_STATES),
  alterado_em: z.string().datetime().optional(),
  alterado_por: z.string().uuid().optional(),
});
export type SavedTask = z.infer<typeof storedTaskSchema>;


const unreadableTask = (): SavedTask => ({ estado: "desligada" });
const tasksSchema = z.object({
  clima: storedTaskSchema.optional().catch(unreadableTask),
  manipulacao: storedTaskSchema.optional().catch(unreadableTask),
  roteador: storedTaskSchema.optional().catch(unreadableTask),
  humano: storedTaskSchema.optional().catch(unreadableTask),
  opt_out: storedTaskSchema.optional().catch(unreadableTask),
  followup: storedTaskSchema.optional().catch(unreadableTask),
  campo_do_negocio: storedTaskSchema.optional().catch(unreadableTask),
  sinal_de_urgencia: storedTaskSchema.optional().catch(unreadableTask),
  afirmacao_de_fato: storedTaskSchema.optional().catch(unreadableTask),
});

export const taskIdSchema = tasksSchema.keyof();
export type TaskId = z.infer<typeof taskIdSchema>;

export const jevConfigSchema = z
  .object({
    ligado: z.boolean().default(false),

    modo: z.enum(["observacao", "decide"]).default("observacao"),

    modo_roteador: z.enum(["comparacao", "sob_demanda"]).default("comparacao"),

    origem: z.enum(JEV_SOURCES).default(DEFAULT_SOURCE),

    aceite: z
      .object({
        em: z.string().datetime(),
        por: z.string().uuid(),
        alcance: z.enum(SCOPES).optional(),
        versao: z.number().int().positive().optional(),
      })
      .nullable()
      .default(null),

    tarefas: tasksSchema.optional(),
    alterado_em: z.string().datetime().optional(),
    alterado_por: z.string().uuid().optional(),
  })
  .refine((c) => !c.ligado || c.aceite !== null, {
    message: "turning Jev on requires the administrator's acceptance",
  });

export type JevConfig = z.infer<typeof jevConfigSchema>;

const DISABLED: JevConfig = {
  ligado: false,
  modo: "observacao",
  modo_roteador: "comparacao",
  origem: DEFAULT_SOURCE,
  aceite: null,
};

export function readJevConfig(settings: unknown): JevConfig {
  const jev =
    settings !== null && typeof settings === "object"
      ? (settings as Record<string, unknown>).jev
      : undefined;
  const readValue = jevConfigSchema.safeParse(jev ?? {});
  return readValue.success ? readValue.data : { ...DISABLED };
}

export type SaveConfigResult =
  | { ok: true; config: JevConfig }
  | { ok: false; motivo: "leitura_falhou" | "config_invalida" | "escrita_recusada" };

export type ConfigChange = Partial<Pick<JevConfig, "ligado" | "modo" | "modo_roteador" | "origem" | "aceite">> & {

  tarefas?: Partial<Record<TaskId, TaskState>>;
};

export interface SaveConfigRequest {
  admin: ReturnType<typeof createAdminClient>;
  /** Resolvido da SESSÃO por quem chama — nunca do corpo da requisição. */
  orgId: string;
  actorUserId: string;
  mudanca: ConfigChange;
  agora?: Date;
}

const STATE_MODE = { observando: "observacao", decidindo: "decide" } as const;

export const STATE_BY_MODE = { observacao: "observando", decide: "decidindo" } as const;


export function merge(
  current: JevConfig,
  change: ConfigChange,
  stamp: { em: string; por: string },
): unknown {
  const { tarefas: requestedTasks, ...rest } = change;
  const requestedItems: Partial<Record<TaskId, TaskState>> = { ...requestedTasks };
  if (requestedItems.clima === undefined && change.modo !== undefined) requestedItems.clima = STATE_BY_MODE[change.modo];
  const sentiment = requestedItems.clima;

  const tasks: Partial<Record<TaskId, SavedTask>> = { ...current.tarefas };
  for (const id of taskIdSchema.options) {
    const state = requestedItems[id];
    if (state !== undefined) tasks[id] = { estado: state, alterado_em: stamp.em, alterado_por: stamp.por };
  }

  return {
    ...current,
    ...rest,
    ...(sentiment !== undefined && sentiment !== "desligada" ? { modo: STATE_MODE[sentiment] } : {}),
    ...(Object.keys(tasks).length > 0 ? { tarefas: tasks } : {}),
    alterado_em: stamp.em,
    alterado_por: stamp.por,
  };
}


function otherVersionTasks(settings: Record<string, unknown>): Record<string, unknown> {
  const jev = settings.jev;
  const tasks = jev !== null && typeof jev === "object" ? (jev as Record<string, unknown>).tarefas : undefined;
  if (tasks === null || typeof tasks !== "object" || Array.isArray(tasks)) return {};
  const knownItems: readonly string[] = taskIdSchema.options;
  return Object.fromEntries(Object.entries(tasks).filter(([id]) => !knownItems.includes(id)));
}


export async function saveJevConfig(p: SaveConfigRequest): Promise<SaveConfigResult> {
  const { data: org, error: readErr } = await p.admin
    .from("organizations")
    .select("settings")
    .eq("id", p.orgId)
    .maybeSingle();
  if (readErr || !org) return { ok: false, motivo: "leitura_falhou" };

  const currentSettings = (org.settings ?? {}) as Record<string, unknown>;
  const nextValue = jevConfigSchema.safeParse(
    merge(readJevConfig(currentSettings), p.mudanca, {
      em: (p.agora ?? new Date()).toISOString(),
      por: p.actorUserId,
    }),
  );
  if (!nextValue.success) return { ok: false, motivo: "config_invalida" };

  const foreignItems = otherVersionTasks(currentSettings);
  const jev =
    Object.keys(foreignItems).length === 0
      ? nextValue.data
      : { ...nextValue.data, tarefas: { ...foreignItems, ...nextValue.data.tarefas } };

  const { data: recorded, error: writeErr } = await p.admin
    .from("organizations")
    .update({ settings: { ...currentSettings, jev } })
    .eq("id", p.orgId)
    .select("settings")
    .maybeSingle();


  if (writeErr || !recorded) return { ok: false, motivo: "escrita_recusada" };

  return { ok: true, config: nextValue.data };
}
