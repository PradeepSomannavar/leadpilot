/** O REMETENTE DA AUTOMAÇÃO POR ORGANIZAÇÃO (#3287, fatia 1). */
import { marcaDaOrganizacaoDeSettings } from "@/lib/branding/organizacao";

export interface RemetenteDaOrganizacao {
  /** `null` = a organização não configurou um nome de exibição. */
  readonly fromName: string | null;
  /** `null` = sem "responder para" utilizável. */
  readonly replyTo: string | null;
}

/** O que sai quando a organização não configurou nada — o comportamento de hoje. */
export const SEM_REMETENTE_DA_ORGANIZACAO: RemetenteDaOrganizacao = {
  fromName: null,
  replyTo: null,
};

/**
 * O piso de "cara de endereço" — o mesmo regex de `EMAIL` em
 * `lib/automation/actions/send-email.ts`.
 */
const ENDERECO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function textoOuNulo(valor: string | null | undefined): string | null {
  const limpo = (valor ?? "").trim();
  return limpo.length > 0 ? limpo : null;
}

/** Os dois campos a partir do `organizations.settings` CRU. */
export function remetenteDaOrganizacaoDeSettings(settings: unknown): RemetenteDaOrganizacao {
  const marca = marcaDaOrganizacaoDeSettings(settings);
  if (!marca) return SEM_REMETENTE_DA_ORGANIZACAO;
  const replyTo = textoOuNulo(marca.email_reply_to);
  return {
    fromName: textoOuNulo(marca.email_from_name),
    replyTo: replyTo && ENDERECO.test(replyTo) ? replyTo : null,
  };
}
