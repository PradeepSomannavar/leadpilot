/** A PROJEÇÃO — o que o Conversador pode ver (spec 16 §4). */
import { detectarVazamentoInterno } from '../guardrails/vazamento-interno';
import type { LeadContext } from '../edge/crm/get-lead-context';
import { rotuloDoRemetente } from '@/lib/messaging/remetente-de-grupo';

/** QUANDO a projeção arma — e a regra se justifica sozinha. */
export function turnoProjeta(toolNamesDoCatalogo: readonly string[]): boolean {
  return toolNamesDoCatalogo.length === 0;
}

/** Uma mensagem como o Conversador a lê — sem endereço interno de nada. */
export interface MensagemProjetada {
  de: 'cliente' | 'nós';
  texto: string;
  quando: string;
  /** marcador legível quando houve mídia ("[imagem]"); nunca o caminho dela. */
  anexo?: string;
  /**
   * #2729 — quem escreveu, num GRUPO. Nome e telefone FICAM: são dados da pessoa
   * e é a allowlist que os deixa passar (a linha é "dado da pessoa fica"). …
   */
  quem?: string;
}

/** O contexto como o Conversador o lê. Tudo o que não está aqui, ele não vê. */
export interface ContextoProjetado {
  contato: {
    nome: string | null;
    telefone: string | null;
    email: string | null;
    marcadores: string[];
  };
  ultima_decisao_humana: { sobre: string; decisao: 'aprovada' | 'recusada'; quando: string } | null;
  /**
   * N7: `LeadContext.last_proposal` já chegava resolvido, mas a allowlist não o
   * repassava — nenhum turno via o campo, então um agente sem a ferramenta de …
   */
  ultima_proposta: { numero_e_ano: string | null; status: string; motivo_recusa: string | null } | null;
  mensagens: MensagemProjetada[];
}

const ROTULO_STATUS_PROPOSTA: Record<string, string> = {
  rascunho: 'draft, not sent yet',
  enviada: 'sent, waiting for a reply',
  aceita: 'accepted by the customer',
  recusada: 'declined by the customer',
  vencida: 'expired without a reply',
  substituida: 'replaced by a newer version',
  cancelada: 'cancelada',
};

/**
 * `is_blocked` NÃO entra, e não é esquecimento: quando ele é `true` o turno sequer
 * chega ao modelo (o gate `stop` barra antes), então o campo só poderia informar o …
 */
export function projetarContexto(ctx: LeadContext): ContextoProjetado {
  return {
    contato: {
      nome: ctx.contact.name,
      telefone: ctx.contact.phone,
      email: ctx.contact.email,
      marcadores: ctx.contact.tags,
    },
    ultima_decisao_humana:
      ctx.last_human_decision === null
        ? null
        : {
            sobre: ctx.last_human_decision.action,
            // 'approved'/'dismissed' são o vocabulário do banco. O que o
            // Conversador precisa saber é se pode ou não retomar aquilo.
            decisao: ctx.last_human_decision.decision === 'approved' ? 'aprovada' : 'recusada',
            quando: ctx.last_human_decision.at,
          },
    ultima_proposta:
      ctx.last_proposal == null
        ? null
        : {
            numero_e_ano:
              ctx.last_proposal.numero != null && ctx.last_proposal.ano != null
                ? `${ctx.last_proposal.numero}/${ctx.last_proposal.ano}`
                : null,
            status: ROTULO_STATUS_PROPOSTA[ctx.last_proposal.status] ?? ctx.last_proposal.status,
            motivo_recusa: ctx.last_proposal.decision_reason,
          },
    mensagens: ctx.messages.map((m) => {
      const base: MensagemProjetada = {
        // 'inbound'/'outbound' é vocabulário de sistema e já apareceu parafraseado
        // em resposta de modelo. Quem fala com uma pessoa pensa "ela disse" / "eu disse".
        de: m.direction === 'inbound' ? 'cliente' : 'nós',
        // O corpo passa INTACTO — e isto é decisão, não omissão. A tradução de
        // erro é calibrada para texto que o SISTEMA produziu;
        texto: m.body,
        quando: m.sent_at,
      };
      // O caminho de storage é endereço interno; o TIPO é informação útil ("ela
      // mandou uma imagem"). Fica o segundo, sai o primeiro.
      const comAnexo =
        m.type !== undefined && m.type !== null && m.type !== 'text'
          ? { ...base, anexo: `[${m.type}]` }
          : base;
      return m.sender === undefined ? comAnexo : { ...comAnexo, quem: rotuloDoRemetente(m.sender) };
    }),
  };
}

/** Erro cru → consequência que a pessoa entende. */
const TRADUCAO_DE_ERRO: ReadonlyArray<{ quando: RegExp; vira: string }> = [
  {
    // O vazamento medido, literal (RELATORIO da medição, cenário 7).
    quando: /unsafe_url|https_required/i,
    vira: 'the address set for this integration doesn\'t use a secure connection',
  },
  {
    quando: /\brole\b.*insufficient|insufficient.*\brole\b|forbidden|not_authorized|unauthorized/i,
    vira: 'this change needs a person with more permission than I have here',
  },
  { quando: /not_found|does_not_exist|no_rows/i, vira: 'I couldn\'t find that record' },
  { quando: /timeout|timed_out|econnrefused|unavailable/i, vira: 'the system didn\'t respond in time' },
  { quando: /rate_limit|too_many_requests/i, vira: 'there were too many attempts in a short time' },
];

/**
 * Traduz um texto de erro. Se nenhuma regra casa E o texto carrega vocabulário
 * interno, devolve uma frase neutra em vez do texto — **falhar fechado**:
 */
export function traduzirErroCru(texto: string): string {
  for (const regra of TRADUCAO_DE_ERRO) {
    if (regra.quando.test(texto)) return regra.vira;
  }
  return detectarVazamentoInterno(texto).achou ? 'I couldn\'t complete that check' : texto;
}

/** Projeta o RETORNO de uma ferramenta, recursivamente. */
export function projetarRetornoDeTool(valor: unknown, chavePai?: string): unknown {
  // A tradução só alcança texto que é ERRO — e a restrição custou um bug para ser
  // entendida.
  if (typeof valor === 'string') {
    return chavePai !== undefined && chaveDeErro(chavePai) ? traduzirErroCru(valor) : valor;
  }
  if (Array.isArray(valor)) return valor.map((v) => projetarRetornoDeTool(v, chavePai));
  if (valor !== null && typeof valor === 'object') {
    const saida: Record<string, unknown> = {};
    for (const [chave, v] of Object.entries(valor as Record<string, unknown>)) {
      if (chaveDeIdentificador(chave)) continue;
      saida[chave] = projetarRetornoDeTool(v, chave);
    }
    return saida;
  }
  return valor;
}

/**
 * Onde a tradução pode agir. Lista fechada e curta de propósito: cada nome aqui é
 * um campo que o SISTEMA preenche, nunca o tenant.
 */
function chaveDeErro(chave: string): boolean {
  return /^(erro|error|message|mensagem|code|codigo|reason|motivo|detail|detalhe)$/i.test(chave);
}

/**
 * `ok`/`error`/`code` NÃO entram aqui de propósito: são a estrutura pela qual o
 * runtime ensina o modelo a se corrigir, e removê-las cegaria o loop de erro que …
 */
function chaveDeIdentificador(chave: string): boolean {
  return /^id$|_id$|_ids$|_path$|_url$|^uuid$/i.test(chave);
}
