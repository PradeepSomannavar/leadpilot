"use client";

/**
 * A marca da INSTALAÇÃO como um client component pode lê-la — por PROP do
 * servidor, e não por uma fonte que só o navegador enxerga.
 */

import { createContext, useContext, type ReactNode } from "react";

import { resolveBranding, type Branding } from "@/lib/branding";

/** O padrão do produto — o que aparece quando ninguém configurou marca nenhuma. */
const PADRAO_DO_PRODUTO: Branding = resolveBranding(undefined, undefined);

const MarcaDaInstalacao = createContext<Branding>(PADRAO_DO_PRODUTO);

export function MarcaDaInstalacaoProvider({
  marca,
  children,
}: {
  /** A marca já resolvida pelo servidor (banco acima, `.env` embaixo). */
  readonly marca: Branding;
  readonly children: ReactNode;
}) {
  return <MarcaDaInstalacao.Provider value={marca}>{children}</MarcaDaInstalacao.Provider>;
}

/** A marca da instalação num componente `"use client"`. */
export function useMarcaDaInstalacao(): Branding {
  return useContext(MarcaDaInstalacao);
}
