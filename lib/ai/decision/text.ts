
import type { ReasonWithNetwork, AbsenceReason } from "./customer";
import { MOOD_TASK } from "./tasks";

export function jevErrorCode<M extends AbsenceReason>(reason: M): `jev_${M}` {
  return `jev_${reason}`;
}


export const NETWORK_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  jevErrorCode("sem_credencial"),
  jevErrorCode("disjuntor_aberto"),
]);

export const JEV_NEXT_STEPS: Readonly<Record<`jev_${AbsenceReason}`, string>> = {
  jev_invalid_provider_credential:
    "TypeSafe didn't accept Jev's key. Check in Credentials whether it's still valid, or paste a new one.",
  jev_sem_credito:
    "TypeSafe declined Jev's request, usually due to depleted credit. Check the balance on your TypeSafe account.",
  jev_contrato_invalido:
    "The system asked Jev a question it didn't accept. It's a bug on our end, not your configuration: let support know.",
  jev_limite_de_taxa:
    "Jev received too many requests at once and asked for a pause. It comes back on its own in a few minutes.",
  jev_provedor_sobrecarregado:
    "Jev is overloaded right now. It usually resolves itself in a few minutes.",
  jev_provider_unavailable: "Jev didn't respond in time or is down. It usually resolves itself.",
  jev_resposta_ilegivel:
    "Jev responded in a way the system didn't understand. If it keeps happening, let support know.",
  jev_sem_credencial:
    "Jev is on, but without a key that passed the test: it wasn't even asked. Check its key in Credentials.",
  jev_disjuntor_aberto:
    "Jev failed recently and went a few minutes without being asked, so as not to delay the conversation. It comes back on its own.",
};


export const JEV_FAILED_WITHOUT_FALLBACK =
  "Jev was on and didn't respond, and there was no other AI to measure in its place.";
export const JEV_FAILED_IN_PARALLEL =
  "Jev didn't respond, and nothing depended solely on it: what counted was what your regular AI decided or, without it, the previous rule.";

export const JEV_FAILED_AI_TOOK_OVER = "Jev decides this task and didn't respond: your regular AI decided in its place.";


export const ON_DELETING_JEV_KEY = {
  outraChave: "Jev uses this key. Without it, it switches to its other key that already passed the test.",
  usada: "Jev uses this key. Without it, Jev turns off and the tasks in “Used in” stop.",
  nenhumaTarefa: "Jev is on, but none of its tasks use this key right now. Without it, Jev turns off.",
  climaComIa: "The conversation's mood goes back to being measured only by your main AI.",
  climaSemIa: "The conversation's mood stops being measured: no one on the team gets called when a client gets upset.",
} as const;


export function jevKeyDeletionNotice(c: {
  temOutraChave: boolean;
  tarefas: readonly string[];
  temIaPrincipal: boolean;
}): string[] {
  const t = ON_DELETING_JEV_KEY;
  if (c.temOutraChave) return [t.outraChave];
  if (c.tarefas.length === 0) return [t.nenhumaTarefa];
  if (!c.tarefas.includes(MOOD_TASK.rotulo)) return [t.usada];
  return [t.usada, c.temIaPrincipal ? t.climaComIa : t.climaSemIa];
}


export const JEV_NOTICE = {
  titulo: "Jev stopped working",
  comReserva: "In the meantime, your regular AI measures the mood in its place.",
  semReserva:
    "In the meantime, the mood isn't being measured: no one on the team gets called when a client gets upset.",

  quedaSustentada:
    "There have already been several failures in a row. The system keeps trying on its own; if it continues like this, check your TypeSafe account to see if Jev's service is up.",
  rearme: "This alert closes itself once Jev goes back to measuring.",
} as const;


export const LEGACY_JEV_NOTICE_TITLES: readonly string[] = ["Jev stopped measuring the mood of conversations"];

export function jevInboxNotice(
  reason: ReasonWithNetwork,
  hasFallback: boolean,
  translateText: (text: string) => string,
  sustainedDrop = false,
): { title: string; body: string } {
  return {
    title: translateText(JEV_NOTICE.titulo),
    body: [
      JEV_NEXT_STEPS[jevErrorCode(reason)],
      hasFallback ? JEV_NOTICE.comReserva : JEV_NOTICE.semReserva,
      ...(sustainedDrop ? [JEV_NOTICE.quedaSustentada] : []),
      JEV_NOTICE.rearme,
    ]
      .map(translateText)
      .join(" "),
  };
}
