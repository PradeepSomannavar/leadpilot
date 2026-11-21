/** A CAIXA DE MENSAGEM BLOQUEADA ATÉ ALGUÉM ASSUMIR (#3012). */
export function composerBloqueadoAteAssumir(entrada: {
  /** A opção da ORGANIZAÇÃO está ligada? Ausente/`false` = desligada. */
  ligada: boolean | undefined;
  /** `conversations.assigned_to_user_id` — `null` é fila, sem dono. */
  donoDaConversa: string | null;
  /** Quem está na tela (`user.id`). */
  atendenteId: string | null;
  /** Vínculo ativo lido da rota de participantes, nunca inferido de poder ler. */
  participanteAtivo?: boolean;
}): boolean {
  if (!entrada.ligada) return false;
  // Sem identificação não há como dizer "você é o dono" — e travar quem nem
  // sabe quem é seria pior que liberar.
  if (!entrada.atendenteId) return false;
  if (entrada.participanteAtivo) return false;
  return entrada.donoDaConversa !== entrada.atendenteId;
}
