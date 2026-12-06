
import { catalogEntry } from '@/lib/mcp/tools/catalogo';
import { EXTERNAL_MCP_TOOL_ID_PREFIX, readRemoteToolId } from '@/lib/mcp/servidor-externo/ids';


export const OPERATOR_EQUIVALENT: Readonly<Record<string, readonly string[]>> = {
  update_lead_state: ['crm_move_lead_stage', 'crm_update_lead'],
  schedule_followup: ['crm_schedule_followup'],
};


export const OPERATION_CAPABILITIES: readonly string[] = [
  'crm_list_webhook_sources',
  'crm_list_webhook_source_events',
  'crm_list_automation_rules',
  'crm_list_automation_runs',
  'crm_set_automation_rule_active',
  'crm_list_team_members',
  'crm_list_message_templates',
];


export function catalogDeliveredToOperator(input: {
  operadorLigado: boolean;
  ferramentasDoOperador: readonly string[];
  ferramentasDoConversador: readonly string[];
}): string[] {
  if (!input.operadorLigado) return [];
  const ofOperator = new Set(input.ferramentasDoOperador);
  return input.ferramentasDoConversador.filter(
    (t) => OPERATION_CAPABILITIES.includes(t) && ofOperator.has(t),
  );
}


export function capabilitiesDeliveredToOperator(input: {
  operadorLigado: boolean;
  ferramentasDoOperador: readonly string[];
}): string[] {
  if (!input.operadorLigado) return [];
  const ofOperatorLocal = new Set(input.ferramentasDoOperador);
  return Object.entries(OPERATOR_EQUIVALENT)
    .filter(([, equivalent]) => equivalent.some((e) => ofOperatorLocal.has(e)))
    .map(([native]) => native);
}


export const EXCLUDED_FROM_OPERATOR: readonly string[] = ['crm_draft_proposal', 'crm_preparar_proposta'];


const RETURN_THAT_SPEAKS_WITH_CUSTOMER: readonly string[] = [
  'crm_schedule_followup',
  'crm_enroll_followup_flow',


  'crm_find_and_book_appointment',
  'crm_book_appointment',
  'crm_reschedule_appointment',
  'crm_confirm_appointment',
];


export function canSendWithoutApproval(id: string): boolean {
  if (id.startsWith(EXTERNAL_MCP_TOOL_ID_PREFIX)) return readRemoteToolId(id)?.leitura !== true;
  const inputLocal = catalogEntry(id);
  return (
    inputLocal === undefined ||
    inputLocal.risco === 'critico' ||
    RETURN_THAT_SPEAKS_WITH_CUSTOMER.includes(id)
  );
}


export function operatorToolset<
  T extends { operatorToolIds: readonly string[]; operationMode?: 'automatic' | 'assisted' },
>(cfg: T): T & { toolIds: string[]; proposalAiDraftEnabled: false } {
  const assisted = cfg.operationMode === 'assisted';
  return {
    ...cfg,
    toolIds: cfg.operatorToolIds.filter(
      (t) => !EXCLUDED_FROM_OPERATOR.includes(t) && !(assisted && canSendWithoutApproval(t)),
    ),
    proposalAiDraftEnabled: false,
  };
}
