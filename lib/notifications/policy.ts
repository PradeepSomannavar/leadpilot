/** A LINHA VEIO DO ACERVO IMPORTADO? (issue #3427) */
export function veioDoHistoricoImportado(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  const marca = (metadata as Record<string, unknown>).historico_importado;
  return marca === "true" || marca === true;
}

export function shouldNotifyInbound(input: {
  direction?: string | null;
  conversationId?: string | null;
  openConversationId?: string | null;
  tabFocused: boolean;
  tipo?: unknown;
  /** `messages.metadata` da linha do realtime; a marca do acervo cala o aviso. */
  metadata?: unknown;
}): boolean {
  if (input.tipo === "reassinado") return false;
  if (input.direction !== "inbound") return false;
  if (!input.conversationId) return false;
  if (veioDoHistoricoImportado(input.metadata)) return false;
  if (input.tabFocused && input.openConversationId === input.conversationId) return false;
  return true;
}
