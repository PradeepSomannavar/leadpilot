/** Quem JÁ tem o dado único que o INSERT/UPDATE de `contacts` tentou gravar (#3084). */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Nome do índice único de CPF dentro de uma organização. */
export const INDICE_CPF = "uniq_contacts_org_cpf";
/** Nome do índice único de e-mail dentro de uma organização. */
export const INDICE_EMAIL = "uniq_contacts_org_email";
/** O do telefone entra na varredura só para reconhecê-lo, não para decidir. */
export const INDICE_TELEFONE = "uniq_contacts_org_phone";

const INDICES_CONHECIDOS = [INDICE_CPF, INDICE_EMAIL, INDICE_TELEFONE] as const;

/** O mínimo do erro do driver que a leitura do índice precisa. */
export interface ErroDeDriver {
  code?: string;
  message?: string;
  details?: string | null;
  constraint?: string | null;
}

/**
 * QUAL índice único bateu, segundo o erro do Postgres — ou `null` se não for
 * nenhum dos conhecidos.
 */
export function nomeDoIndiceUnico(erro: ErroDeDriver): string | null {
  const pistas = [erro.constraint, erro.message, erro.details].filter(
    (v): v is string => typeof v === "string" && v.length > 0,
  );
  if (pistas.length === 0) return null;
  const texto = pistas.join(" ");
  for (const nome of INDICES_CONHECIDOS) {
    if (texto.includes(nome)) return nome;
  }
  return null;
}

/** O contato vivo desta organização com este `cpf_hash` — e mais nada. */
export async function encontrarContatoPorCpfHash(
  admin: SupabaseClient,
  orgId: string,
  cpfHash: string,
): Promise<{ id: string } | null> {
  return primeiraLinha(admin, orgId, "cpf_hash", cpfHash);
}

/** O contato vivo desta organização com este e-mail. */
export async function encontrarContatoPorEmail(
  admin: SupabaseClient,
  orgId: string,
  email: string,
): Promise<{ id: string } | null> {
  const normalizado = email.trim().toLowerCase();
  if (!normalizado) return null;
  return primeiraLinha(admin, orgId, "email_normalized", normalizado);
}

/**
 * A consulta comum: uma linha da organização, viva (não fundida), com o valor
 * pedido.
 */
async function primeiraLinha(
  admin: SupabaseClient,
  orgId: string,
  coluna: "cpf_hash" | "email_normalized",
  valor: string,
): Promise<{ id: string } | null> {
  const { data } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq(coluna, valor)
    .is("is_merged_into", null)
    .limit(1);
  const linha = ((data ?? []) as Array<{ id: string }>)[0];
  return linha ? { id: linha.id } : null;
}
