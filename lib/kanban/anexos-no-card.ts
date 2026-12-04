import type { CustomFieldDef } from "@/lib/schemas/settings";


export function caminhoDaMidiaDoAnexo(leadId: string, attachmentId: string): string {
  return `/api/v1/leads/${leadId}/attachments/${attachmentId}/media`;
}


export const MAX_ARQUIVOS_NO_CARD = 3;


export interface LinhaDoAnexoNoQuadro {
  lead_id: string;
  field_key: string;
  id: string;
  file_name: string;
  mime_type: string | null;
  file_size: number | string | null;
  created_at: string | null;
}

export interface ArquivoNoCard {
  id: string;
  nome: string;
  tipo: string;
  tamanho: number;
  href: string;
}


export interface AnexosDoCampoNoCard {
  campo: string;
  rotulo: string;

  total: number;
  arquivos: ArquivoNoCard[];
}


export function anexarAnexosAosNegocios<T extends { id: string }>(
  leads: T[],
  rows: readonly LinhaDoAnexoNoQuadro[],
  fields: readonly Pick<CustomFieldDef, "key" | "label" | "type">[],
): Array<T & { anexos?: AnexosDoCampoNoCard[] }> {
  const ofFile = fields.filter((field) => field.type === "file");


  if (ofFile.length === 0) return leads;

  const byDeal = new Map<string, Map<string, LinhaDoAnexoNoQuadro[]>>();
  for (const row of rows) {
    const byField = byDeal.get(row.lead_id) ?? new Map<string, LinhaDoAnexoNoQuadro[]>();
    const ofField = byField.get(row.field_key) ?? [];
    ofField.push(row);
    byField.set(row.field_key, ofField);
    byDeal.set(row.lead_id, byField);
  }

  return leads.map((lead) => {
    const byField = byDeal.get(lead.id);
    const attachments: AnexosDoCampoNoCard[] = ofFile.map((field) => {
      const ofField = byField?.get(field.key) ?? [];

      const sorted = [...ofField].sort((a, b) => {
        const ta = a.created_at ?? "";
        const tb = b.created_at ?? "";
        return ta === tb ? a.id.localeCompare(b.id) : ta.localeCompare(tb);
      });
      return {
        campo: field.key,
        rotulo: field.label,
        total: sorted.length,
        arquivos: sorted.slice(0, MAX_ARQUIVOS_NO_CARD).map((row) => ({
          id: row.id,
          nome: row.file_name,
          tipo: row.mime_type ?? "application/octet-stream",
          tamanho: Number(row.file_size) || 0,
          href: caminhoDaMidiaDoAnexo(lead.id, row.id),
        })),
      };
    });
    return { ...lead, anexos: attachments };
  });
}
