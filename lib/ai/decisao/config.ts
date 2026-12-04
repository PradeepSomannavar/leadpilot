
import { z } from "zod";

import { ORIGEM_PADRAO, ORIGENS_DO_JEV } from "./origem";

import type { createAdminClient } from "@/lib/supabase/admin";

export const ESTADOS_DA_TAREFA = ["observando", "decidindo", "desligada"] as const;
export type EstadoDaTarefa = (typeof ESTADOS_DA_TAREFA)[number];

export const ESTADOS_QUE_PERGUNTAM = ["observando", "decidindo"] as const satisfies readonly EstadoDaTarefa[];
export type EstadoQuePergunta = (typeof ESTADOS_QUE_PERGUNTAM)[number];


export const ALCANCES = ["mensagem", "conversa"] as const;
export type Alcance = (typeof ALCANCES)[number];

const storedTaskSchema = z.object({
  estado: z.enum(ESTADOS_DA_TAREFA),
  alterado_em: z.string().datetime().optional(),
  alterado_por: z.string().uuid().optional(),
});
export type TarefaGravada = z.infer<typeof storedTaskSchema>;


const unreadableTask = (): TarefaGravada => ({ estado: "desligada" });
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

export const idDaTarefaSchema = tasksSchema.keyof();
export type IdDaTarefa = z.infer<typeof idDaTarefaSchema>;

export const configDoJevSchema = z
  .object({
    ligado: z.boolean().default(false),

    modo: z.enum(["observacao", "decide"]).default("observacao"),

    modo_roteador: z.enum(["comparacao", "sob_demanda"]).default("comparacao"),

    origem: z.enum(ORIGENS_DO_JEV).default(ORIGEM_PADRAO),

    aceite: z
      .object({
        em: z.string().datetime(),
        por: z.string().uuid(),
        alcance: z.enum(ALCANCES).optional(),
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

export type ConfigDoJev = z.infer<typeof configDoJevSchema>;

const DISABLED: ConfigDoJev = {
  ligado: false,
  modo: "observacao",
  modo_roteador: "comparacao",
  origem: ORIGEM_PADRAO,
  aceite: null,
};

export function lerConfigDoJev(settings: unknown): ConfigDoJev {
  const jev =
    settings !== null && typeof settings === "object"
      ? (settings as Record<string, unknown>).jev
      : undefined;
  const readValue = configDoJevSchema.safeParse(jev ?? {});
  return readValue.success ? readValue.data : { ...DISABLED };
}

export type ResultadoDeGravarConfig =
  | { ok: true; config: ConfigDoJev }
  | { ok: false; motivo: "leitura_falhou" | "config_invalida" | "escrita_recusada" };

export type MudancaDaConfig = Partial<Pick<ConfigDoJev, "ligado" | "modo" | "modo_roteador" | "origem" | "aceite">> & {

  tarefas?: Partial<Record<IdDaTarefa, EstadoDaTarefa>>;
};

export interface PedidoDeGravarConfig {
  admin: ReturnType<typeof createAdminClient>;
  /** Resolvido da SESSÃO por quem chama — nunca do corpo da requisição. */
  orgId: string;
  actorUserId: string;
  mudanca: MudancaDaConfig;
  agora?: Date;
}

const STATE_MODE = { observando: "observacao", decidindo: "decide" } as const;

export const ESTADO_DO_MODO = { observacao: "observando", decide: "decidindo" } as const;


export function mesclar(
  current: ConfigDoJev,
  change: MudancaDaConfig,
  stamp: { em: string; por: string },
): unknown {
  const { tarefas: requestedTasks, ...rest } = change;
  const requestedItems: Partial<Record<IdDaTarefa, EstadoDaTarefa>> = { ...requestedTasks };
  if (requestedItems.clima === undefined && change.modo !== undefined) requestedItems.clima = ESTADO_DO_MODO[change.modo];
  const sentiment = requestedItems.clima;

  const tasks: Partial<Record<IdDaTarefa, TarefaGravada>> = { ...current.tarefas };
  for (const id of idDaTarefaSchema.options) {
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
  const knownItems: readonly string[] = idDaTarefaSchema.options;
  return Object.fromEntries(Object.entries(tasks).filter(([id]) => !knownItems.includes(id)));
}


export async function gravarConfigDoJev(p: PedidoDeGravarConfig): Promise<ResultadoDeGravarConfig> {
  const { data: org, error: readErr } = await p.admin
    .from("organizations")
    .select("settings")
    .eq("id", p.orgId)
    .maybeSingle();
  if (readErr || !org) return { ok: false, motivo: "leitura_falhou" };

  const currentSettings = (org.settings ?? {}) as Record<string, unknown>;
  const nextValue = configDoJevSchema.safeParse(
    mesclar(lerConfigDoJev(currentSettings), p.mudanca, {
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
