/**
 * O catálogo de módulos instaláveis (ADR-0002, D3).
 *
 * Não há uma segunda lista para divergir da real: `fn_modulo_instalar` só aceita um slug cuja
 * `fn_<slug>_provisionar()` EXISTE no banco (`to_regprocedure`), e é essa checagem que decide
 * de verdade. Este array é só a vitrine — nome e descrição para a tela do administrador da
 * instalação escolher o que instalar. Um módulo aqui sem provisionadora no banco falharia com
 * `extension_module_unknown` ao tentar instalar, nunca silenciosamente.
 */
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
    // #1907 item 4 — sem esta linha `service.ts:84` recusava o slug fora do
    // catálogo (`extension_module_unknown`) e não havia como instalar a
    // comanda em lugar nenhum: as telas e as rotas ficariam mortas para
    // sempre, mesmo com a provisionadora pronta.
    slug: "financeiro",
    // As cinco tabelas da comanda nascem SÓ onde o módulo é instalado (ADR-0002
    // D2/D3). O texto abaixo é o que quem administra lê em `/admin/modulos`.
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
    // #3611: volta ao catálogo junto com a tela de gestão (#3636) — antes dela,
    // instalar daria uma tabela que ninguém conseguia abrir.
    slug: "ouvidoria",
    nome: "Ombudsman",
    descricao:
      "Record of submissions (complaints, reports, compliments, suggestions) with their own protocol number, readable only by administrators and without a card in the pipeline. Anyone who doesn't install the module doesn't load the table.",
  },
];

export function moduloDoCatalogo(slug: string): ModuloCatalogo | undefined {
  return CATALOGO_DE_MODULOS.find((m) => m.slug === slug);
}
