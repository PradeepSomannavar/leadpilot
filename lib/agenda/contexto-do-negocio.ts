/** O CONTEXTO DO NEGÓCIO QUE VAI DENTRO DO EVENTO DO GOOGLE (#4006). */

/** Uma linha da proposta do negócio (`crm_proposal_items`). */
export interface ItemDaProposta {
  descricao: string;
  quantidade: number;
}

/** O que o compromisso sabe do negócio — já em forma de apresentação. */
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

/** Escapa texto de terceiro para dentro do HTML que o Google aceita. */
export function escaparHtml(valor: string): string {
  return valor.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/** "Implantação (1×)" — a quantidade vai junto porque muda o que foi comprado. */
export function linhaDoProduto(item: ItemDaProposta): string {
  const descricao = item.descricao.trim();
  const quantidade = Number.isFinite(item.quantidade) && item.quantidade > 0 ? item.quantidade : 1;
  const rotulo = quantidade.toLocaleString("pt-BR");
  return `${escaparHtml(descricao)} (${rotulo}×)`;
}

/** O bloco formatado, ou string vazia quando não há negócio. */
export function montarBlocoDoNegocio(contexto: ContextoDoNegocio | null | undefined): string {
  const negocio = contexto?.negocio;
  if (!negocio || !negocio.titulo.trim()) return "";

  const linhas: string[] = [
    `<b>Deal:</b> ${escaparHtml(negocio.titulo.trim())}<br>`,
  ];

  const etapa = contexto?.etapa?.trim();
  if (etapa) linhas.push(`<b>Stage:</b> ${escaparHtml(etapa)}<br>`);

  const produtos = (contexto?.produtos ?? []).filter((p) => p.descricao.trim());
  if (produtos.length) {
    linhas.push("<b>Products / services:</b>");
    linhas.push("<ul>");
    for (const produto of produtos) linhas.push(`  <li>${linhaDoProduto(produto)}</li>`);
    linhas.push("</ul>");
  }

  const nome = contexto?.cliente?.nome?.trim();
  const telefone = contexto?.cliente?.telefone?.trim();
  // Contato anonimizado (LGPD) chega aqui com os dois nulos, e as duas linhas
  // simplesmente não existem — não é "Cliente: Sem nome".
  if (nome) linhas.push(`<b>Client:</b> ${escaparHtml(nome)}<br>`);
  if (telefone) linhas.push(`<b>Phone:</b> ${escaparHtml(telefone)}<br>`);

  const link = contexto?.link?.trim();
  if (link) linhas.push(`<a href="${escaparHtml(link)}">Open in CRM</a>`);

  return linhas.join("\n");
}

/** Descrição final do evento: o texto da pessoa e, DEPOIS dele, o bloco. */
export function descricaoDoEvento(
  texto: string | null | undefined,
  bloco: string | null | undefined,
): string | null {
  const partes = [texto?.trim() ?? "", bloco?.trim() ?? ""].filter(Boolean);
  return partes.length ? partes.join("\n\n") : null;
}
