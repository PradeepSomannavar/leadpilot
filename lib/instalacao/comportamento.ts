/** O comportamento desta INSTALAÇÃO: o banco manda, o `.env` é o piso. */

import { logger } from "@/lib/logger";

/** O vocabulário é o do motor (`ChaveDeOrcamento`), reusado e não traduzido. */
export type ChaveDeOrcamentoDaInstalacao = "on" | "avisar" | "off";

/** Idem: `inject`/`veto` são os modos do portão de disclosure do motor. */
export type DivulgacaoDePagamento = "inject" | "veto";

export interface ComportamentoDaInstalacao {
  readonly orcamento_de_ia: ChaveDeOrcamentoDaInstalacao;
  readonly exigir_assinatura_no_webhook: boolean;
  readonly divulgacao_de_pagamento: DivulgacaoDePagamento;
  readonly promessa_semantica: boolean;
}

const CHAVES_DE_ORCAMENTO: readonly ChaveDeOrcamentoDaInstalacao[] = ["on", "avisar", "off"];
const DIVULGACOES: readonly DivulgacaoDePagamento[] = ["inject", "veto"];

/**
 * Curto: são decisões de operação, e o custo de uma leitura a mais é
 * irrelevante perto de a tela demorar a refletir uma escolha de quem …
 */
const TTL_MS = 30_000;

type Memoria = { readonly valor: ComportamentoDaInstalacao; readonly expiraEm: number };

declare global {
  var __comportamentoDaInstalacao: Memoria | undefined;
  /** O último valor LIDO COM SUCESSO. Sobrevive à expiração do memo. */
  var __ultimoComportamentoConhecido: ComportamentoDaInstalacao | undefined;
  /** Sobe a cada escrita; impede leitura em voo de reinstalar valor pré-escrita. */
  var __geracaoDoComportamento: number | undefined;
}

/** Chamada por quem ESCREVE o comportamento pela tela. */
export function invalidarComportamento(): void {
  globalThis.__geracaoDoComportamento = (globalThis.__geracaoDoComportamento ?? 0) + 1;
  globalThis.__comportamentoDaInstalacao = undefined;
}

/** Só para os testes: devolve o processo ao estado de quem nunca leu nada. */
export function esquecerComportamento(): void {
  globalThis.__comportamentoDaInstalacao = undefined;
  globalThis.__ultimoComportamentoConhecido = undefined;
  globalThis.__geracaoDoComportamento = undefined;
}

/** O que vale AGORA neste processo, ou `null` quando nada foi lido ainda. */
export function comportamentoEmVigor(): ComportamentoDaInstalacao | null {
  return (
    globalThis.__comportamentoDaInstalacao?.valor ??
    globalThis.__ultimoComportamentoConhecido ??
    null
  );
}

/**
 * A linha crua → o comportamento. Cada campo que não passa no vocabulário cai
 * no PISO daquele campo, e não no default do produto:
 */
export function interpretarLinha(
  linha: unknown,
  piso: ComportamentoDaInstalacao,
): ComportamentoDaInstalacao {
  if (linha === null || typeof linha !== "object") return piso;
  const bruto = linha as Record<string, unknown>;

  const chave = bruto.orcamento_de_ia;
  const divulgacao = bruto.divulgacao_de_pagamento;
  const exigir = bruto.exigir_assinatura_no_webhook;
  const promessa = bruto.promessa_semantica;

  return {
    orcamento_de_ia: ehChaveDeOrcamento(chave) ? chave : piso.orcamento_de_ia,
    exigir_assinatura_no_webhook:
      typeof exigir === "boolean" ? exigir : piso.exigir_assinatura_no_webhook,
    divulgacao_de_pagamento: ehDivulgacao(divulgacao) ? divulgacao : piso.divulgacao_de_pagamento,
    promessa_semantica: typeof promessa === "boolean" ? promessa : piso.promessa_semantica,
  };
}

export function ehChaveDeOrcamento(valor: unknown): valor is ChaveDeOrcamentoDaInstalacao {
  return typeof valor === "string" && CHAVES_DE_ORCAMENTO.includes(valor as never);
}

export function ehDivulgacao(valor: unknown): valor is DivulgacaoDePagamento {
  return typeof valor === "string" && DIVULGACOES.includes(valor as never);
}

/**
 * Lê o comportamento e o instala no processo. `ler` devolve a LINHA CRUA (`null`
 * = não há linha, que é resposta, não falha) e pode lançar — quem lança é o …
 */
export async function carregarComportamento(
  ler: () => Promise<unknown>,
  piso: ComportamentoDaInstalacao,
): Promise<ComportamentoDaInstalacao> {
  const memoria = globalThis.__comportamentoDaInstalacao;
  if (memoria && memoria.expiraEm > Date.now()) return memoria.valor;

  // Lida ANTES do await e conferida depois: sem isto, uma leitura em voo que
  // entrou antes de `invalidarComportamento()` volta com o valor PRÉ-ESCRITA e …
  const geracao = globalThis.__geracaoDoComportamento ?? 0;

  let lida: unknown;
  try {
    lida = await ler();
  } catch (erro) {
    avisarUmaVez("leitura|excecao", {
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return globalThis.__ultimoComportamentoConhecido ?? piso;
  }

  // Sem linha = instalação que nunca abriu a tela. É uma resposta COM SUCESSO,
  // e é por isso que ela vira o "último conhecido":
  const valor = lida === null || lida === undefined ? piso : interpretarLinha(lida, piso);
  globalThis.__ultimoComportamentoConhecido = valor;

  if ((globalThis.__geracaoDoComportamento ?? 0) === geracao) {
    globalThis.__comportamentoDaInstalacao = { valor, expiraEm: Date.now() + TTL_MS };
  }
  return valor;
}

const avisado = new Set<string>();

function avisarUmaVez(chave: string, contexto: Record<string, unknown>): void {
  if (avisado.has(chave)) return;
  avisado.add(chave);
  logger.warn(
    "comportamento da instalação: não deu para ler do banco; vale o último valor conhecido",
    contexto,
  );
}

/* ── Os leitores. Cada um recebe o PISO de quem lê. ─────────────────────────── */

/** Kill switch do orçamento: lido a CADA chamada de modelo. */
export function chaveDeOrcamentoDaInstalacao(
  piso: ChaveDeOrcamentoDaInstalacao,
): ChaveDeOrcamentoDaInstalacao {
  return comportamentoEmVigor()?.orcamento_de_ia ?? piso;
}

/** Portão do webhook do canal: lido a cada entrega. */
export function exigirAssinaturaNoWebhookDaInstalacao(piso: boolean): boolean {
  return comportamentoEmVigor()?.exigir_assinatura_no_webhook ?? piso;
}

/** Modo do portão de disclosure do motor: lido nos knobs do turno. */
export function modoDeDivulgacaoDaInstalacao(piso: DivulgacaoDePagamento): DivulgacaoDePagamento {
  return comportamentoEmVigor()?.divulgacao_de_pagamento ?? piso;
}

/** Camada semântica de promessa na cadeia de envio. */
export function promessaSemanticaDaInstalacao(piso: boolean): boolean {
  return comportamentoEmVigor()?.promessa_semantica ?? piso;
}
