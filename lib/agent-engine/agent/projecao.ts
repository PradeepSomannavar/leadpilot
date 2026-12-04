
import { detectarVazamentoInterno } from '../guardrails/vazamento-interno';
import type { LeadContext } from '../edge/crm/get-lead-context';
import { rotuloDoRemetente } from '@/lib/messaging/remetente-de-grupo';


export function turnoProjeta(toolNamesOfCatalog: readonly string[]): boolean {
  return toolNamesOfCatalog.length === 0;
}


export interface MensagemProjetada {
  de: 'cliente' | 'nós';
  texto: string;
  quando: string;

  anexo?: string;

  /**
   * #2729 — quem escreveu, num GRUPO. Nome e telefone FICAM: são dados da pessoa
   * e é a allowlist que os deixa passar (a linha é "dado da pessoa fica"). …
   */
  quem?: string;
}


export interface ContextoProjetado {
  contato: {
    nome: string | null;
    telefone: string | null;
    email: string | null;
    marcadores: string[];
  };
  ultima_decisao_humana: { sobre: string; decisao: 'aprovada' | 'recusada'; quando: string } | null;

  ultima_proposta: { numero_e_ano: string | null; status: string; motivo_recusa: string | null } | null;
  mensagens: MensagemProjetada[];
}

const LABEL_STATUS_PROPOSAL: Record<string, string> = {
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
            status: LABEL_STATUS_PROPOSAL[ctx.last_proposal.status] ?? ctx.last_proposal.status,
            motivo_recusa: ctx.last_proposal.decision_reason,
          },
    mensagens: ctx.messages.map((m) => {
      const base: MensagemProjetada = {
        // 'inbound'/'outbound' é vocabulário de sistema e já apareceu parafraseado

        de: m.direction === 'inbound' ? 'cliente' : 'nós',


        texto: m.body,
        quando: m.sent_at,
      };


      const withAttachment =
        m.type !== undefined && m.type !== null && m.type !== 'text'
          ? { ...base, anexo: `[${m.type}]` }
          : base;
      return m.sender === undefined ? withAttachment : { ...withAttachment, quem: rotuloDoRemetente(m.sender) };
    }),
  };
}


const TRANSLATION_OF_ERROR: ReadonlyArray<{ quando: RegExp; vira: string }> = [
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


export function traduzirErroCru(texto: string): string {
  for (const rule of TRANSLATION_OF_ERROR) {
    if (rule.quando.test(texto)) return rule.vira;
  }
  return detectarVazamentoInterno(texto).achou ? 'I couldn\'t complete that check' : texto;
}


export function projetarRetornoDeTool(value: unknown, keyParent?: string): unknown {
  // A tradução só alcança texto que é ERRO — e a restrição custou um bug para ser

  if (typeof value === 'string') {
    return keyParent !== undefined && keyOfError(keyParent) ? traduzirErroCru(value) : value;
  }
  if (Array.isArray(value)) return value.map((v) => projetarRetornoDeTool(v, keyParent));
  if (value !== null && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (keyOfIdentifier(key)) continue;
      output[key] = projetarRetornoDeTool(v, key);
    }
    return output;
  }
  return value;
}


function keyOfError(keyLocal: string): boolean {
  return /^(erro|error|message|mensagem|code|codigo|reason|motivo|detail|detalhe)$/i.test(keyLocal);
}


function keyOfIdentifier(keyLocal2: string): boolean {
  return /^id$|_id$|_ids$|_path$|_url$|^uuid$/i.test(keyLocal2);
}
