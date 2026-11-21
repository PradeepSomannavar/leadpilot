/** "Últimas compras" do contato (issue #3179). */
import { camposDoFunil, camposPorEscopo, settingsDoEmbed } from "@/lib/leads/campos-do-funil";
import type { CustomFieldDef } from "@/lib/schemas/settings";

/** Um valor de campo personalizado, já legível para a tela. */
export interface CampoDaCompra {
  chave: string;
  rotulo: string;
  valor: string;
}

/** Uma compra — um negócio ganho do contato, como a seção o mostra. */
export interface CompraDoContato {
  id: string;
  pipeline_id: string;
  title: string;
  /** O valor ÚNICO que o cliente pagou (setup, matrícula, implantação). */
  value_cents: number | null;
  /**
   * A mensalidade que ele passou a pagar (fatia 1 da #3602) — `null` quando a
   * compra foi só de valor único.
   */
  recurring_value_cents: number | null;
  recurring_period: string | null;
  recurring_months: number | null;
  currency: string | null;
  /** Quando o negócio foi ganho (`crm_leads.closed_at`). */
  closed_at: string;
  /** Os campos escolhidos pela organização; vazio = padrão (data, título, valor). */
  campos: CampoDaCompra[];
}

/** A linha crua do `crm_leads` (com o embed do funil) que a rota devolve. */
export interface LeadGanhoRow {
  id: string;
  pipeline_id: string;
  title: string;
  status: string;
  value_cents: number | null;
  recurring_value_cents?: number | null;
  recurring_period?: string | null;
  recurring_months?: number | null;
  currency: string | null;
  closed_at: string | null;
  custom_fields: Record<string, unknown> | null;
  crm_pipelines?: unknown;
}

/** Só os negócios GANHOS, do mais recente para o mais antigo. */
export function somenteCompras(rows: readonly LeadGanhoRow[]): LeadGanhoRow[] {
  return rows
    .filter((row) => row.status === "won")
    .sort((a, b) => tempoDe(b.closed_at) - tempoDe(a.closed_at));
}

function tempoDe(iso: string | null): number {
  if (!iso) return Number.NEGATIVE_INFINITY;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/** O valor do campo personalizado, em uma linha. */
export function valorLegivel(
  valor: unknown,
  opcoes: CustomFieldDef["options"] = undefined,
): string | null {
  if (valor == null) return null;
  if (Array.isArray(valor)) {
    const partes = valor.map((v) => valorLegivel(v, opcoes)).filter((v): v is string => !!v);
    return partes.length > 0 ? partes.join(", ") : null;
  }
  if (typeof valor === "boolean") return valor ? "Yes" : "No";
  if (typeof valor === "number") return String(valor);
  if (typeof valor === "string") {
    const texto = valor.trim();
    if (texto === "") return null;
    return opcoes?.find((opcao) => opcao.value === texto)?.label ?? texto;
  }
  return null;
}

/** As definições de campo do NEGÓCIO no funil, por chave. */
function definicoesDoFunil(embed: unknown): Map<string, CustomFieldDef> {
  const campos: CustomFieldDef[] = camposPorEscopo(camposDoFunil(settingsDoEmbed(embed)), "negocio");
  return new Map(campos.map((campo) => [campo.key, campo]));
}

/** Os campos do NEGÓCIO declarados pelos funis, sem repetir a mesma chave. */
export function camposDoNegocioDosFunis(funis: readonly unknown[]): CustomFieldDef[] {
  const porChave = new Map<string, CustomFieldDef>();
  for (const funil of funis) {
    for (const campo of camposPorEscopo(camposDoFunil(settingsDoEmbed(funil)), "negocio")) {
      if (!porChave.has(campo.key)) porChave.set(campo.key, campo);
    }
  }
  return [...porChave.values()];
}

/** Monta a lista da seção a partir das linhas ganhas e das chaves escolhidas. */
export function montarCompras(
  rows: readonly LeadGanhoRow[],
  chavesEscolhidas: readonly string[] = [],
): CompraDoContato[] {
  const chaves = chavesEscolhidas.slice(0, 3);
  return somenteCompras(rows).map((row) => {
    const definicoes = definicoesDoFunil(row.crm_pipelines);
    const valores = row.custom_fields ?? {};
    const campos: CampoDaCompra[] = [];
    for (const chave of chaves) {
      const definicao = definicoes.get(chave);
      const valor = valorLegivel(valores[chave], definicao?.options);
      if (valor === null) continue;
      campos.push({ chave, rotulo: definicao?.label ?? chave, valor });
    }
    return {
      id: row.id,
      pipeline_id: row.pipeline_id,
      title: row.title,
      value_cents: row.value_cents,
      recurring_value_cents: row.recurring_value_cents ?? null,
      recurring_period: row.recurring_period ?? null,
      recurring_months: row.recurring_months ?? null,
      currency: row.currency,
      closed_at: row.closed_at ?? "",
      campos,
    };
  });
}
