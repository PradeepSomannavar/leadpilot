import { z } from "zod";

/**
 * Remetente de uma mensagem de GRUPO (`messages.metadata.group_sender`): nome, telefone e
 * lid de um participante, que pode ou não ser contato do CRM.
 */
export const remetenteDeGrupoSchema = z.strictObject({
  name: z.string().min(1).max(200).nullable(),
  phone: z.string().regex(/^\+\d{8,15}$/).nullable(),
  lid: z.string().regex(/^\d{5,40}$/).nullable(),
});

export type RemetenteDeGrupo = z.infer<typeof remetenteDeGrupoSchema>;

/**
 * O que basta para ROTULAR quem falou: nome e telefone. `lid` fica de fora de
 * propósito — é identificador interno do WhatsApp, e o perfil que vai ao prompt …
 */
export type RemetenteRotulavel = Pick<RemetenteDeGrupo, "name" | "phone"> | RemetenteDeGrupo;

export function lerRemetenteDeGrupo(metadata: unknown): RemetenteDeGrupo | null {
  if (!metadata || typeof metadata !== "object") return null;
  const bruto = (metadata as Record<string, unknown>).group_sender;
  const r = remetenteDeGrupoSchema.safeParse(bruto);
  return r.success ? r.data : null;
}

export function rotuloDoRemetente(r: RemetenteRotulavel): string {
  if (r.name && r.phone) return `${r.name} · ${r.phone}`;
  return r.name ?? r.phone ?? "Participante";
}
