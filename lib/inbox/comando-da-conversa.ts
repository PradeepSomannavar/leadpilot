

import { formatDistanceStrict } from "date-fns";
import type { Locale } from "date-fns";


export interface ControlFacts {
  status: string;

  automaticoDaOrg?: boolean;
  assigned_to_user_id: string | null;

  assigned_to_user_name?: string | null;
  assignee_kind?: string | null;

  bot_silenced_until?: string | null;

  last_handoff_reason?: string | null;

  force_human?: boolean | null;

  is_group?: boolean | null;
  /** O contato pediu para não receber mensagens (`contacts.is_blocked`). */
  is_blocked?: boolean | null;

  automaticoDaConversa?: boolean;
}

export type Control =

  | { quem: "humano"; userId: string; nome: string | null }

  | { quem: "automatico" }

  | { quem: "ninguem" }

  | { quem: "aguardando" }

  | { quem: "encerrada" };


const REASON_SERVICE_MANUAL = "Manual support through the channel (reply outside the CRM)";

export type SilenceReason =

  | "atendente_no_comando"

  | "contato_travado"

  | "pausado"

  | "atendimento_pelo_celular"

  | "resposta_humana_recente"
  /**
   * `contacts.is_blocked` — o cliente pediu para sair. Ação: NENHUMA no
   * automático; quem decide reabrir é o cliente, não a equipe.
   */
  | "contato_descadastrado";

export interface ConversationControl {
  comando: Control;

  automaticoAtivo: boolean;

  travaVigente: boolean;

  motivo: SilenceReason | null;

  silencioAte: Date | null;
}

const INFINITY = "infinity";

const MINUS_INFINITY = "-infinity";


export const CLOSED_STATUS_LIST = ["closed", "archived", "resolved"] as const;
export const CLOSED_STATUSES: ReadonlySet<string> = new Set(CLOSED_STATUS_LIST);


export const UNOWNED_AND_OPEN_CONTROLS = ["aguardando", "automatico", "ninguem"] as const;

export interface ControlPrefilter {

  semDono: true;
  statusEncerrados: readonly string[];
}


export function controlPrefilter(
  command: string | readonly string[] | null | undefined,
): ControlPrefilter | null {
  const requests = typeof command === "string" ? [command] : (command ?? []);
  if (requests.length === 0) return null;
  const insideOfSet = requests.every((c) =>
    (UNOWNED_AND_OPEN_CONTROLS as readonly string[]).includes(c),
  );
  if (!insideOfSet) return null;
  return { semDono: true, statusEncerrados: CLOSED_STATUS_LIST };
}


export interface QueryWithPrefilter<Q> {
  is(column: string, value: null): Q;
  not(column: string, operator: "in", value: string): Q;
}

export function withControlPrefilter<Q extends QueryWithPrefilter<Q>>(
  query: Q,
  command: string | readonly string[] | null | undefined,
): Q {
  const pre = controlPrefilter(command);


  if (!pre) return query;
  return query
    .is("assigned_to_user_id", null)
    .not("status", "in", `(${pre.statusEncerrados.join(",")})`);
}


export function currentSilence(
  value: string | null | undefined,
  now: Date,
): { vigente: boolean; duravel: boolean; ate: Date | null } {
  if (value === null || value === undefined) return { vigente: false, duravel: false, ate: null };
  if (value === MINUS_INFINITY) return { vigente: false, duravel: false, ate: null };
  const until = new Date(value);
  if (value === INFINITY || Number.isNaN(until.getTime())) {
    return { vigente: true, duravel: true, ate: null };
  }
  return { vigente: until.getTime() > now.getTime(), duravel: false, ate: until };
}

