/**
 * Classificação inicial do lead — roda UMA vez, na ingestão do webhook, antes
 * de qualquer humano ou IA conversar com o lead. Três saídas possíveis:
 */
import { CONFIG_CLASSIFICACAO_INICIAL } from "@/lib/leads/config-classificacao-inicial";

export type ClasseInicial = "A" | "B" | "C" | "D" | "nao_avaliado";
export type ResultadoClassificacaoInicial =
  | { status: "desqualificado"; motivo: MotivoDesqualificacao }
  | { status: "revisao_humana"; motivo: MotivoRevisaoHumana }
  | { status: "classificado"; classe: ClasseInicial; percentual: number | null };

export type MotivoDesqualificacao = "contato_invalido" | "sem_consentimento";
export type MotivoRevisaoHumana = "conflito_de_identidade" | "spam_suspeito" | "incoerencia_investimento";

export interface EntradaClassificacaoInicial {
  customFields: Record<string, unknown>;
  /** `null` = telefone ausente ou não normalizável (ver `normalizePhoneBR`). */
  phoneNormalizado: string | null;
  consentGranted: boolean;
  /**
   * O formulário CHEGOU A PERGUNTAR? `false` quando o mapeador não achou a
   * pergunta de autorização (`detectedVia === "not_found"`).
   */
  consentPerguntado: boolean;
  /**
   * Presente só quando o contato foi casado com um JÁ EXISTENTE (mesmo
   * telefone ou mesmo e-mail) — necessário pra checar conflito de identidade. …
   */
  contatoExistente: { name: string | null } | null;
  /** Nome que ESTE envio trouxe (`mapped.name`). */
  nomeDoEnvio: string | null;
}

/** Frases exatas já usadas pelas respostas guardadas que sinalizam falta de capacidade agora. */
const FRASES_SEM_CAPACIDADE = new Set(["i can't invest yet", "ainda não posso investir"]);

function normalizaTexto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null;
}

/**
 * Os 2 motivos EXATOS de desqualificação — os únicos que são bloqueio
 * TÉCNICO/LEGAL real (não dá pra mandar WhatsApp sem telefone válido;
 */
export function avaliarDesqualificacao(input: EntradaClassificacaoInicial): MotivoDesqualificacao | null {
  if (!input.phoneNormalizado) return "contato_invalido";
  // A recusa desqualifica; a AUSÊNCIA DA PERGUNTA, não. Ver `consentPerguntado`.
  if (input.consentPerguntado && !input.consentGranted) return "sem_consentimento";
  return null;
}

const AFIRMACOES_URL = /https?:\/\/|www\./i;
const SEQUENCIA_DE_DIGITOS_LONGA = /\d{8,}/;
const CARACTERE_REPETIDO = /(.)\1{4,}/;
const MARCADORES_DE_TESTE = new Set(["teste", "test", "asdf", "spam", "xxx", "aaaa", "qwerty", "n/a", "-"]);

/** Nome que não parece nome: só dígito, e-mail/URL, caractere repetido, ou um marcador conhecido de teste/spam. */
function nomePareceSpam(nome: string | null): boolean {
  if (!nome) return false;
  const n = nome.trim();
  if (!n) return false;
  const nLower = n.toLowerCase();
  if (MARCADORES_DE_TESTE.has(nLower)) return true;
  if (/^\d+$/.test(n)) return true;
  if (n.includes("@") || AFIRMACOES_URL.test(n)) return true;
  if (CARACTERE_REPETIDO.test(n)) return true;
  return false;
}

/** Campo de texto livre com URL ou sequência de dígitos longa (telefone/WhatsApp embutido) — divulgação, não resposta. */
function textoLivrePareceSpam(texto: unknown): boolean {
  if (typeof texto !== "string" || !texto.trim()) return false;
  return AFIRMACOES_URL.test(texto) || SEQUENCIA_DE_DIGITOS_LONGA.test(texto);
}

/**
 * Extrai o MAIOR valor em reais mencionado num texto de faixa do Respondi
 * ("De R$ 4 mil a R$ 7 mil por mês" → 7000;
 */
function extraiValorMaximoBRL(texto: unknown): number | null {
  if (typeof texto !== "string") return null;
  const matches = [...texto.matchAll(/(\d+(?:[.,]\d+)?)\s*mil/gi)];
  if (!matches.length) return null;
  const valores = matches.map((m) => Number(m[1]!.replace(",", ".")) * 1000);
  return Math.max(...valores);
}

/**
 * Os 3 sinais de revisão humana — NENHUM deles bloqueia envio automático.
 * São pedido de olho humano, não gate:
 */
export function avaliarRevisaoHumana(input: EntradaClassificacaoInicial): MotivoRevisaoHumana | null {
  const nomeExistente = normalizaTexto(input.contatoExistente?.name);
  const nomeNovo = normalizaTexto(input.nomeDoEnvio);
  if (input.contatoExistente && nomeExistente && nomeNovo && nomeExistente !== nomeNovo) {
    return "conflito_de_identidade";
  }

  if (
    nomePareceSpam(input.nomeDoEnvio) ||
    textoLivrePareceSpam(input.customFields.company_name) ||
    textoLivrePareceSpam(input.customFields.commercial_challenge)
  ) {
    return "spam_suspeito";
  }

  const investeHoje = extraiValorMaximoBRL(input.customFields.current_marketing_investment);
  const faixaViavel = extraiValorMaximoBRL(input.customFields.viable_investment_range);
  if (investeHoje !== null && faixaViavel !== null && investeHoje > faixaViavel) {
    return "incoerencia_investimento";
  }

  return null;
}

function bandaDoPercentual(percentual: number): "A" | "B" | "C" {
  const { bandas } = CONFIG_CLASSIFICACAO_INICIAL;
  if (percentual >= bandas.A.min) return "A";
  if (percentual >= bandas.B.min) return "B";
  return "C";
}

export function classificarLeadInicial(input: EntradaClassificacaoInicial): ResultadoClassificacaoInicial {
  const motivoDesqualificacao = avaliarDesqualificacao(input);
  if (motivoDesqualificacao) return { status: "desqualificado", motivo: motivoDesqualificacao };

  const motivoRevisao = avaliarRevisaoHumana(input);
  if (motivoRevisao) return { status: "revisao_humana", motivo: motivoRevisao };

  const bruto = Number(input.customFields.respondi_score);
  if (!Number.isFinite(bruto)) {
    // Sem pontuação suficiente pra avaliar — nunca uma classe adivinhada.
    return { status: "classificado", classe: "nao_avaliado", percentual: null };
  }
  // Arredondado a 2 casas: divisão seguida de multiplicação por 100 gera
  // ruído de ponto flutuante (55/100*100 = 55.00000000000001) mesmo quando o …
  const bruta = Math.max(0, Math.min(100, (bruto / CONFIG_CLASSIFICACAO_INICIAL.maxScoreConhecido) * 100));
  const percentual = Math.round(bruta * 100) / 100;

  // D via sinal FORTE e direto do respondente — não um corte de R$ inventado.
  const faixaViavel = normalizaTexto(input.customFields.viable_investment_range);
  if (faixaViavel && FRASES_SEM_CAPACIDADE.has(faixaViavel)) {
    return { status: "classificado", classe: "D", percentual };
  }

  // D via piso do critério COMBINADO (o score do Respondi já pesa orçamento
  // como uma das ~15 perguntas do caminho condicional — sem desconto extra).
  if (percentual === 0) {
    return { status: "classificado", classe: "D", percentual };
  }

  return { status: "classificado", classe: bandaDoPercentual(percentual), percentual };
}
