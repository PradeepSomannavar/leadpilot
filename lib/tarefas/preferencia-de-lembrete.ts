/** PREFERÊNCIA E REGRA DO LEMBRETE DE TAREFA (#2529). */

import { z } from "zod";

/** As duas categorias, na ordem em que a tela as mostra. */
export const TIPOS_DE_AVISO_DE_TAREFA = ["task_due", "task_overdue"] as const;
export type TipoDeAvisoDeTarefa = (typeof TIPOS_DE_AVISO_DE_TAREFA)[number];

/** As antecedências que a tela oferece, em minutos: 15 min, 1 h, 1 dia. */
export const ANTCEDENCIAS_DE_TAREFA_MIN = [15, 60, 1440] as const;
export type AntecedenciaDaTarefa = (typeof ANTCEDENCIAS_DE_TAREFA_MIN)[number];
export const ANTCEDENCIA_PADRAO_MIN = 60;

/** Onde a preferência é gravada no `raw_user_meta_data` da pessoa. */
export const CHAVE_DA_PREFERENCIA = "lembretes_de_tarefa";

export interface PreferenciaDeLembrete {
  /** Aviso quando falta pouco para vencer. */
  task_due: boolean;
  /** Aviso quando vence sem conclusão — nasce desligado (repetição é opt-in). */
  task_overdue: boolean;
  /** De quanto tempo o `task_due` avisa, em minutos. */
  antecedencia_min: AntecedenciaDaTarefa;
  /** WhatsApp para o número do responsável — OPCIONAL, nasce desligado. */
  whatsapp: boolean;
  /** O número que a pessoa própria deixou para receber o aviso. */
  whatsapp_numero: string | null;
}

/**
 * O padrão do produto: avisa 1 h antes; não repete em vencida; não manda
 * WhatsApp.
 */
export function preferenciaPadraoDeLembrete(): PreferenciaDeLembrete {
  return {
    task_due: true,
    task_overdue: false,
    antecedencia_min: ANTCEDENCIA_PADRAO_MIN, // literal de `AntecedenciaDaTarefa`, pela constante tipada
    whatsapp: false,
    whatsapp_numero: null,
  };
}

export function ehAntecedenciaValida(min: unknown): min is AntecedenciaDaTarefa {
  return typeof min === "number" && (ANTCEDENCIAS_DE_TAREFA_MIN as readonly number[]).includes(min);
}

/**
 * O que a action de gravar aceita (Server Action é endpoint público: o tipo do
 * parâmetro não chega ao servidor).
 */
export const preferenciaDeLembreteSchema = z.object({
  task_due: z.boolean(),
  task_overdue: z.boolean(),
  /** As três que a tela oferece — a MESMA régua que a varredura aceita. */
  antecedencia_min: z.number().refine(ehAntecedenciaValida),
  whatsapp: z.boolean(),
  /** O número que a PESSOA deixa para receber o aviso no WhatsApp — o dela. */
  whatsapp_numero: z
    .string()
    .trim()
    .regex(/^[0-9]{8,15}$/, "whatsapp_numero_invalido")
    .nullable(),
});

function booleanoOuPadrao(valor: unknown, padrao: boolean): boolean {
  return typeof valor === "boolean" ? valor : padrao;
}

function numeroOuPadrao(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return limpo ? limpo : null;
}

/** Lê a preferência gravada no `raw_user_meta_data` — com tolerância total. */
export function lerPreferenciaDeLembrete(metadata: unknown): PreferenciaDeLembrete {
  const padrao = preferenciaPadraoDeLembrete();
  if (typeof metadata !== "object" || metadata === null) return padrao;
  const cru = (metadata as Record<string, unknown>)[CHAVE_DA_PREFERENCIA];
  if (typeof cru !== "object" || cru === null) return padrao;
  const p = cru as Record<string, unknown>;
  return {
    task_due: booleanoOuPadrao(p.task_due, padrao.task_due),
    task_overdue: booleanoOuPadrao(p.task_overdue, padrao.task_overdue),
    antecedencia_min: ehAntecedenciaValida(p.antecedencia_min) ? p.antecedencia_min : padrao.antecedencia_min,
    whatsapp: booleanoOuPadrao(p.whatsapp, padrao.whatsapp),
    whatsapp_numero: numeroOuPadrao(p.whatsapp_numero),
  };
}

/** O recorte de `crm_tasks` que a régua examina. */
export interface TarefaDeLembrete {
  due_date: string | null;
  status: string;
}

/** Qual aviso esta tarefa pede AGORA — `null` = nenhuma. */
export function decidirLembreteDeTarefa(
  tarefa: TarefaDeLembrete,
  agora: Date,
  preferencia: PreferenciaDeLembrete,
): TipoDeAvisoDeTarefa | null {
  if (!tarefa.due_date) return null;
  if (tarefa.status === "done" || tarefa.status === "cancelled") return null;
  const vence = new Date(tarefa.due_date);
  if (Number.isNaN(vence.getTime())) return null;

  const antecedencia = ehAntecedenciaValida(preferencia.antecedencia_min)
    ? preferencia.antecedencia_min
    : ANTCEDENCIA_PADRAO_MIN;

  if (agora.getTime() >= vence.getTime()) {
    return preferencia.task_overdue ? "task_overdue" : null;
  }
  if (vence.getTime() - antecedencia * 60_000 <= agora.getTime()) {
    return preferencia.task_due ? "task_due" : null;
  }
  return null;
}

/** Por que o WhatsApp deste lembrete não vai sair — `null` quando vai. */
export type MotivoDePularWhatsapp =
  | "whatsapp_desligado"
  | "sem_canal"
  | "sem_telefone"
  | "sem_contato";

export interface DecisaoDeWhatsatsapp {
  enviar: boolean;
  motivo: MotivoDePularWhatsapp | null;
}

/** O canal OPCIONAL, decidido ANTES de qualquer consulta (#2529). */
export function decidirWhatsappDoLembrete(input: {
  pref: PreferenciaDeLembrete;
  /** A organização tem sessão de canal capaz de mandar mensagem? */
  temCanal: boolean;
  /** A pessoa deixou número para receber no WhatsApp. */
  temTelefone: boolean;
  /** Esse número existe como contato da própria organização. */
  temContato: boolean;
}): DecisaoDeWhatsatsapp {
  if (!input.pref.whatsapp) return { enviar: false, motivo: "whatsapp_desligado" };
  if (!input.temCanal) return { enviar: false, motivo: "sem_canal" };
  if (!input.temTelefone) return { enviar: false, motivo: "sem_telefone" };
  if (!input.temContato) return { enviar: false, motivo: "sem_contato" };
  return { enviar: true, motivo: null };
}

/**
 * O texto do PUSH — sem dado de cliente, pelo mesmo motivo do push da Central.
 * O item da Central usa só o `corpo` (o nome da tarefa) como título:
 */
export function textoDoAvisoDeTarefa(
  categoria: TipoDeAvisoDeTarefa,
  tarefa: { title: string },
): { titulo: string; corpo: string } {
  const titulo = tarefa.title.trim();
  return categoria === "task_due"
    ? { titulo: "A task is close to its due date", corpo: titulo }
    : { titulo: "A task passed its due date without being completed", corpo: titulo };
}
