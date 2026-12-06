
export const VARIABLE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  "approval.date": "Approval date",
  "client.company": "Client's company",
  "client.company_or_name": "Client's company or name",
  "client.name": "Client's name",
  "commercial_terms.validity_days": "Proposal validity (days)",
  "excluded.list": "What's not included",
  "included.list": "What's included",
  "investment.total_formatted": "Total investment",
  "lead.etapa": "Deal stage",
  "lead.responsavel_nome": "Deal owner",
  "lead.responsavel_telefone": "Owner's WhatsApp",
  "lead.titulo": "Deal title",
  "project.business_context": "Business context",
  "project.description": "Solution description",
  "project.name": "Project name",
  "project.objective": "Project goal",
  "project.primary_conversion_action": "Main conversion action",
  "schedule.estimated_days": "Deadline (business days)",
  "scope.actions": "Automation actions",
  "scope.admin_features": "Administrative resources",
  "scope.assumptions": "Assumptions",
  "scope.content.client_provided_list": "Materials provided by the client",
  "scope.content.initial_population": "Initial property listing setup",
  "scope.content.provider_provided_list": "Content produced by the vendor",
  "scope.features_conversion_list": "Conversion elements",
  "scope.features_list": "Features",
  "scope.integrations_list": "Integrations",
  "scope.pages_list": "Page list",
  "scope.payment_methods": "Payment methods",
  "scope.product_catalog_fields": "Product catalog fields",
  "scope.property_filters": "Property search filters",
  "scope.services_list": "Services offered",
  "scope.shipping_rules": "Delivery and shipping rules",
  "scope.triggers": "Automation triggers",
  "scope.user_roles": "User profiles",
  "scope.workflow": "Main automation flow",
  "scope.workflows": "Main flows",
});


export interface PipelineFieldForLabel {
  key: string;
  label: string;
  type?: string;

  escopo?: string;
}


export const FIXED_DEAL_KEYS: ReadonlySet<string> = new Set([
  "titulo",
  "etapa",
  "responsavel_nome",
  "responsavel_telefone",
]);


export function dealLabels(
  fields: readonly PipelineFieldForLabel[],
): Record<string, string> {
  const output: Record<string, string> = {
    "lead.titulo": VARIABLE_LABEL["lead.titulo"]!,
    "lead.etapa": VARIABLE_LABEL["lead.etapa"]!,
    "lead.responsavel_nome": VARIABLE_LABEL["lead.responsavel_nome"]!,
    "lead.responsavel_telefone": VARIABLE_LABEL["lead.responsavel_telefone"]!,
  };
  for (const field of fields) {
    if (field.escopo === "contato") continue;
    if (field.type === "file") continue;
    if (FIXED_DEAL_KEYS.has(field.key)) continue;
    output[`lead.${field.key}`] = field.label;
  }
  return output;
}


export function variableLabel(path: string, extras?: Readonly<Record<string, string>>): string {
  if (Object.hasOwn(VARIABLE_LABEL, path)) return VARIABLE_LABEL[path]!;
  if (extras && Object.hasOwn(extras, path)) return extras[path]!;
  const last = path.split(".").pop() ?? path;
  const text = last.replace(/_/g, " ").trim();
  return text.length === 0 ? path : text.charAt(0).toUpperCase() + text.slice(1);
}

export type FillLocation = "briefing" | "campo_prazo" | "itens" | "contato" | "negocio" | "sistema";


export function fillLocation(path: string): FillLocation {
  if (path === "schedule.estimated_days") return "campo_prazo";
  if (path === "investment" || path.startsWith("investment.")) return "itens";
  if (path === "client.name" || path === "client.company_or_name") return "contato";
  if (path === "lead" || path.startsWith("lead.")) return "negocio";
  if (
    path === "numero" ||
    path === "commercial_terms.validity_days" ||
    path === "approval" ||
    path.startsWith("approval.")
  ) {
    return "sistema";
  }
  return "briefing";
}
