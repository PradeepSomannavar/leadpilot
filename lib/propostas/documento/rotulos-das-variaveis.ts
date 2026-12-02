
export const ROTULO_DA_VARIAVEL: Readonly<Record<string, string>> = Object.freeze({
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


export interface CampoDoFunilParaRotulo {
  key: string;
  label: string;
  type?: string;

  escopo?: string;
}


export const CHAVES_FIXAS_DO_NEGOCIO: ReadonlySet<string> = new Set([
  "titulo",
  "etapa",
  "responsavel_nome",
  "responsavel_telefone",
]);


export function rotulosDoNegocio(
  fields: readonly CampoDoFunilParaRotulo[],
): Record<string, string> {
  const output: Record<string, string> = {
    "lead.titulo": ROTULO_DA_VARIAVEL["lead.titulo"]!,
    "lead.etapa": ROTULO_DA_VARIAVEL["lead.etapa"]!,
    "lead.responsavel_nome": ROTULO_DA_VARIAVEL["lead.responsavel_nome"]!,
    "lead.responsavel_telefone": ROTULO_DA_VARIAVEL["lead.responsavel_telefone"]!,
  };
  for (const field of fields) {
    if (field.escopo === "contato") continue;
    if (field.type === "file") continue;
    if (CHAVES_FIXAS_DO_NEGOCIO.has(field.key)) continue;
    output[`lead.${field.key}`] = field.label;
  }
  return output;
}


export function rotuloDaVariavel(path: string, extras?: Readonly<Record<string, string>>): string {
  if (Object.hasOwn(ROTULO_DA_VARIAVEL, path)) return ROTULO_DA_VARIAVEL[path]!;
  if (extras && Object.hasOwn(extras, path)) return extras[path]!;
  const last = path.split(".").pop() ?? path;
  const text = last.replace(/_/g, " ").trim();
  return text.length === 0 ? path : text.charAt(0).toUpperCase() + text.slice(1);
}

export type OndePreencher = "briefing" | "campo_prazo" | "itens" | "contato" | "negocio" | "sistema";


export function ondePreencher(path: string): OndePreencher {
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
