/** Marca da instalação — nome e logo configuráveis pelo `.env`, SEM rebuild. */

export const DEFAULT_APP_NAME = "DeskcommCRM";

export type Branding = {
  /** Nome exibido na interface e nos títulos de página. */
  name: string;
  /** URL do logo, ou `null` quando a marca deve aparecer como texto. */
  logoUrl: string | null;
  /** Arte opcional preparada para o tema escuro; ausente preserva o logo padrão. */
  logoDarkUrl?: string | null;
  /** Primeira letra do nome — usada onde só cabe um caractere (sidebar recolhida). */
  initial: string;
};

/**
 * Resolve a marca a partir dos valores crus. Função pura: recebe a fonte, não a
 * procura — assim o mesmo resolvedor serve servidor, navegador e teste.
 */
export function resolveBranding(
  name: string | undefined | null,
  logoUrl: string | undefined | null,
): Branding {
  const resolvedName = (name ?? "").trim() || DEFAULT_APP_NAME;
  const resolvedLogo = (logoUrl ?? "").trim();
  return {
    name: resolvedName,
    logoUrl: resolvedLogo.length > 0 ? resolvedLogo : null,
    // Spread em vez de [0]: nome começando com emoji ou acento composto quebraria
    // no meio do code point e renderizaria caractere inválido.
    initial: ([...resolvedName][0] ?? DEFAULT_APP_NAME[0]!).toUpperCase(),
  };
}

/** A marca da instalação — **SOMENTE em componente de servidor.** */
/**
 * A marca em vigor é a do PRODUTO — e é só então que o símbolo e o logotipo
 * de `lib/branding/desenho.ts` podem aparecer.
 */
export function marcaEhADoProduto(marca: Pick<Branding, "name" | "logoUrl">): boolean {
  return marca.logoUrl === null && marca.name === DEFAULT_APP_NAME;
}

export function branding(): Branding {
  if (typeof window !== "undefined") {
    const runtime = window.__PUBLIC_ENV__;
    return resolveBranding(runtime?.APP_NAME, runtime?.APP_LOGO_URL);
  }
  return resolveBranding(process.env.APP_NAME, process.env.APP_LOGO_URL);
}
