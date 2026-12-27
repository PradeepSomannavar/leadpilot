
import { z } from "zod";

export const TASK_NOTICE_TYPES = ["task_due", "task_overdue"] as const;
export type TaskNoticeType = (typeof TASK_NOTICE_TYPES)[number];

export const TASK_REMINDER_LEAD_TIMES_MIN = [15, 60, 1440] as const;
export type TaskReminderLeadTime = (typeof TASK_REMINDER_LEAD_TIMES_MIN)[number];
export const DEFAULT_REMINDER_LEAD_TIME_MIN = 60;

export const PREFERENCE_KEY = "lembretes_de_tarefa";

export interface ReminderPreference {
  task_due: boolean;
  task_overdue: boolean;
  antecedencia_min: TaskReminderLeadTime;
  whatsapp: boolean;
  whatsapp_numero: string | null;
}

export function defaultReminderPreference(): ReminderPreference {
  return {
    task_due: true,
    task_overdue: false,
    antecedencia_min: DEFAULT_REMINDER_LEAD_TIME_MIN,
    whatsapp: false,
    whatsapp_numero: null,
  };
}

export function isValidLeadTime(min: unknown): min is TaskReminderLeadTime {
  return typeof min === "number" && (TASK_REMINDER_LEAD_TIMES_MIN as readonly number[]).includes(min);
}

export const reminderPreferenceSchema = z.object({
  task_due: z.boolean(),
  task_overdue: z.boolean(),
  antecedencia_min: z.number().refine(isValidLeadTime),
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

export function readReminderPreference(metadata: unknown): ReminderPreference {
  const defaultLocal2 = defaultReminderPreference();
  if (typeof metadata !== "object" || metadata === null) return defaultLocal2;
  const raw = (metadata as Record<string, unknown>)[PREFERENCE_KEY];
  if (typeof raw !== "object" || raw === null) return defaultLocal2;
  const p = raw as Record<string, unknown>;
  return {
    task_due: booleanOrDefault(p.task_due, defaultLocal2.task_due),
    task_overdue: booleanOrDefault(p.task_overdue, defaultLocal2.task_overdue),
    antecedencia_min: isValidLeadTime(p.antecedencia_min) ? p.antecedencia_min : defaultLocal2.antecedencia_min,
    whatsapp: booleanOrDefault(p.whatsapp, defaultLocal2.whatsapp),
    whatsapp_numero: numberOrDefault(p.whatsapp_numero),
  };
}

export interface ReminderTask {
  due_date: string | null;
  status: string;
}

export function decideTaskReminder(
  task: ReminderTask,
  now: Date,
  preference: ReminderPreference,
): TaskNoticeType | null {
  if (!task.due_date) return null;
  if (task.status === "done" || task.status === "cancelled") return null;
  const expires = new Date(task.due_date);
  if (Number.isNaN(expires.getTime())) return null;

  const advance = isValidLeadTime(preference.antecedencia_min)
    ? preference.antecedencia_min
    : DEFAULT_REMINDER_LEAD_TIME_MIN;

  if (now.getTime() >= expires.getTime()) {
    return preference.task_overdue ? "task_overdue" : null;
  }
  if (expires.getTime() - advance * 60_000 <= now.getTime()) {
    return preference.task_due ? "task_due" : null;
  }
  return null;
}

export type SkipWhatsAppReason =
  | "whatsapp_desligado"
  | "sem_canal"
  | "sem_telefone"
  | "sem_contato";

export interface WhatsAppDecision {
  enviar: boolean;
  motivo: SkipWhatsAppReason | null;
}

export function decideReminderWhatsApp(input: {
  pref: ReminderPreference;
  temCanal: boolean;
  temTelefone: boolean;
  temContato: boolean;
}): WhatsAppDecision {
  if (!input.pref.whatsapp) return { enviar: false, motivo: "whatsapp_desligado" };
  if (!input.temCanal) return { enviar: false, motivo: "sem_canal" };
  if (!input.temTelefone) return { enviar: false, motivo: "sem_telefone" };
  if (!input.temContato) return { enviar: false, motivo: "sem_contato" };
  return { enviar: true, motivo: null };
}

export function taskNoticeText(
  category: TaskNoticeType,
  taskLocal: { title: string },
): { titulo: string; corpo: string } {
  const titleLocal = taskLocal.title.trim();
  return category === "task_due"
    ? { titulo: "A task is close to its due date", corpo: titleLocal }
    : { titulo: "A task passed its due date without being completed", corpo: titleLocal };
}
