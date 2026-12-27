/** Formats a Nuvemshop product into a plain-text document suitable for RAG embedding. */

export interface NuvemshopProductVariant {
  price?: string;
  sku?: string;
}


type TextByLanguage = string | Partial<Record<string, string | null>>;

export interface NuvemshopProduct {
  id: string;
  name: TextByLanguage;
  description?: TextByLanguage | null;
  price?: string;
  sku?: string;
  permalink?: string;
  variants?: NuvemshopProductVariant[];
  categories?: Array<{ name: TextByLanguage }>;
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s{2,}/g, " ").trim();
}


function resolveName(text: TextByLanguage | null | undefined): string {
  if (!text) return "";
  if (typeof text === "string") return text;
  const pt = text.pt;
  if (typeof pt === "string" && pt.trim()) return pt;
  for (const value of Object.values(text)) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

/** Converts a Nuvemshop product object into a plain-text RAG document. */
export function formatProductForRag(product: NuvemshopProduct): string {
  const name = resolveName(product.name);
  const description = stripHtml(resolveName(product.description));
  const price = product.price ? `R$ ${product.price}` : "N/A";
  const sku = product.sku ?? "N/A";
  const permalink = product.permalink ?? "";

  const variants =
    product.variants && product.variants.length > 0
      ? product.variants
          .map((v) => {
            const parts: string[] = [];
            if (v.price) parts.push(`Price: R$ ${v.price}`);
            if (v.sku) parts.push(`SKU: ${v.sku}`);
            return parts.join(", ");
          })
          .filter((v) => v.length > 0)
          .join(" | ")
      : "N/A";

  const categories =
    product.categories && product.categories.length > 0
      ? product.categories.map((c) => resolveName(c.name)).join(", ")
      : "N/A";

  const lines: string[] = [
    `Produto: ${name}`,
    `Description: ${description || "N/A"}`,
    `Price: ${price}`,
    `Variantes: ${variants}`,
    `Categorias: ${categories}`,
    `SKU: ${sku}`,
  ];

  if (permalink) {
    lines.push(`Link: ${permalink}`);
  }

  return lines.join("\n");
}
