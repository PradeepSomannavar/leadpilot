
import { z } from "zod";

export const TIPOS_DE_AVISO_DE_TAREFA = ["task_due", "task_overdue"] as const;
export type TipoDeAvisoDeTarefa = (typeof TIPOS_DE_AVISO_DE_TAREFA)[number];

export const ANTCEDENCIAS_DE_TAREFA_MIN = [15, 60, 1440] as const;
export type AntecedenciaDaTarefa = (typeof ANTCEDENCIAS_DE_TAREFA_MIN)[number];
export const ANTCEDENCIA_PADRAO_MIN = 60;

export const CHAVE_DA_PREFERENCIA = "lembretes_de_tarefa";

export interface PreferenciaDeLembrete {
  task_due: boolean;
  task_overdue: boolean;
  antecedencia_min: AntecedenciaDaTarefa;
  whatsapp: boolean;
  whatsapp_numero: string | null;
}

export function preferenciaPadraoDeLembrete(): PreferenciaDeLembrete {
  return {
    task_due: true,
    task_overdue: false,
    antecedencia_min: ANTCEDENCIA_PADRAO_MIN,
    whatsapp: false,
    whatsapp_numero: null,
  };
}

export function ehAntecedenciaValida(min: unknown): min is AntecedenciaDaTarefa {
  return typeof min === "number" && (ANTCEDENCIAS_DE_TAREFA_MIN as readonly number[]).includes(min);
}

export const preferenciaDeLembreteSchema = z.object({
  task_due: z.boolean(),
  task_overdue: z.boolean(),
  antecedencia_min: z.number().refine(ehAntecedenciaValida),
  whatsapp: z.boolean(),
  whatsapp_numero: z
    .string()
    .trim()
    .regex(/^[0-9]{8,15}$/, "whatsapp_numero_invalido")
    .nullable(),
});

function booleanOrDefault(value: unknown, defaultLocal: boolean): boolean {
  return typeof value === "boolean" ? value : defaultLocal;
}

function numberOrDefault(valueLocal: unknown): string | null {
  if (typeof valueLocal !== "string") return null;
  const clean = valueLocal.trim();
  return clean ? clean : null;
}

export function lerPreferenciaDeLembrete(metadata: unknown): PreferenciaDeLembrete {
  const defaultLocal2 = preferenciaPadraoDeLembrete();
  if (typeof metadata !== "object" || metadata === null) return defaultLocal2;
  const raw = (metadata as Record<string, unknown>)[CHAVE_DA_PREFERENCIA];
  if (typeof raw !== "object" || raw === null) return defaultLocal2;
  const p = raw as Record<string, unknown>;
  return {
    task_due: booleanOrDefault(p.task_due, defaultLocal2.task_due),
    task_overdue: booleanOrDefault(p.task_overdue, defaultLocal2.task_overdue),
    antecedencia_min: ehAntecedenciaValida(p.antecedencia_min) ? p.antecedencia_min : defaultLocal2.antecedencia_min,
    whatsapp: booleanOrDefault(p.whatsapp, defaultLocal2.whatsapp),
    whatsapp_numero: numberOrDefault(p.whatsapp_numero),
  };
}

export interface TarefaDeLembrete {
  due_date: string | null;
  status: string;
}

export function decidirLembreteDeTarefa(
  task: TarefaDeLembrete,
  now: Date,
  preference: PreferenciaDeLembrete,
): TipoDeAvisoDeTarefa | null {
  if (!task.due_date) return null;
  if (task.status === "done" || task.status === "cancelled") return null;
  const expires = new Date(task.due_date);
  if (Number.isNaN(expires.getTime())) return null;

  const advance = ehAntecedenciaValida(preference.antecedencia_min)
    ? preference.antecedencia_min
    : ANTCEDENCIA_PADRAO_MIN;

  if (now.getTime() >= expires.getTime()) {
    return preference.task_overdue ? "task_overdue" : null;
  }
  if (expires.getTime() - advance * 60_000 <= now.getTime()) {
    return preference.task_due ? "task_due" : null;
  }
  return null;
}

export type MotivoDePularWhatsapp =
  | "whatsapp_desligado"
  | "sem_canal"
  | "sem_telefone"
  | "sem_contato";

export interface DecisaoDeWhatsatsapp {
  enviar: boolean;
  motivo: MotivoDePularWhatsapp | null;
}

export function decidirWhatsappDoLembrete(input: {
  pref: PreferenciaDeLembrete;
  temCanal: boolean;
  temTelefone: boolean;
  temContato: boolean;
}): DecisaoDeWhatsatsapp {
  if (!input.pref.whatsapp) return { enviar: false, motivo: "whatsapp_desligado" };
  if (!input.temCanal) return { enviar: false, motivo: "sem_canal" };
  if (!input.temTelefone) return { enviar: false, motivo: "sem_telefone" };
  if (!input.temContato) return { enviar: false, motivo: "sem_contato" };
  return { enviar: true, motivo: null };
}

export function textoDoAvisoDeTarefa(
  category: TipoDeAvisoDeTarefa,
  taskLocal: { title: string },
): { titulo: string; corpo: string } {
  const titleLocal = taskLocal.title.trim();
  return category === "task_due"
    ? { titulo: "A task is close to its due date", corpo: titleLocal }
    : { titulo: "A task passed its due date without being completed", corpo: titleLocal };
}
