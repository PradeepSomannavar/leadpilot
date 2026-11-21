import type { CustomFieldDef } from "@/lib/schemas/settings";

/**
 * O caminho da MÍDIA de um anexo — a porta que a listagem de anexos já serve
 * (`/api/v1/leads/[id]/attachments/[attachmentId]/media`, 302 para a URL …
 */
export function caminhoDaMidiaDoAnexo(leadId: string, attachmentId: string): string {
  return `/api/v1/leads/${leadId}/attachments/${attachmentId}/media`;
}

/** Quantos arquivos o card mostra por campo; o TOTAL continua sendo o real. */
export const MAX_ARQUIVOS_NO_CARD = 3;

/** A linha de `crm_lead_attachments` como o quadro a lê — só o que o card usa. */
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

/** Um campo `file` do funil, com o que está anexado nele neste negócio. */
export interface AnexosDoCampoNoCard {
  campo: string;
  rotulo: string;
  /** O total REAL, mesmo quando `arquivos` vem cortado pelo teto do card. */
  total: number;
  arquivos: ArquivoNoCard[];
}

/**
 * Anexa a cada negócio do quadro o que os campos `file` do funil TÊM — o bloco
 * que o card desenha sem abrir o dossiê (#2829, fatia 1).
 */
export function anexarAnexosAosNegocios<T extends { id: string }>(
  leads: T[],
  linhas: readonly LinhaDoAnexoNoQuadro[],
  campos: readonly Pick<CustomFieldDef, "key" | "label" | "type">[],
): Array<T & { anexos?: AnexosDoCampoNoCard[] }> {
  const deArquivo = campos.filter((campo) => campo.type === "file");
  // Sem campo `file` no funil, o negócio sai como ENTROU (mesmos objetos, sem
  // chave nova): o payload do quadro não engorda para quem não usa o recurso.
  if (deArquivo.length === 0) return leads;

  const porNegocio = new Map<string, Map<string, LinhaDoAnexoNoQuadro[]>>();
  for (const linha of linhas) {
    const porCampo = porNegocio.get(linha.lead_id) ?? new Map<string, LinhaDoAnexoNoQuadro[]>();
    const doCampo = porCampo.get(linha.field_key) ?? [];
    doCampo.push(linha);
    porCampo.set(linha.field_key, doCampo);
    porNegocio.set(linha.lead_id, porCampo);
  }

  return leads.map((lead) => {
    const porCampo = porNegocio.get(lead.id);
    const anexos: AnexosDoCampoNoCard[] = deArquivo.map((campo) => {
      const doCampo = porCampo?.get(campo.key) ?? [];
      // Ordem de upload (mais antigo primeiro), com o id como desempate:
      const ordenadas = [...doCampo].sort((a, b) => {
        const ta = a.created_at ?? "";
        const tb = b.created_at ?? "";
        return ta === tb ? a.id.localeCompare(b.id) : ta.localeCompare(tb);
      });
      return {
        campo: campo.key,
        rotulo: campo.label,
        total: ordenadas.length,
        arquivos: ordenadas.slice(0, MAX_ARQUIVOS_NO_CARD).map((linha) => ({
          id: linha.id,
          nome: linha.file_name,
          tipo: linha.mime_type ?? "application/octet-stream",
          tamanho: Number(linha.file_size) || 0,
          href: caminhoDaMidiaDoAnexo(lead.id, linha.id),
        })),
      };
    });
    return { ...lead, anexos };
  });
}
