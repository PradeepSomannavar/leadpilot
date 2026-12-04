import { organizationBrandingFromSettings } from "@/lib/branding/organizacao";

export interface RemetenteDaOrganizacao {
  readonly fromName: string | null;
  readonly replyTo: string | null;
}

export const SEM_REMETENTE_DA_ORGANIZACAO: RemetenteDaOrganizacao = {
  fromName: null,
  replyTo: null,
};

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function textOrNullValue(value: string | null | undefined): string | null {
  const clean = (value ?? "").trim();
  return clean.length > 0 ? clean : null;
}

export function remetenteDaOrganizacaoDeSettings(settings: unknown): RemetenteDaOrganizacao {
  const brand = organizationBrandingFromSettings(settings);
  if (!brand) return SEM_REMETENTE_DA_ORGANIZACAO;
  const replyTo = textOrNullValue(brand.email_reply_to);
  return {
    fromName: textOrNullValue(brand.email_from_name),
    replyTo: replyTo && ADDRESS.test(replyTo) ? replyTo : null,
  };
}
