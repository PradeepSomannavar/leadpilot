/** Catalogo agregado de tools MCP. */
import type { McpToolDefinition } from "../types";
import { TOOL_CATALOG, VALID_TOOL_IDS } from "./catalog";
import { crmSearchContacts, crmGetContact, crmProposeContactField } from "./contacts";
import {
  crmListConversations,
  crmGetConversation,
  crmGetConversationHistory,
  crmCreateConversationDraft,
} from "./conversations";
import {
  crmListLeads,
  crmGetLead,
  crmCreateLead,
  crmUpdateLead,
  crmMoveLeadStage,
  crmResumeLead,
  crmProposeLeadFieldsFromDocument,
} from "./leads";
import { crmGetPipelineForecast, crmListPipelines } from "./pipelines";
import { crmSendMaterial, crmSendWhatsappMessage } from "./messages";
import { crmPublishWhatsappStatus } from "./status";
import { crmStartConversationAndSend } from "./start-conversation";
import {
  crmAssignConversation,
  crmManageTags,
  crmGetQueueStatus,
  crmSetConversationSector,
} from "./governance";
import {
  crmListAvailableAttendants,
  crmListHumanCases,
  crmGetHumanCase,
  crmAddCaseNote,
  crmCloseHumanCase,
  crmResumeAiAttendance,
} from "./escalation";
import { crmRequestHumanHandoff } from "./handoff";
import {
  crmSearchKnowledge,
  crmListKnowledgeSources,
  crmListImprovementProposals,
  crmGetOrgMemory,
  crmSaveOrgMemory,
} from "./evolution";
import { crmListContactOrders, crmSearchProducts } from "./comercio";
import { crmGetProfessionalFeeContract, crmListProfessionalFeeInstallments } from "./honorarios";
import { crmDescribeExternalData, crmQueryExternalData } from "./external-data";
import { crmQueryRevenue } from "./external-recipes";
import { crmListPrivacyRequests } from "./privacidade";
import { crmGetProspectingSiteAudit } from "./prospecting-site";
import {
  crmArchiveStage,
  crmCreateStage,
  crmCreateWebhookSource,
  crmListAutomationRules,
  crmListAutomationRuns,
  crmListMessageTemplates,
  crmListStages,
  crmListTags,
  crmListTeamMembers,
  crmListWebhookSourceEvents,
  crmListWebhookSources,
  crmRenderMessageTemplate,
  crmSetAutomationRuleActive,
  crmSetWebhookSourceActive,
  crmUpdateStage,
} from "./operations";
import {
  crmBookAppointment,
  crmCancelAppointment,
  crmConfirmAppointment,
  crmFindAndBookAppointment,
  crmFindFreeSlots,
  crmListAppointments,
  crmListEventTypes,
  crmRescheduleAppointment,
  crmSetAppointmentOutcome,
} from "./appointment";
import {
  crmScheduleFollowup,
  crmEnrollFollowupFlow,
  crmCancelFollowup,
  crmListFollowups,
  crmListAtRiskLeads,
  crmCloseDemand,
  crmProposeReactivation,
} from "./retention";
import { crmDraftProposal, crmPrepareProposal } from "./proposals";

// Cast via `unknown` porque McpToolDefinition<TInput> nao e covariante
// em TInput (handler usa TInput em posicao contravariante).
export const allTools: ReadonlyArray<McpToolDefinition> = [
  // read
  crmListEventTypes,
  crmFindFreeSlots,
  crmListAppointments,
  crmSearchContacts,
  crmGetContact,
  crmProposeContactField,
  crmListConversations,
  crmGetConversation,
  crmGetConversationHistory,
  crmGetQueueStatus,
  crmListLeads,
  crmGetLead,
  crmListPipelines,
  crmGetPipelineForecast,
  crmSearchKnowledge,
  crmListKnowledgeSources,
  crmListImprovementProposals,
  crmGetOrgMemory,
  crmSaveOrgMemory,
  crmListContactOrders,
  crmSearchProducts,
  crmGetProfessionalFeeContract,
  crmListProfessionalFeeInstallments,
  crmPrepareProposal,
  crmDescribeExternalData,
  crmQueryExternalData,
  crmQueryRevenue,
  crmListPrivacyRequests,
  crmGetProspectingSiteAudit,
  // read — organizar a operação (W4)
  crmListStages,
  crmListTags,
  crmListMessageTemplates,
  crmRenderMessageTemplate,
  crmListWebhookSources,
  crmListWebhookSourceEvents,
  crmListAutomationRules,
  crmListAutomationRuns,
  crmListTeamMembers,
  crmListFollowups,
  crmListAtRiskLeads,
  crmListAvailableAttendants,
  crmListHumanCases,
  crmGetHumanCase,
  // write A que consulta E marca numa chamada só vem primeiro:
  crmFindAndBookAppointment,
  crmBookAppointment,
  crmRescheduleAppointment,
  crmCancelAppointment,
  crmConfirmAppointment,
  crmSetAppointmentOutcome,
  crmCreateLead,
  crmUpdateLead,
  crmMoveLeadStage,
  crmResumeLead,
  crmProposeLeadFieldsFromDocument,
  crmSendWhatsappMessage,
  // #4129 — o material cadastrado da empresa, como documento. Serve ao wire
  // (API/MCP); no turno, o envio é da nativa `send_message` com `material_id`.
  crmSendMaterial,
  // Status não é mensagem: não tem destinatário nem conversa, e quem publica
  // escolhe um PÚBLICO.
  crmPublishWhatsappStatus,
  crmStartConversationAndSend,
  crmCreateConversationDraft,
  crmAssignConversation,
  crmManageTags,
  // #3881 — a triagem da IA escolhe a FILA da conversa (módulo `setores`).
  crmSetConversationSector,
  // write — organizar a operação (W4)
  crmCreateStage,
  crmUpdateStage,
  crmArchiveStage,
  crmCreateWebhookSource,
  crmSetWebhookSourceActive,
  crmSetAutomationRuleActive,
  crmScheduleFollowup,
  crmEnrollFollowupFlow,
  crmCancelFollowup,
  crmCloseDemand,
  crmProposeReactivation,
  crmAddCaseNote,
  crmCloseHumanCase,
  crmResumeAiAttendance,
  crmDraftProposal,
  crmRequestHumanHandoff,
] as unknown as ReadonlyArray<McpToolDefinition>;

// Sanity: catalogo estatico (importavel por client) deve cobrir 1:1 os handlers.
// Erro em dev se alguem adicionar handler sem atualizar catalog.ts.
if (process.env.NODE_ENV !== "production") {
  const handlerNames = new Set(allTools.map((t) => t.name));
  const catalogNames = new Set(TOOL_CATALOG.map((t) => t.name));
  for (const n of handlerNames) {
    if (!catalogNames.has(n)) {
      throw new Error(`mcp/tools: handler "${n}" ausente em lib/mcp/tools/catalog.ts`);
    }
  }
  for (const n of catalogNames) {
    if (!handlerNames.has(n)) {
      throw new Error(`mcp/tools: catalog "${n}" without a matching handler`);
    }
  }
}

export { VALID_TOOL_IDS };

export function getToolByName(name: string): McpToolDefinition | undefined {
  return allTools.find((t) => t.name === name);
}
