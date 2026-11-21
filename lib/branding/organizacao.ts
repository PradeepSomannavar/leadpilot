/** A marca da ORGANIZAÇÃO — de onde ela sai do jsonb e como a pilha é montada. */

import { REGUA_DO_PRODUTO } from "./regua-do-produto";
import {
  camadaDaInstalacao,
  camadaDaOrganizacao,
  camadaDoAmbiente,
  resolverMarca,
  type LinhaDaInstalacao,
  type MarcaDaOrganizacao,
  type MarcaResolvida,
} from "./resolve";

/** O que o `.env` tem a dizer sobre marca — a mesma forma que `lib/env` expõe. */
export type AmbienteDaMarca = {
  APP_NAME?: string;
  APP_LOGO_URL?: string;
  APP_ACCENT_HEX?: string;
};

function texto(valor: unknown): string | null {
  return typeof valor === "string" ? valor : null;
}

/** Lê `settings.branding` sem confiar em nada. */
export function marcaDaOrganizacaoDeSettings(settings: unknown): MarcaDaOrganizacao | null {
  if (typeof settings !== "object" || settings === null || Array.isArray(settings)) return null;
  const bruto = (settings as Record<string, unknown>).branding;
  if (typeof bruto !== "object" || bruto === null || Array.isArray(bruto)) return null;
  const envelope = bruto as Record<string, unknown>;
  return {
    app_name: texto(envelope.app_name),
    accent_hex: texto(envelope.accent_hex),
    // A segunda semente (#2482), pelo MESMO tratamento dos campos do par:
    ...(texto(envelope.accent_dark_hex) ? { accent_dark_hex: texto(envelope.accent_dark_hex) } : {}),
    // Caminho no bucket, nunca URL — quem grava é `fn_definir_logo_da_organizacao`
    // (migration 0158), que assevera o prefixo contra o `organization_id` DENTRO …
    logo_path: texto(envelope.logo_path),
    ...(texto(envelope.logo_dark_path) ? { logo_dark_path: texto(envelope.logo_dark_path) } : {}),
    // O remetente da AUTOMAÇÃO (#3287, fatia 1) — as duas chaves que a tela de
    // marca grava ao lado do nome e da cor.
    ...(texto(envelope.email_from_name) ? { email_from_name: texto(envelope.email_from_name) } : {}),
    ...(texto(envelope.email_reply_to) ? { email_reply_to: texto(envelope.email_reply_to) } : {}),
  };
}

/** A pilha inteira: ORGANIZAÇÃO acima, instalação no meio, `.env` embaixo. */
export function resolverMarcaDaOrganizacao(
  settings: unknown,
  linha: LinhaDaInstalacao | null,
  ambiente: AmbienteDaMarca,
): MarcaResolvida {
  return resolverMarca(
    [
      camadaDaOrganizacao(marcaDaOrganizacaoDeSettings(settings)),
      camadaDaInstalacao(linha),
      camadaDoAmbiente(ambiente),
    ],
    REGUA_DO_PRODUTO,
  );
}
