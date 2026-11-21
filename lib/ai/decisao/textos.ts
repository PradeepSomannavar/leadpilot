/** O QUE O JEV DIZ A QUEM OPERA — IA › Execuções e a Central de avisos. */
import type { MotivoComRede, MotivoDaAusencia } from "./cliente";
import { TAREFA_DO_CLIMA } from "./tarefas";

export function codigoDoErroDoJev<M extends MotivoDaAusencia>(motivo: M): `jev_${M}` {
  return `jev_${motivo}`;
}

/**
 * Os motivos em que nada saiu para a rede. Só viram linha na cobertura do
 * roteador decidindo (`./roteador.ts`) — a IA de sempre escolheu no lugar de um …
 */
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

/**
 * O "por que este modelo" das linhas de FALHA do Jev em Execuções. São duas, e
 * a frase da origem ("O Jev decidiu.", "O Jev observou…") seria falsa nas duas:
 */
export const JEV_FALHOU_SEM_RESERVA =
  "Jev was on and didn't respond, and there was no other AI to measure in its place.";
export const JEV_FALHOU_AO_LADO =
  "Jev didn't respond, and nothing depended solely on it: what counted was what your regular AI decided or, without it, the previous rule.";
/**
 * A linha de erro do Jev no roteador DECIDINDO, quando a IA de sempre cobriu
 * (origem `reserva_do_jev`, `./roteador.ts`):
 */
export const JEV_FALHOU_E_A_IA_COBRIU = "Jev decides this task and didn't respond: your regular AI decided in its place.";

/**
 * O que o diálogo de exclusão diz sobre a chave que o Jev usa — frase a frase,
 * cada uma traduzida sozinha (`avisoAoExcluirAChaveDoJev`).
 */
export const AO_EXCLUIR_A_CHAVE_DO_JEV = {
  outraChave: "Jev uses this key. Without it, it switches to its other key that already passed the test.",
  usada: "Jev uses this key. Without it, Jev turns off and the tasks in “Used in” stop.",
  nenhumaTarefa: "Jev is on, but none of its tasks use this key right now. Without it, Jev turns off.",
  climaComIa: "The conversation's mood goes back to being measured only by your main AI.",
  climaSemIa: "The conversation's mood stops being measured: no one on the team gets called when a client gets upset.",
} as const;

/**
 * O aviso, a partir das tarefas que a chave SERVE agora — as mesmas do "Usada
 * em" (`app/app/ai/credentials/page.tsx`, por rótulo).
 */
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

/**
 * O aviso da Central, para falha que não passa sozinha (`exigeAcao`) e, sem IA
 * de linguagem, para a que deveria passar e não passou.
 */
export const AVISO_DO_JEV = {
  titulo: "Jev stopped working",
  comReserva: "In the meantime, your regular AI measures the mood in its place.",
  semReserva:
    "In the meantime, the mood isn't being measured: no one on the team gets called when a client gets upset.",
  /**
   * A falha que costuma passar sozinha e não passou, sem IA de linguagem para
   * medir no lugar dele: sem esta frase, o clima ficava parado sem nada na tela.
   */
  quedaSustentada:
    "There have already been several failures in a row. The system keeps trying on its own; if it continues like this, check your TypeSafe account to see if Jev's service is up.",
  rearme: "This alert closes itself once Jev goes back to measuring.",
} as const;

/** Títulos que este aviso já teve. Continuam na busca de `./aviso.ts`: */
export const TITULOS_ANTIGOS_DO_AVISO_DO_JEV: readonly string[] = ["Jev stopped measuring the mood of conversations"];

export function avisoDoJevNaCentral(
  motivo: MotivoComRede,
  temReserva: boolean,
  traduzirTexto: (texto: string) => string,
  quedaSustentada = false,
): { title: string; body: string } {
  return {
    title: traduzirTexto(AVISO_DO_JEV.titulo),
    body: [
      O_QUE_FAZER_DO_JEV[codigoDoErroDoJev(motivo)],
      temReserva ? AVISO_DO_JEV.comReserva : AVISO_DO_JEV.semReserva,
      ...(quedaSustentada ? [AVISO_DO_JEV.quedaSustentada] : []),
      AVISO_DO_JEV.rearme,
    ]
      .map(traduzirTexto)
      .join(" "),
  };
}
