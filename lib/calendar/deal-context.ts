
export interface ProposalItem {
  descricao: string;
  quantidade: number;
}

export interface DealContext {
  negocio: { id: string; titulo: string } | null;
  etapa?: string | null;
  produtos?: readonly ProposalItem[];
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

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

export function productLine(item: ProposalItem): string {
  const description = item.descricao.trim();
  const quantity = Number.isFinite(item.quantidade) && item.quantidade > 0 ? item.quantidade : 1;
  const label = quantity.toLocaleString("pt-BR");
  return `${escapeHtml(description)} (${label}×)`;
}

export function buildDealBlock(context: DealContext | null | undefined): string {
  const deal = context?.negocio;
  if (!deal || !deal.titulo.trim()) return "";

  const rows: string[] = [
    `<b>Deal:</b> ${escapeHtml(deal.titulo.trim())}<br>`,
  ];

  const stage = context?.etapa?.trim();
  if (stage) rows.push(`<b>Stage:</b> ${escapeHtml(stage)}<br>`);

  const products = (context?.produtos ?? []).filter((p) => p.descricao.trim());
  if (products.length) {
    rows.push("<b>Products / services:</b>");
    rows.push("<ul>");
    for (const product of products) rows.push(`  <li>${productLine(product)}</li>`);
    rows.push("</ul>");
  }

  const name = context?.cliente?.nome?.trim();
  const phone = context?.cliente?.telefone?.trim();
  if (name) rows.push(`<b>Client:</b> ${escapeHtml(name)}<br>`);
  if (phone) rows.push(`<b>Phone:</b> ${escapeHtml(phone)}<br>`);

  const link = context?.link?.trim();
  if (link) rows.push(`<a href="${escapeHtml(link)}">Open in CRM</a>`);

  return rows.join("\n");
}

export function eventDescription(
  text: string | null | undefined,
  block: string | null | undefined,
): string | null {
  const parts = [text?.trim() ?? "", block?.trim() ?? ""].filter(Boolean);
  return parts.length ? parts.join("\n\n") : null;
}
