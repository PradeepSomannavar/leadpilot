/**
 * O nome de cada `{{variável}}` para uma pessoa ler, e onde ela se preenche.
 *
 * A tela e a trava de envio falavam em `project.objective`; quem revisa uma
 * proposta não sabe o que é isso. O teste ao lado VARRE os modelos da
 * plataforma e reprova variável nova sem nome — a lista não envelhece calada.
 */
export const ROTULO_DA_VARIAVEL: Readonly<Record<string, string>> = Object.freeze({
  "approval.date": "Approval date",
  "client.company": "Client's company",
  "client.company_or_name": "Client's company or name",
  "client.name": "Client's name",
  "commercial_terms.validity_days": "Proposal validity (days)",
  "excluded.list": "What's not included",
  "included.list": "What's included",
  "investment.total_formatted": "Total investment",
  "lead.etapa": "Etapa do negócio",
  "lead.responsavel_nome": "Responsável pelo negócio",
  "lead.responsavel_telefone": "WhatsApp do responsável",
  "lead.titulo": "Título do negócio",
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

/**
 * O campo do funil no mínimo que um RÓTULO precisa — estrutural, para este
 * módulo continuar puro e leve o bastante para o editor de modelos (client
 * component) importar sem arrastar o schema do funil para o bundle.
 */
export interface CampoDoFunilParaRotulo {
  key: string;
  label: string;
  type?: string;
  /** Ausente é `negocio` — a mesma régua de `escopoDoCampo` (#2791). */
  escopo?: string;
}

/**
 * As variáveis FIXAS do negócio (`{{lead.titulo}}` e as outras três). Um campo
 * do funil com a mesma chave não as substitui (doc 343): `{{lead.titulo}}`
 * significa sempre o título do card, e o campo homônimo fica sem variável.
 */
export const CHAVES_FIXAS_DO_NEGOCIO: ReadonlySet<string> = new Set([
  "titulo",
  "etapa",
  "responsavel_nome",
  "responsavel_telefone",
]);

/**
 * As variáveis `{{lead.<chave>}}` com o nome que a EMPRESA deu ao campo (#4533).
 *
 * O modelo da proposta é escrito por quem vende, não por quem programou: sem
 * este mapa o editor mostra "Endereco do imovel" (o fallback de
 * `rotuloDaVariavel`), e quem escreve precisa decorar a chave do funil. Aqui o
 * rótulo é o mesmo que a pessoa vê no card.
 *
 * Campo do CONTATO fica de fora — o valor dele mora em `contacts.custom_fields`
 * e não existe em `{{lead.<chave>}}` —, e campo `file` também (o anexo mora em
 * `crm_lead_attachments`, nunca no jsonb). Campo homônimo de variável fixa
 * (`CHAVES_FIXAS_DO_NEGOCIO`) não troca o rótulo dela.
 */
export function rotulosDoNegocio(
  campos: readonly CampoDoFunilParaRotulo[],
): Record<string, string> {
  const saida: Record<string, string> = {
    "lead.titulo": ROTULO_DA_VARIAVEL["lead.titulo"]!,
    "lead.etapa": ROTULO_DA_VARIAVEL["lead.etapa"]!,
    "lead.responsavel_nome": ROTULO_DA_VARIAVEL["lead.responsavel_nome"]!,
    "lead.responsavel_telefone": ROTULO_DA_VARIAVEL["lead.responsavel_telefone"]!,
  };
  for (const campo of campos) {
    if (campo.escopo === "contato") continue;
    if (campo.type === "file") continue;
    if (CHAVES_FIXAS_DO_NEGOCIO.has(campo.key)) continue;
    saida[`lead.${campo.key}`] = campo.label;
  }
  return saida;
}

/**
 * O nome legível de uma variável. `extras` são os rótulos que só existem em
 * runtime — hoje, os campos do funil do negócio (`rotulosDoNegocio`).
 */
export function rotuloDaVariavel(caminho: string, extras?: Readonly<Record<string, string>>): string {
  if (Object.hasOwn(ROTULO_DA_VARIAVEL, caminho)) return ROTULO_DA_VARIAVEL[caminho]!;
  if (extras && Object.hasOwn(extras, caminho)) return extras[caminho]!;
  const ultimo = caminho.split(".").pop() ?? caminho;
  const texto = ultimo.replace(/_/g, " ").trim();
  return texto.length === 0 ? caminho : texto.charAt(0).toUpperCase() + texto.slice(1);
}

export type OndePreencher = "briefing" | "campo_prazo" | "itens" | "contato" | "negocio" | "sistema";

/**
 * `montarDadosDoDocumento` calcula `client.name`, `client.company_or_name`,
 * `investment`, `schedule` e `commercial_terms` de colunas gravadas; o resto
 * vem do `briefing_json`. Esta função é o espelho daquela, para a tela saber
 * se oferece um campo ou aponta para outro lugar.
 *
 * `lead.*` é `negocio`: o valor é do CARD (#4533) e não se digita na proposta —
 * oferecer uma caixa de texto ali gravaria em `briefing_json`, que o dataset
 * sobrescreve. Quem preenche é o funil.
 */
export function ondePreencher(caminho: string): OndePreencher {
  if (caminho === "schedule.estimated_days") return "campo_prazo";
  if (caminho === "investment" || caminho.startsWith("investment.")) return "itens";
  if (caminho === "client.name" || caminho === "client.company_or_name") return "contato";
  if (caminho === "lead" || caminho.startsWith("lead.")) return "negocio";
  if (
    caminho === "numero" ||
    caminho === "commercial_terms.validity_days" ||
    caminho === "approval" ||
    caminho.startsWith("approval.")
  ) {
    return "sistema";
  }
  return "briefing";
}
