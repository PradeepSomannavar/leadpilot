import { z } from "zod";

export const personalizacaoProspeccaoSchema = z
  .object({
    vocabulario: z.record(z.string().trim().min(1).max(120), z.string().trim().min(1).max(120)).optional(),
    vendedor_nome: z.string().trim().max(80).optional(),
    vendedor_apresentacao: z.string().trim().max(300).optional(),
    vendedor_diferencial: z.string().trim().max(300).optional(),
  })
  .strict();

export type PersonalizacaoProspeccao = z.infer<typeof personalizacaoProspeccaoSchema>;

export const PERSONALIZACAO_VAZIA: PersonalizacaoProspeccao = {};

export function lerPersonalizacao(settings: unknown): PersonalizacaoProspeccao {
  if (!settings || typeof settings !== "object") return PERSONALIZACAO_VAZIA;
  const slice = (settings as Record<string, unknown>)["prospeccao"];
  const parsed = personalizacaoProspeccaoSchema.safeParse(slice ?? {});
  return parsed.success ? parsed.data : PERSONALIZACAO_VAZIA;
}

export function blocoVozVendedor(p: PersonalizacaoProspeccao): string {
  const rowsLocal: string[] = [];
  if (p.vendedor_nome) rowsLocal.push(`- Name: ${p.vendedor_nome} (introduce yourself by name when it sounds natural)`);
  if (p.vendedor_apresentacao) rowsLocal.push(`- What it does: ${p.vendedor_apresentacao}`);
  if (p.vendedor_diferencial) rowsLocal.push(`- Differentiator to highlight when it fits: ${p.vendedor_diferencial}`);
  if (rowsLocal.length === 0) return "";
  return `Quem envia as mensagens (escreva na voz dessa pessoa):\n${rowsLocal.join("\n")}`;
}

export interface LeitorDeSettings {
  query(
    sql: string,
    params: unknown[],
  ): Promise<{ rows: Array<{ settings: unknown }> }>;
}

/**
 * Reads `settings.prospeccao` from the organization. Fail-open: any failure (or
 * absence) becomes empty personalization — the tick and preview never fail because of it.
 */
export async function personalizacaoDaOrganizacao(
  db: LeitorDeSettings,
  organizationId: string,
): Promise<PersonalizacaoProspeccao> {
  try {
    const { rows } = await db.query("select settings from organizations where id = $1", [
      organizationId,
    ]);
    return lerPersonalizacao(rows[0]?.settings);
  } catch {
    return PERSONALIZACAO_VAZIA;
  }
}
