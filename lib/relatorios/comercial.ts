
export interface NegocioBruto {
  id: string;
  status: string | null;
  value_cents: number | null;
  currency: string | null;
  contact_id: string | null;
  tags: string[] | null;
  closed_at: string | null;
}

export const LIMITE_DE_LINHAS = 10;

export interface ContatoDoRelatorio {
  id: string;
  display_name: string | null;
  name: string | null;
  phone_number: string | null;
}

export interface LinhaDeTag {
  tag: string;
  centavos: number;
  negocios: number;
}

export interface LinhaDeCliente {
  contact_id: string;
  centavos: number;
  negocios: number;
}

export interface ExcluidosDoRelatorio {
  outra_moeda: number;
  sem_data_de_ganho: number;
}

export interface RelatorioComercial {
  janela: {
    de: string;
    ate: string;
    tz: string;
    from: string;
    to: string;
  };
  padrao: boolean;
  moeda: string;
  negocios_ganhos: number;
  negocios_sem_valor: number;
  tags: LinhaDeTag[];
  total_etiquetagens: number;
  clientes: LinhaDeCliente[];
  negocios_sem_contato: number;
  excluidos: ExcluidosDoRelatorio;
  sem_dados: boolean;
  motivo: string | null;
  truncado: boolean;
  nota: string | null;
}

export interface RespostaDoRelatorioComercial extends RelatorioComercial {
  contatos: Record<string, ContatoDoRelatorio | null>;
}

function cents(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

function currencyOfDeal(deal: NegocioBruto, currencyOfOrganization: string): string {
  return deal.currency?.trim() || currencyOfOrganization;
}

function tagsOfDeal(tags: string[] | null): string[] {
  const seenItems = new Set<string>();
  for (const raw of tags ?? []) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim().toLowerCase();
    if (tag !== "") seenItems.add(tag);
  }
  return [...seenItems];
}

function insideOfWindow(closedAt: string | null, window: RelatorioComercial["janela"]): boolean {
  if (typeof closedAt !== "string" || closedAt === "") return false;
  const when = Date.parse(closedAt);
  const of = Date.parse(window.from);
  const until = Date.parse(window.to);
  if (!Number.isFinite(when) || !Number.isFinite(of) || !Number.isFinite(until)) return false;
  return when >= of && when < until;
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

interface Accumulated {
  centavos: number;
  negocios: number;
}

export function montarRelatorioComercial(entry: {
  negocios: readonly NegocioBruto[];
  moedaDaOrganizacao: string;
  janela: RelatorioComercial["janela"];
  padrao?: boolean;
  semDataDeGanho?: number;
  truncado?: boolean;
}): RelatorioComercial {
  const currencyLocal = entry.moedaDaOrganizacao;
  const byTag = new Map<string, Accumulated>();
  const byCustomer = new Map<string, Accumulated>();

  let dealsWon = 0;
  let dealsWithoutValue = 0;
  let dealsWithoutContact = 0;
  let totalTagAssignments = 0;
  let otherCurrency = 0;

  for (const dealLocal of entry.negocios) {
    if (dealLocal.status !== "won") continue;
    if (!insideOfWindow(dealLocal.closed_at, entry.janela)) continue;

    if (currencyOfDeal(dealLocal, currencyLocal) !== currencyLocal) {
      otherCurrency += 1;
      continue;
    }

    dealsWon += 1;
    const valueLocal = cents(dealLocal.value_cents);
    if (dealLocal.value_cents === null || dealLocal.value_cents === undefined) {
      dealsWithoutValue += 1;
    }

    for (const tag of tagsOfDeal(dealLocal.tags)) {
      const current = byTag.get(tag) ?? { centavos: 0, negocios: 0 };
      current.centavos += valueLocal;
      current.negocios += 1;
      byTag.set(tag, current);
      totalTagAssignments += 1;
    }

    if (!dealLocal.contact_id) {
      dealsWithoutContact += 1;
      continue;
    }
    const customer = byCustomer.get(dealLocal.contact_id) ?? { centavos: 0, negocios: 0 };
    customer.centavos += valueLocal;
    customer.negocios += 1;
    byCustomer.set(dealLocal.contact_id, customer);
  }

  const tags: LinhaDeTag[] = [...byTag.entries()]
    .map(([tag, account]) => ({ tag, centavos: account.centavos, negocios: account.negocios }))
    .sort(
      (a, b) =>
        b.centavos - a.centavos || b.negocios - a.negocios || compareText(a.tag, b.tag),
    )
    .slice(0, LIMITE_DE_LINHAS);

  const customers: LinhaDeCliente[] = [...byCustomer.entries()]
    .map(([contact_id, accountLocal]) => ({
      contact_id,
      centavos: accountLocal.centavos,
      negocios: accountLocal.negocios,
    }))
    .sort(
      (a, b) =>
        b.centavos - a.centavos ||
        b.negocios - a.negocios ||
        compareText(a.contact_id, b.contact_id),
    )
    .slice(0, LIMITE_DE_LINHAS);

  const truncated = entry.truncado === true;
  const withoutData = dealsWon === 0 && otherCurrency === 0;

  return {
    janela: entry.janela,
    padrao: entry.padrao === true,
    moeda: currencyLocal,
    negocios_ganhos: dealsWon,
    negocios_sem_valor: dealsWithoutValue,
    tags,
    total_etiquetagens: totalTagAssignments,
    clientes: customers,
    negocios_sem_contato: dealsWithoutContact,
    excluidos: {
      outra_moeda: otherCurrency,
      sem_data_de_ganho: Math.max(0, Math.round(entry.semDataDeGanho ?? 0)),
    },
    sem_dados: withoutData,
    motivo: withoutData ? "nenhum_negocio_ganho_no_periodo" : null,
    truncado: truncated,
    nota: noteOfReport({
    truncado: truncated,
      negociosGanhos: dealsWon,
      negociosSemValor: dealsWithoutValue,
      outraMoeda: otherCurrency,
    }),
  };
}

function noteOfReport(entryLocal: {
  truncado: boolean;
  negociosGanhos: number;
  negociosSemValor: number;
  outraMoeda: number;
}): string | null {
  const parts: string[] = [];
  if (entryLocal.truncado) {
    parts.push(
      "Reading stopped at the page cap: the numbers are a floor, not the period's total.",
    );
  }
  if (entryLocal.negociosSemValor > 0) {
    parts.push(
      `${entryLocal.negociosSemValor} deal(s) won in the period without an amount filled in add up to 0.00 — it isn't a zero sale, it's a missing amount.`,
    );
  }
  if (entryLocal.outraMoeda > 0) {
    parts.push(
      `${entryLocal.outraMoeda} deal(s) won in another currency were left out: the rankings add up in the company's currency and don't convert.`,
    );
  }
  return parts.length === 0 ? null : parts.join(" ");
}
