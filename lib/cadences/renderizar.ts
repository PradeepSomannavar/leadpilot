
const DEFAULT = /\{\{\s*([a-z_]+)\s*\}\}/g;

export interface RenderData {
  nomeDoContato: string | null;
  nomeDoVendedor: string | null;
  segmento: string;
}

export function renderWithLead(text: string, data: RenderData): string {
  const fullName = (data.nomeDoContato ?? "").trim();
  const firstName = fullName.split(/\s+/)[0] || "";
  const values: Record<string, string | undefined> = {
    primeiro_nome: firstName || undefined,
    nome: fullName || undefined,
    vendedor: data.nomeDoVendedor?.trim() || undefined,
    segmento: data.segmento || undefined,
  };
  return text.replace(DEFAULT, (integer, key: string) => {
    if (!(key in values)) return integer;
    return values[key] ?? integer;
  });
}
