import { chaveDoProvedor } from "@/lib/cobranca/configuracao";
import { env } from "@/lib/env";

import { criarAdaptadorAsaas, modoDaChaveAsaas } from "./asaas";
import { baseDeTesteDaCobranca } from "./base-de-teste";
import type { AdaptadorDeCobranca, Modo, ProvedorDeCobranca } from "./contrato";
import { criarAdaptadorStripe, marcaDaInstalacao, modoDaChaveStripe } from "./stripe";

export interface OpcoesDoAdaptador {
  fetch?: typeof fetch;
  chave?: () => Promise<string | null>;
}

export function adaptador(id: ProvedorDeCobranca, options: OpcoesDoAdaptador = {}): AdaptadorDeCobranca {
  const test = baseDeTesteDaCobranca();
  const common = {
    lerChave: options.chave ?? (() => chaveDoProvedor(id)),
    fetch: options.fetch,
    marca: marcaDaInstalacao(env.NEXT_PUBLIC_APP_URL ?? ""),
  };
  switch (id) {
    case "stripe":
      return criarAdaptadorStripe({ ...common, baseUrl: test === null ? undefined : `${test}/v1` });
    case "asaas":
      return criarAdaptadorAsaas({ ...common, baseUrl: test === null ? undefined : `${test}/v3` });
  }
}

export async function modoDoProvedor(id: ProvedorDeCobranca): Promise<Modo | null> {
  const key = await chaveDoProvedor(id);
  if (key === null) return null;
  return id === "stripe" ? modoDaChaveStripe(key) : modoDaChaveAsaas(key);
}
