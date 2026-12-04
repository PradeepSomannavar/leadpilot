
export interface ModuloCatalogo {
  slug: string;
  nome: string;
  descricao: string;
}

export const CATALOGO_DE_MODULOS: readonly ModuloCatalogo[] = [
  {
    slug: "cadencias",
    nome: "Email sequences",
    descricao: "Email sequences per deal, sent through the installation, with unsubscribe and open tracking only with consent. Contributed by Marcelo (@lmarceloc), PR #1738.",
  },
  {
    slug: "honorarios",
    nome: "Fees (legal practice)",
    descricao:
      "Fee contract (flat, contingency or mixed) and the installment schedule, linked to the core's cash flow. For law firms that bill by case.",
  },
  {


    slug: "financeiro",


    nome: "Service orders",
    descricao:
      "The service tab: items, payment method, commissions and loyalty. The cash register stays in the system even without this module. Every installation older than this version keeps Tabs turned on.",
  },
  {
    slug: "lista_de_espera",
    nome: "Calendar waitlist",
    descricao:
      "When a time slot opens, the spot is offered to one person at a time, among those who agreed to be notified. Each company chooses the offer deadlines before turning it on.",
  },
  {


    slug: "ouvidoria",
    nome: "Ombudsman",
    descricao:
      "Record of submissions (complaints, reports, compliments, suggestions) with their own protocol number, readable only by administrators and without a card in the pipeline. Anyone who doesn't install the module doesn't load the table.",
  },
];

export function moduloDoCatalogo(slug: string): ModuloCatalogo | undefined {
  return CATALOGO_DE_MODULOS.find((m) => m.slug === slug);
}
