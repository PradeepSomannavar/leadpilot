
import type { MotivoComRede, MotivoDaAusencia } from "./cliente";
import { TAREFA_DO_CLIMA } from "./tarefas";

export function codigoDoErroDoJev<M extends MotivoDaAusencia>(reason: M): `jev_${M}` {
  return `jev_${reason}`;
}


export const CODIGOS_SEM_REDE: ReadonlySet<string> = new Set([
  codigoDoErroDoJev("sem_credencial"),
  codigoDoErroDoJev("disjuntor_aberto"),
]);

export const O_QUE_FAZER_DO_JEV: Readonly<Record<`jev_${MotivoDaAusencia}`, string>> = {
  jev_credencial_invalida:
    "TypeSafe didn't accept Jev's key. Check in Credentials whether it's still valid, or paste a new one.",
  jev_sem_credito:
    "TypeSafe declined Jev's request, usually due to depleted credit. Check the balance on your TypeSafe account.",
  jev_contrato_invalido:
    "The system asked Jev a question it didn't accept. It's a bug on our end, not your configuration: let support know.",
  jev_limite_de_taxa:
    "Jev received too many requests at once and asked for a pause. It comes back on its own in a few minutes.",
  jev_provedor_sobrecarregado:
    "Jev is overloaded right now. It usually resolves itself in a few minutes.",
  jev_provedor_indisponivel: "Jev didn't respond in time or is down. It usually resolves itself.",
  jev_resposta_ilegivel:
    "Jev responded in a way the system didn't understand. If it keeps happening, let support know.",
  jev_sem_credencial:
    "Jev is on, but without a key that passed the test: it wasn't even asked. Check its key in Credentials.",
  jev_disjuntor_aberto:
    "Jev failed recently and went a few minutes without being asked, so as not to delay the conversation. It comes back on its own.",
};


export const JEV_FALHOU_SEM_RESERVA =
  "Jev was on and didn't respond, and there was no other AI to measure in its place.";
export const JEV_FALHOU_AO_LADO =
  "Jev didn't respond, and nothing depended solely on it: what counted was what your regular AI decided or, without it, the previous rule.";

export const JEV_FALHOU_E_A_IA_COBRIU = "Jev decides this task and didn't respond: your regular AI decided in its place.";


export const AO_EXCLUIR_A_CHAVE_DO_JEV = {
  outraChave: "Jev uses this key. Without it, it switches to its other key that already passed the test.",
  usada: "Jev uses this key. Without it, Jev turns off and the tasks in “Used in” stop.",
  nenhumaTarefa: "Jev is on, but none of its tasks use this key right now. Without it, Jev turns off.",
  climaComIa: "The conversation's mood goes back to being measured only by your main AI.",
  climaSemIa: "The conversation's mood stops being measured: no one on the team gets called when a client gets upset.",
} as const;


export function avisoAoExcluirAChaveDoJev(c: {
  temOutraChave: boolean;
  tarefas: readonly string[];
  temIaPrincipal: boolean;
}): string[] {
  const t = AO_EXCLUIR_A_CHAVE_DO_JEV;
  if (c.temOutraChave) return [t.outraChave];
  if (c.tarefas.length === 0) return [t.nenhumaTarefa];
  if (!c.tarefas.includes(TAREFA_DO_CLIMA.rotulo)) return [t.usada];
  return [t.usada, c.temIaPrincipal ? t.climaComIa : t.climaSemIa];
}


export const AVISO_DO_JEV = {
  titulo: "Jev stopped working",
  comReserva: "In the meantime, your regular AI measures the mood in its place.",
  semReserva:
    "In the meantime, the mood isn't being measured: no one on the team gets called when a client gets upset.",

  quedaSustentada:
    "There have already been several failures in a row. The system keeps trying on its own; if it continues like this, check your TypeSafe account to see if Jev's service is up.",
  rearme: "This alert closes itself once Jev goes back to measuring.",
} as const;


export const TITULOS_ANTIGOS_DO_AVISO_DO_JEV: readonly string[] = ["Jev stopped measuring the mood of conversations"];

export function avisoDoJevNaCentral(
  reason: MotivoComRede,
  hasFallback: boolean,
  translateText: (text: string) => string,
  sustainedDrop = false,
): { title: string; body: string } {
  return {
    title: translateText(AVISO_DO_JEV.titulo),
    body: [
      O_QUE_FAZER_DO_JEV[codigoDoErroDoJev(reason)],
      hasFallback ? AVISO_DO_JEV.comReserva : AVISO_DO_JEV.semReserva,
      ...(sustainedDrop ? [AVISO_DO_JEV.quedaSustentada] : []),
      AVISO_DO_JEV.rearme,
    ]
      .map(translateText)
      .join(" "),
  };
}
