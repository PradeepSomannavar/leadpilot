/**
 * OS DOIS RANKINGS DE NEGÓCIOS GANHOS — etiquetas que mais vendem e clientes que
 * mais compram, mostrados dentro da tela de Faturamento (#4280;
 */

/** A linha do negócio como a rota a lê — nada além do que a conta precisa. */
export interface NegocioBruto {
  id: string;
  /** `won`, `lost` ou `open` — a conta rejeita tudo que não é `won`. */
  status: string | null;
  value_cents: number | null;
  currency: string | null;
  contact_id: string | null;
  tags: string[] | null;
  /** A data da venda. Nulo = não há como recortar; fica fora (e é contado). */
  closed_at: string | null;
}

/** Quantas linhas cada ranking devolve. Corte de LISTA, não de total. */
export const LIMITE_DE_LINHAS = 10;

/** O contato como a tela precisa dele para escrever o nome (do recurso embutido). */
export interface ContatoDoRelatorio {
  id: string;
  display_name: string | null;
  name: string | null;
  phone_number: string | null;
}

/** Uma linha do ranking de tags. */
export interface LinhaDeTag {
  tag: string;
  centavos: number;
  negocios: number;
}

/** Uma linha do ranking de clientes — o nome é resolvido pela tela. */
export interface LinhaDeCliente {
  contact_id: string;
  centavos: number;
  negocios: number;
}

/** O que ficou fora da conta, com nome e quantidade. */
export interface ExcluidosDoRelatorio {
  /** Ganhos da janela cuja moeda não é a da organização. */
  outra_moeda: number;
  /** Ganhos (`status = 'won'`) sem `closed_at` — medido pela rota. */
  sem_data_de_ganho: number;
}

/** A resposta inteira de `GET /api/v1/reports/comercial`. */
export interface RelatorioComercial {
  janela: {
    /** Primeiro dia civil, inclusivo. */
    de: string;
    /** Último dia civil, INCLUSIVO. */
    ate: string;
    /** Fuso da ORGANIZAÇÃO usado no recorte. */
    tz: string;
    /** O recorte efetivo no banco: `[from, to)`. */
    from: string;
    to: string;
  };
  /** `true` quando `de`/`ate` não vieram na query e o mês corrente foi usado. */
  padrao: boolean;
  /** Moeda da organização — a unidade dos valores dos rankings. */
  moeda: string;
  /** Quantos negócios ganhos entraram nos rankings (inclui os sem valor). */
  negocios_ganhos: number;
  /** Quantos desses vieram com `value_cents` nulo — não é zero, é ausência. */
  negocios_sem_valor: number;
  /** (b) Ranking por tag do negócio. */
  tags: LinhaDeTag[];
  /** (b) Soma das etiquetagens: um negócio de duas tags conta em duas linhas. */
  total_etiquetagens: number;
  /** (c) Ranking por contato. */
  clientes: LinhaDeCliente[];
  /** Ganhos da janela sem contato — fora da lista de clientes por definição. */
  negocios_sem_contato: number;
  excluidos: ExcluidosDoRelatorio;
  /** `true` quando o período não tem NENHUM negócio ganho. */
  sem_dados: boolean;
  /** `nenhum_negocio_ganho_no_periodo` — a razão, para a tela não inventar uma. */
  motivo: string | null;
  /** A leitura parou no teto de páginas: os números são piso. */
  truncado: boolean;
  /** Só quando há o que declarar (piso, ganho sem valor); senão `null`. */
  nota: string | null;
}

/**
 * O corpo de `GET /api/v1/reports/comercial`: o relatório + os nomes dos
 * contatos que aparecem no ranking.
 */
export interface RespostaDoRelatorioComercial extends RelatorioComercial {
  /** `contact_id` → o que a tela precisa para escrever o nome (ou null). */
  contatos: Record<string, ContatoDoRelatorio | null>;
}

/** Centavos que uma coluna pode somar. */
function centavos(valor: number | null | undefined): number {
  if (typeof valor !== "number" || !Number.isFinite(valor)) return 0;
  return Math.max(0, Math.round(valor));
}

/** A moeda do negócio; sem moeda própria, a da organização (a régua da fatia 1). */
function moedaDoNegocio(negocio: NegocioBruto, moedaDaOrganizacao: string): string {
  return negocio.currency?.trim() || moedaDaOrganizacao;
}

/** Tags normalizadas e sem repetição DENTRO do mesmo negócio. */
function tagsDoNegocio(tags: string[] | null): string[] {
  const vistas = new Set<string>();
  for (const bruta of tags ?? []) {
    if (typeof bruta !== "string") continue;
    const tag = bruta.trim().toLowerCase();
    if (tag !== "") vistas.add(tag);
  }
  return [...vistas];
}

/**
 * O negócio foi GANHO dentro da janela? `closed_at` é a data da venda, e a
 * comparação é de INSTANTE contra o intervalo semiaberto `[from, to)` — o …
 */
function dentroDaJanela(closedAt: string | null, janela: RelatorioComercial["janela"]): boolean {
  if (typeof closedAt !== "string" || closedAt === "") return false;
  const quando = Date.parse(closedAt);
  const de = Date.parse(janela.from);
  const ate = Date.parse(janela.to);
  if (!Number.isFinite(quando) || !Number.isFinite(de) || !Number.isFinite(ate)) return false;
  return quando >= de && quando < ate;
}