export function conversationControl(facts: ControlFacts, now: Date = new Date()): ConversationControl {
  const silence = currentSilence(facts.bot_silenced_until, now);
  const locked = facts.force_human === true;
  const blocked = facts.is_blocked === true;
  const closed = CLOSED_STATUSES.has(facts.status);
  const group = facts.is_group === true;

  const command: Control = facts.assigned_to_user_id
    ? {
        quem: "humano",
        userId: facts.assigned_to_user_id,
        nome: facts.assigned_to_user_name ?? null,
      }
    : closed
      ? { quem: "encerrada" }
      :

        group || silence.vigente || locked || blocked
        ? { quem: "aguardando" }
        :

          facts.automaticoDaOrg === false
          ? { quem: "ninguem" }
          :

            facts.automaticoDaConversa === false
            ? { quem: "aguardando" }
            : { quem: "automatico" };


  const commandFinal: Control = command;

  const automaticActive =
    !group && !closed && !locked && !blocked && !silence.vigente && facts.automaticoDaConversa !== false;

  const reason: SilenceReason | null = automaticActive
    ? null
    : group
      ? null
      : closed
      ? null
      : facts.automaticoDaConversa === false && !silence.vigente
        ?

          null
      : blocked
        ? // ANTES de `travado`, de propósito: quando as duas valem, é o opt-out que

          "contato_descadastrado"
        : locked
          ? "contato_travado"
          :

            silence.duravel
            ? facts.assigned_to_user_id
              ? "atendente_no_comando"
              : facts.last_handoff_reason === REASON_SERVICE_MANUAL
                ? "atendimento_pelo_celular"
                : "pausado"
            : "resposta_humana_recente";

  return {
    comando: commandFinal,
    automaticoAtivo: automaticActive,
    // `bloqueado` ANULA a trava devolvível: veja o comentário de `is_blocked` em
    // `FatosDoComando`.
    travaVigente: (locked || silence.vigente) && !blocked && !group,
    motivo: reason,
    silencioAte: reason === "resposta_humana_recente" ? silence.ate : null,
  };
}


export const CONTROL_LABEL: Record<Control["quem"], string> = {
  humano: "In progress",
  automatico: "Automatic responding",
  ninguem: "No agent",
  aguardando: "Waiting for agent",
  encerrada: "Closed",
};

export const REASON_LABEL: Record<SilenceReason, string> = {
  atendimento_pelo_celular: "Automatic paused — handled from the phone (#on turns it back on)",
  atendente_no_comando: "Automatic paused — someone took over",
  contato_travado: "Automatic paused for this client",
  pausado: "Automatic paused",
  resposta_humana_recente: "Automatic resumes shortly",
  contato_descadastrado: "Client asked not to receive messages",
};


export const DATABASE_CONTROLS = [
  "humano",
  "automatico",
  "aguardando",
  "encerrada",
  "ninguem",
] as const;
export type DatabaseControl = (typeof DATABASE_CONTROLS)[number];


export function queueControls(automaticOfOrg?: boolean): DatabaseControl[] {


  return automaticOfOrg === false
    ? ["aguardando", "ninguem", "automatico"]
    : ["aguardando", "ninguem"];
}



export function isQueue(f: {
  comando?: readonly string[] | null;
  assigned_to?: string | null;
}): boolean {
  return f.comando?.includes("aguardando") ?? f.assigned_to === "unassigned";
}

export const WAIT_ORDER = {
  coluna: "awaiting_since",
  opcoes: { ascending: true, nullsFirst: false },
} as const;


export function conversationWait(c: {
  awaiting_since?: string | null;
  last_inbound_at?: string | null;
  created_at?: string | null;
}): string | null {
  return c.awaiting_since ?? c.last_inbound_at ?? c.created_at ?? null;
}


export function waitLabel(
  since: string | null,
  now: Date,
  t: (text: string) => string = (text) => text,
  locale?: Locale,
): string {
  if (!since) return t("Waiting");
  return `${t("Waiting")} ${formatDistanceStrict(new Date(since), now, {
    addSuffix: true,
    ...(locale ? { locale } : {}),
  })}`;
}
