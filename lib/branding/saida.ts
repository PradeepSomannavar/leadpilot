/** A marca nas saídas SEM DOM — e-mail, autenticador, remetente, suporte. */

import { DEFAULT_APP_NAME } from "@/lib/branding";
import { env } from "@/lib/env";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { melhorFrenteSobre } from "./contraste";
import { marcaDaInstalacao } from "./instalacao";
import { resolverMarcaDaOrganizacao } from "./organizacao";
import { stop } from "./rampa";
import { REGUA_DO_PRODUTO } from "./regua-do-produto";
import { camadaDaInstalacao, camadaDoAmbiente, resolverMarca } from "./resolve";

export type MarcaDeSaida = {
  readonly nome: string;
  /**
   * `null` = não há logo configurado, e quem renderiza NÃO desenha nada no
   * lugar.
   */
  readonly logoUrl: string | null;
  readonly logoDarkUrl?: string | null;
  /** `#hex` sempre — o formato que cliente de e-mail e @react-pdf entendem. */
  readonly accent: string;
  /** Preto ou branco, já com o piso de contraste aplicado. */
  readonly accentFg: string;
  /** De qual camada veio cada campo. `padrao` = ninguém configurou. */
  readonly origens: { readonly nome: string; readonly cor: string };
};

/** O accent do tema CLARO do produto — LIDO da régua, nunca redigitado. */
const ACCENT_DO_PRODUTO = stop(
  REGUA_DO_PRODUTO.rampaDoProduto,
  REGUA_DO_PRODUTO.claro.indices.accent,
);

/** Os neutros do tema claro, para o texto que NÃO é o botão. */
export const NEUTROS_DE_SAIDA = {
  /** Corpo do texto. */
  texto: stop(REGUA_DO_PRODUTO.claro.neutros, 9),
  /** Rodapé, legenda, aviso — o que não é a mensagem principal. */
  suave: stop(REGUA_DO_PRODUTO.claro.neutros, 5),
  /** Fundo da página do e-mail. */
  fundo: stop(REGUA_DO_PRODUTO.claro.neutros, 0),
  /** Régua e borda. */
  linha: stop(REGUA_DO_PRODUTO.claro.neutros, 2),
} as const;

/** O que sobra quando nada pôde ser lido. Uma instalação funcionando. */
function padraoDoProduto(): MarcaDeSaida {
  return {
    nome: DEFAULT_APP_NAME,
    logoUrl: null,
    accent: ACCENT_DO_PRODUTO,
    accentFg: melhorFrenteSobre(ACCENT_DO_PRODUTO),
    origens: { nome: "padrao", cor: "padrao" },
  };
}

/**
 * Avisos já registrados neste processo — mesmo desenho de `instalacao.ts:223`.
 * Sem isto, um banco fora do ar encheria o log com uma linha por e-mail.
 */
const avisosRegistrados = new Set<string>();

function avisarUmaVez(chave: string, mensagem: string, contexto: Record<string, unknown>): void {
  if (avisosRegistrados.has(chave)) return;
  avisosRegistrados.add(chave);
  logger.warn(mensagem, contexto);
}

/**
 * O `settings` da organização, cru. `null` = "não deu para ler" E TAMBÉM
 * "a organização não fala de marca" — as duas descem para a camada de baixo …
 */
async function settingsDaOrganizacao(organizationId: string): Promise<unknown> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) {
    avisarUmaVez(
      `organizacao|${error.code ?? "?"}`,
      "output branding: couldn't read the organization's branding; the installation's applies",
      { codigo: error.code, detalhe: error.message },
    );
    return null;
  }
  return data?.settings ?? null;
}

/** A marca que vai numa saída sem DOM. */
export async function marcaDaSaida(
  organizationId: string | null,
  opcoes: { semMemo?: boolean } = {},
): Promise<MarcaDeSaida> {
  try {
    const linha = await marcaDaInstalacao({ semMemo: opcoes.semMemo });
    const marca =
      organizationId === null
        ? resolverMarca([camadaDaInstalacao(linha), camadaDoAmbiente(env)], REGUA_DO_PRODUTO)
        : resolverMarcaDaOrganizacao(await settingsDaOrganizacao(organizationId), linha, env);

    // `claro`, sempre — ver o cabeçalho. `derivada` é `null` quando a semente
    // não pinta (cor acromática, papel só de identidade, hex recusado):
    const derivada = marca.cor?.derivada ?? null;
    const accent = derivada?.claro.accent ?? ACCENT_DO_PRODUTO;

    return {
      nome: marca.name,
      logoUrl: marca.logoUrl,
      ...(marca.logoDarkUrl ? { logoDarkUrl: marca.logoDarkUrl } : {}),
      accent,
      // Nunca `#ffffff` fixo: `melhorFrenteSobre` (`contraste.ts:79`) já
      // decide preto ou branco pelo contraste real.
      accentFg: derivada?.claro.accentFg ?? melhorFrenteSobre(accent),
      origens: {
        nome: marca.origens.nome,
        // Sem derivação a cor EXIBIDA é a do produto, mesmo que alguma camada
        // tenha declarado uma semente.
        cor: derivada ? marca.origens.cor : "padrao",
      },
    };
  } catch (erro) {
    avisarUmaVez("resolucao|excecao", "output branding: resolution failed; the product default applies", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return padraoDoProduto();
  }
}

/** O e-mail de suporte que a instalação mostra ao cliente final. */
export async function emailDeSuporte(): Promise<string> {
  const { valor } = await valorDaInstalacao("SUPPORT_EMAIL");
  return (valor ?? "").trim();
}
