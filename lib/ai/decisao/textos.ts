/**
 * O QUE O JEV DIZ A QUEM OPERA — IA › Execuções e a Central de avisos.
 *
 * Quem lê é o dono do negócio. Cada frase diz o que aconteceu e o que dá para
 * fazer, sem código de status nem nome de campo. As frases chegam à tela por
 * `t(variável)`, então o espanhol é cobrado por `./textos.test.ts`.
 *
 * Os códigos têm prefixo `jev_` porque moram na MESMA coluna
 * (`llm_calls.error_code`) que os da IA de sempre, e `provedor_indisponivel` já
 * existe lá com outra frase ("troque de provedor nesse ponto") — conselho que
 * não serve ao Jev, que não se escolhe por ponto.
 */
import type { MotivoComRede, MotivoDaAusencia } from "./cliente";
import { TAREFA_DO_CLIMA } from "./tarefas";

export function codigoDoErroDoJev<M extends MotivoDaAusencia>(motivo: M): `jev_${M}` {
  return `jev_${motivo}`;
}

/**
 * Os motivos em que nada saiu para a rede. Só viram linha na cobertura do
 * roteador decidindo (`./roteador.ts`) — a IA de sempre escolheu no lugar de um
 * Jev que nem foi perguntado — e nunca são a "Última falha" do cartão: não são
 * falha nova, e a que abriu o disjuntor é a que diz o que fazer.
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
 *
 *  - origem `jev`: o clima, quando ninguém mediu — a falha tem consequência;
 *  - origem `jev_observacao`: uma tarefa do turno (a manipulação, o roteador —
 *    `./pool.ts`). A falha que pede ação vira linha para a "Última falha" do
 *    cartão, mas nada dependia só do Jev: a IA de sempre decidiu (observando,
 *    ou decidindo como reserva do roteador), ou, sem ela, a regra de antes
 *    (R2). A tela não pode afirmar consequência nenhuma — nem que ele "só
 *    opina": no roteador, decidindo, ele decide. Nem que houve atendimento: a
 *    tela "Testar classificação" do roteador grava a mesma linha, e um clique
 *    de teste não atende ninguém.
 */
export const JEV_FALHOU_SEM_RESERVA =
  "Jev was on and didn't respond, and there was no other AI to measure in its place.";
export const JEV_FALHOU_AO_LADO =
  "Jev didn't respond, and nothing depended solely on it: what counted was what your regular AI decided or, without it, the previous rule.";
/**
 * A linha de erro do Jev no roteador DECIDINDO, quando a IA de sempre cobriu
 * (origem `reserva_do_jev`, `./roteador.ts`): a falha teve consequência — a
 * escolha do agente foi a dela, e não a dele.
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
 * em" (`app/app/ai/credentials/page.tsx`, por rótulo). Antes ele olhava só a
 * chave e a IA principal: com o clima pausado, afirmava que "o clima deixa de
 * ser medido", um efeito que já valia, e dizia "O Jev usa esta chave" com o
 * "Usada em" vazio. Sobrando outra chave apta, o Jev não desliga.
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
 * de linguagem, para a que deveria passar e não passou. O título é FIXO porque
 * é a chave do dedupe (`./aviso.ts`): uma chave recusada vira UM aviso, não um
 * por mensagem do dia. E é do Jev, não do clima: a chave recusada para toda
 * tarefa dele de uma vez.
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

/**
 * Títulos que este aviso já teve. Continuam na busca de `./aviso.ts`: o aviso
 * aberto com um deles numa instalação que atualizou é o MESMO aviso — é
 * atualizado para o título de agora e se fecha quando o Jev volta. Só cresce.
 */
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
