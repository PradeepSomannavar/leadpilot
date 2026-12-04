
export interface ItemDaProposta {
  descricao: string;
  quantidade: number;
}

export interface ContextoDoNegocio {
  negocio: { id: string; titulo: string } | null;
  etapa?: string | null;
  produtos?: readonly ItemDaProposta[];
  cliente?: { nome: string | null; telefone: string | null } | null;
  link?: string | null;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escaparHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

export function linhaDoProduto(item: ItemDaProposta): string {
  const description = item.descricao.trim();
  const quantity = Number.isFinite(item.quantidade) && item.quantidade > 0 ? item.quantidade : 1;
  const label = quantity.toLocaleString("pt-BR");
  return `${escaparHtml(description)} (${label}×)`;
}

export function montarBlocoDoNegocio(context: ContextoDoNegocio | null | undefined): string {
  const deal = context?.negocio;
  if (!deal || !deal.titulo.trim()) return "";

  const rows: string[] = [
    `<b>Deal:</b> ${escaparHtml(deal.titulo.trim())}<br>`,
  ];

  const stage = context?.etapa?.trim();
  if (stage) rows.push(`<b>Stage:</b> ${escaparHtml(stage)}<br>`);

  const products = (context?.produtos ?? []).filter((p) => p.descricao.trim());
  if (products.length) {
    rows.push("<b>Products / services:</b>");
    rows.push("<ul>");
    for (const product of products) rows.push(`  <li>${linhaDoProduto(product)}</li>`);
    rows.push("</ul>");
  }

  const name = context?.cliente?.nome?.trim();
  const phone = context?.cliente?.telefone?.trim();
  if (name) rows.push(`<b>Client:</b> ${escaparHtml(name)}<br>`);
  if (phone) rows.push(`<b>Phone:</b> ${escaparHtml(phone)}<br>`);

  const link = context?.link?.trim();
  if (link) rows.push(`<a href="${escaparHtml(link)}">Open in CRM</a>`);

  return rows.join("\n");
}

export function descricaoDoEvento(
  text: string | null | undefined,
  block: string | null | undefined,
): string | null {
  const parts = [text?.trim() ?? "", block?.trim() ?? ""].filter(Boolean);
  return parts.length ? parts.join("\n\n") : null;
}