/** Comparação estável, independente de locale (o servidor não ordena por idioma). */
function compararTexto(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

interface Acumulado {
  centavos: number;
  negocios: number;
}

/**
 * A conta inteira. Pura e determinística: mesma entrada, mesma saída — inclusive
 * a ordem, que é o que o desempate por chave garante.
 */
export function montarRelatorioComercial(entrada: {
  negocios: readonly NegocioBruto[];
  moedaDaOrganizacao: string;
  janela: RelatorioComercial["janela"];
  padrao?: boolean;
  /** Ganhos (`won`) sem `closed_at`, contados pela rota numa consulta própria. */
  semDataDeGanho?: number;
  truncado?: boolean;
}): RelatorioComercial {
  const moeda = entrada.moedaDaOrganizacao;
  const porTag = new Map<string, Acumulado>();
  const porCliente = new Map<string, Acumulado>();

  let negociosGanhos = 0;
  let negociosSemValor = 0;
  let negociosSemContato = 0;
  let totalEtiquetagens = 0;
  let outraMoeda = 0;

  for (const negocio of entrada.negocios) {
    // Duas guardas, e as duas de propósito: a rota já filtra `status = 'won'` e
    // a janela no SQL, mas a conta NÃO confia no filtro de quem chamou — um …
    if (negocio.status !== "won") continue;
    if (!dentroDaJanela(negocio.closed_at, entrada.janela)) continue;

    if (moedaDoNegocio(negocio, moeda) !== moeda) {
      // Moeda diferente: fora dos dois rankings, e contada para ser declarada.
      outraMoeda += 1;
      continue;
    }

    negociosGanhos += 1;
    const valor = centavos(negocio.value_cents);
    if (negocio.value_cents === null || negocio.value_cents === undefined) {
      negociosSemValor += 1;
    }

    for (const tag of tagsDoNegocio(negocio.tags)) {
      const atual = porTag.get(tag) ?? { centavos: 0, negocios: 0 };
      atual.centavos += valor;
      atual.negocios += 1;
      porTag.set(tag, atual);
      totalEtiquetagens += 1;
    }

    if (!negocio.contact_id) {
      negociosSemContato += 1;
      continue;
    }
    const cliente = porCliente.get(negocio.contact_id) ?? { centavos: 0, negocios: 0 };
    cliente.centavos += valor;
    cliente.negocios += 1;
    porCliente.set(negocio.contact_id, cliente);
  }

  const tags: LinhaDeTag[] = [...porTag.entries()]
    .map(([tag, conta]) => ({ tag, centavos: conta.centavos, negocios: conta.negocios }))
    .sort(
      (a, b) =>
        b.centavos - a.centavos || b.negocios - a.negocios || compararTexto(a.tag, b.tag),
    )
    .slice(0, LIMITE_DE_LINHAS);

  const clientes: LinhaDeCliente[] = [...porCliente.entries()]
    .map(([contact_id, conta]) => ({
      contact_id,
      centavos: conta.centavos,
      negocios: conta.negocios,
    }))
    .sort(
      (a, b) =>
        b.centavos - a.centavos ||
        b.negocios - a.negocios ||
        compararTexto(a.contact_id, b.contact_id),
    )
    .slice(0, LIMITE_DE_LINHAS);

  const truncado = entrada.truncado === true;
  const semDados = negociosGanhos === 0 && outraMoeda === 0;

  return {
    janela: entrada.janela,
    padrao: entrada.padrao === true,
    moeda,
    negocios_ganhos: negociosGanhos,
    negocios_sem_valor: negociosSemValor,
    tags,
    total_etiquetagens: totalEtiquetagens,
    clientes,
    negocios_sem_contato: negociosSemContato,
    excluidos: {
      outra_moeda: outraMoeda,
      sem_data_de_ganho: Math.max(0, Math.round(entrada.semDataDeGanho ?? 0)),
    },
    sem_dados: semDados,
    motivo: semDados ? "nenhum_negocio_ganho_no_periodo" : null,
    truncado,
    nota: notaDoRelatorio({
      truncado,
      negociosGanhos,
      negociosSemValor,
      outraMoeda,
    }),
  };
}

/**
 * A frase que impede o número de mentir por omissão. `null` quando não há nada
 * a declarar — nota que aparece sempre deixa de ser lida.
 */
function notaDoRelatorio(entrada: {
  truncado: boolean;
  negociosGanhos: number;
  negociosSemValor: number;
  outraMoeda: number;
}): string | null {
  const partes: string[] = [];
  if (entrada.truncado) {
    partes.push(
      "Reading stopped at the page cap: the numbers are a floor, not the period's total.",
    );
  }
  if (entrada.negociosSemValor > 0) {
    partes.push(
      `${entrada.negociosSemValor} deal(s) won in the period without an amount filled in add up to 0.00 — it isn't a zero sale, it's a missing amount.`,
    );
  }
  if (entrada.outraMoeda > 0) {
    partes.push(
      `${entrada.outraMoeda} deal(s) won in another currency were left out: the rankings add up in the company's currency and don't convert.`,
    );
  }
  return partes.length === 0 ? null : partes.join(" ");
}
