import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { tableName } from "./name";

export { tableName };




export type FieldType =
  | "texto"
  | "texto_longo"
  | "inteiro"
  | "booleano"
  | "data"
  | "data_hora"
  | "dinheiro";

export interface DeclaredField {
  slug: string;
  tipo: FieldType;
  obrigatorio?: boolean;
}

export interface InstalledObject {

  tabela: string;

  rotulo: Record<string, string>;
  campos: DeclaredField[];

  refDoContato: string | null;
}


interface RowOfInstallation {
  publisher: string;
  name: string;
  extension_artifacts: { manifest: unknown } | { manifest: unknown }[] | null;
}

function manifestOf(row: RowOfInstallation): Record<string, unknown> | null {
  const raw = Array.isArray(row.extension_artifacts)
    ? row.extension_artifacts[0]
    : row.extension_artifacts;
  const manifest = raw?.manifest;
  return manifest && typeof manifest === "object" ? (manifest as Record<string, unknown>) : null;
}

export async function objectTable(
  module: string,
  object: string,
): Promise<InstalledObject | null> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("extension_installations")
    .select("publisher, name, extension_artifacts!artifact_id!inner(manifest)")
    .eq("name", module)
    .is("removed_at", null)
    .limit(1);
  if (error || !data?.length) return null;

  const row = data[0] as unknown as RowOfInstallation;
  const manifest = manifestOf(row);
  if (!manifest || manifest.profile !== "data") return null;

  const dataLocal = manifest.data as { mode?: string; objetos?: unknown[] } | undefined;
  if (dataLocal?.mode !== "declarado" || !Array.isArray(dataLocal.objetos)) return null;

  const declared = dataLocal.objetos.find(
    (o): o is Record<string, unknown> =>
      typeof o === "object" && o !== null && (o as { slug?: unknown }).slug === object,
  );
  if (!declared) return null;

  const refs = Array.isArray(declared.refs) ? declared.refs : [];
  const ofContact = refs.find(
    (r): r is Record<string, unknown> =>
      typeof r === "object" && r !== null && (r as { entidade?: unknown }).entidade === "contato",
  );

  return {
    tabela: tableName(row.publisher, row.name, object),
    rotulo: (declared.rotulo as Record<string, string>) ?? {},
    campos: (declared.campos as DeclaredField[]) ?? [],
    refDoContato: ofContact ? `${String(ofContact.slug)}_id` : null,
  };
}
