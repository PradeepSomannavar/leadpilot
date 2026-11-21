/** Quando uma capacidade SAI do Conversador (spec 16, passo 6). */
import { catalogEntry } from '@/lib/mcp/tools/catalogo';
import { PREFIXO_TOOL_ID_MCP_EXTERNO, lerToolIdRemoto } from '@/lib/mcp/servidor-externo/ids';

/** Ferramenta nativa do Conversador → as do catálogo que fazem a mesma coisa. */
export const EQUIVALENTE_NO_OPERADOR: Readonly<Record<string, readonly string[]>> = {
  update_lead_state: ['crm_move_lead_stage', 'crm_update_lead'],
  schedule_followup: ['crm_schedule_followup'],
};

/**
 * Ferramentas do CATÁLOGO que servem para cuidar da operação, não para conversar
 * com um cliente.
 */
export const CAPACIDADES_DE_OPERACAO: readonly string[] = [
  'crm_list_webhook_sources',
  'crm_list_webhook_source_events',
  'crm_list_automation_rules',
  'crm_list_automation_runs',
  'crm_set_automation_rule_active',
  'crm_list_team_members',
  'crm_list_message_templates',
];

/** As ferramentas de CATÁLOGO que saem do Conversador neste turno. */
export function catalogoEntregueAoOperador(input: {
  operadorLigado: boolean;
  ferramentasDoOperador: readonly string[];
  ferramentasDoConversador: readonly string[];
}): string[] {
  if (!input.operadorLigado) return [];
  const doOperador = new Set(input.ferramentasDoOperador);
  return input.ferramentasDoConversador.filter(
    (t) => CAPACIDADES_DE_OPERACAO.includes(t) && doOperador.has(t),
  );
}

/** As ferramentas nativas que o Conversador PERDE neste turno. */
export function capacidadesEntreguesAoOperador(input: {
  operadorLigado: boolean;
  ferramentasDoOperador: readonly string[];
}): string[] {
  if (!input.operadorLigado) return [];
  const doOperador = new Set(input.ferramentasDoOperador);
  return Object.entries(EQUIVALENTE_NO_OPERADOR)
    .filter(([, equivalentes]) => equivalentes.some((e) => doOperador.has(e)))
    .map(([nativa]) => nativa);
}

/** Ferramentas que o Operador NUNCA recebe, marcadas ou não. */
export const FORA_DO_OPERADOR: readonly string[] = ['crm_draft_proposal', 'crm_preparar_proposta'];

/**
 * Retorno agendado: o catálogo os marca `atencao` ("agendar não fala com ninguém
 * agora"), mas cada um é a decisão de falar com o cliente DEPOIS — e o fluxo …
 */
const RETORNO_QUE_FALA_COM_O_CLIENTE: readonly string[] = [
  'crm_schedule_followup',
  'crm_enroll_followup_flow',
  // A agenda é a mesma decisão por outra porta: o compromisso marcado manda os
  // lembretes do tipo ao cliente (`lib/agenda/lembretes.ts`), e `appointment.*` …
  'crm_find_and_book_appointment',
  'crm_book_appointment',
  'crm_reschedule_appointment',
  'crm_confirm_appointment',
];

/** A ferramenta faz algo SAIR sem aprovação humana? Lê as marcas que já existem: */
export function saiSemAprovacao(id: string): boolean {
  if (id.startsWith(PREFIXO_TOOL_ID_MCP_EXTERNO)) return lerToolIdRemoto(id)?.leitura !== true;
  const entrada = catalogEntry(id);
  return (
    entrada === undefined ||
    entrada.risco === 'critico' ||
    RETORNO_QUE_FALA_COM_O_CLIENTE.includes(id)
  );
}

/**
 * A configuração com que a MÃO do Operador é montada: a lista dele
 * (`operator_tool_ids`) no lugar da do Conversador, sem o que é …
 */
export function maoDoOperador<
  T extends { operatorToolIds: readonly string[]; operationMode?: 'automatic' | 'assisted' },
>(cfg: T): T & { toolIds: string[]; proposalAiDraftEnabled: false } {
  const assistido = cfg.operationMode === 'assisted';
  return {
    ...cfg,
    toolIds: cfg.operatorToolIds.filter(
      (t) => !FORA_DO_OPERADOR.includes(t) && !(assistido && saiSemAprovacao(t)),
    ),
    proposalAiDraftEnabled: false,
  };
}
