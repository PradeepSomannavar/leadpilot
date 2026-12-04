import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

import { nomeDaTabela } from "./nome";

export { nomeDaTabela };




export type TipoDeCampo =
  | "texto"
  | "texto_longo"
  | "inteiro"
  | "booleano"
  | "data"
  | "data_hora"
  | "dinheiro";

export interface CampoDeclarado {
  slug: string;
  tipo: TipoDeCampo;
  obrigatorio?: boolean;
}

export interface ObjetoInstalado {

  tabela: string;

  rotulo: Record<string, string>;
  campos: CampoDeclarado[];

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

export async function tabelaDoObjeto(
  module: string,
  object: string,
): Promise<ObjetoInstalado | null> {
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
    tabela: nomeDaTabela(row.publisher, row.name, object),
    rotulo: (declared.rotulo as Record<string, string>) ?? {},
    campos: (declared.campos as CampoDeclarado[]) ?? [],
    refDoContato: ofContact ? `${String(ofContact.slug)}_id` : null,
  };
}
