import { PAPEIS_HUMANOS, type Role } from "@/lib/auth/types";

/** O TEXTO RETIDO DE UMA MENSAGEM QUE O CONTATO APAGOU (#4500). */

/** A chave em `organizations.settings`. Nada além dela pertence a esta feature. */
export const CHAVE_DO_TEXTO_RETIDO = "texto_retido";

/** A prévia da conversa quando a última mensagem é uma apagada pelo contato. */
export const PREVIA_DA_APAGADA_PELO_CONTATO = "Message deleted by the contact";

/** O campo que o payload da thread usa para dizer "existe texto retido aqui". */
export const CAMPO_TEXTO_RETIDO = "texto_retido";

/**
 * Os perfis que o administrador pode marcar na tela — a mesma lista de papéis
 * humanos que a Equipe usa (`PAPEIS_HUMANOS`), e não uma segunda lista manual …
 */
export const PERFIS_AUTORIZAVEIS: readonly Role[] = PAPEIS_HUMANOS;

/**
 * Os perfis autorizados daquela organização. Ausente, `null`, formato errado ou
 * papel desconhecido → lista VAZIA (ou só os valores válidos que sobraram).
 */
export function perfisDoTextoRetido(settings: unknown): Role[] {
  if (!settings || typeof settings !== "object") return [];
  const bloco = (settings as Record<string, unknown>)[CHAVE_DO_TEXTO_RETIDO];
  if (!bloco || typeof bloco !== "object") return [];
  const perfis = (bloco as Record<string, unknown>).perfis;
  if (!Array.isArray(perfis)) return [];

  const validos: Role[] = [];
  for (const item of perfis) {
    if (typeof item !== "string") continue;
    // `PAPEIS_HUMANOS.includes` com o tipo estreito: um valor fora da lista
    // (inclusive `ai_operator`) não entra.
    const papel = PAPEIS_HUMANOS.find((p) => p === item);
    if (papel && !validos.includes(papel)) validos.push(papel);
  }
  return validos;
}

/** Este perfil, NESTA organização, pode ver o texto retido? */
export function podeVerTextoRetido(settings: unknown, role: string | null | undefined): boolean {
  if (!role) return false;
  return perfisDoTextoRetido(settings).some((perfil) => perfil === role);
}

/** O bloco novo de `settings`, pronto para gravar (merge feito pelo chamador). */
export function blocoDoTextoRetido(perfis: readonly Role[]): Record<string, unknown> {
  return { perfis: [...perfis] };
}

type MensagemMascaravel = {
  direction?: string | null;
  revoked_at?: string | null;
  body?: string | null;
  media_derived_text?: string | null;
};

/**
 * A MÁSCARA DO PAYLOAD: o corpo de uma mensagem apagada PELO CONTATO não sai da
 * leitura normal da thread.
 */
export function mascararTextoRetido<T extends MensagemMascaravel>(
  mensagem: T,
  portaLigada: boolean,
): T & { texto_retido?: boolean } {
  if (mensagem.revoked_at == null || mensagem.direction !== "inbound") return mensagem;

  const retido = portaLigada && Boolean(mensagem.body?.trim());
  const mascarada: T & { texto_retido?: boolean } = {
    ...mensagem,
    body: null,
    media_derived_text: null,
  };
  if (retido) mascarada[CAMPO_TEXTO_RETIDO] = true;
  return mascarada;
}
