import "server-only";

import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { nomeDaTabela } from "./nome";



export type EntidadeDoNucleo = "contato";

export interface PainelDeModulo {
  modulo: string;
  objeto: string;
}

interface ObjectDeclared {
  slug?: unknown;
  refs?: unknown;
}

function objectsOfData(manifest: unknown): ObjectDeclared[] {
  if (!manifest || typeof manifest !== "object") return [];
  const m = manifest as Record<string, unknown>;
  if (m.profile !== "data") return [];
  const dataLocal = m.data as { mode?: unknown; objetos?: unknown } | undefined;
  if (dataLocal?.mode !== "declarado" || !Array.isArray(dataLocal.objetos)) return [];
  return dataLocal.objetos as ObjectDeclared[];
}

function declaresRefTo(object: ObjectDeclared, entity: EntidadeDoNucleo): boolean {
  const refs = Array.isArray(object.refs) ? object.refs : [];
  return refs.some(
    (r) => typeof r === "object" && r !== null && (r as { entidade?: unknown }).entidade === entity,
  );
}


export async function paineisDaEntidade(
  entity: EntidadeDoNucleo,
  orgId: string,
): Promise<PainelDeModulo[]> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("extension_installations")
    .select("publisher, name, extension_artifacts!artifact_id!inner(manifest)")
    .is("removed_at", null)
    .order("name", { ascending: true });
  if (error || !data) {
    /** FALHA FECHADA, MAS NUNCA MUDA. Devolver vazio é a regra (não-negociável 1: */
    if (error) {
      logger.warn("painéis de módulo: leitura recusada — a ficha segue sem painel", {
        entidade: entity,
        codigo: error.code,
        detalhe: error.message,
      });
    }
    return [];
  }

  const candidates: Array<PainelDeModulo & { tabela: string }> = [];
  for (const row of data as unknown as {
    publisher: string;
    name: string;
    extension_artifacts: { manifest: unknown } | { manifest: unknown }[] | null;
  }[]) {
    const raw = Array.isArray(row.extension_artifacts)
      ? row.extension_artifacts[0]
      : row.extension_artifacts;
    for (const object of objectsOfData(raw?.manifest)) {
      if (typeof object.slug === "string" && declaresRefTo(object, entity)) {
        candidates.push({
          modulo: row.name,
          objeto: object.slug,
          tabela: nomeDaTabela(row.publisher, row.name, object.slug),
        });
      }
    }
  }

  const dashboards: PainelDeModulo[] = [];
  for (const candidate of candidates) {
    const { count, error: errorOfCount } = await admin
      .from(candidate.tabela)
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .limit(1);
    if (errorOfCount) {


      logger.warn("painéis de módulo: contagem recusada — este módulo fica fora da ficha", {
        modulo: candidate.modulo,
        codigo: errorOfCount.code,
        detalhe: errorOfCount.message,
      });
      continue;
    }
    if ((count ?? 0) > 0) dashboards.push({ modulo: candidate.modulo, objeto: candidate.objeto });
  }
  return dashboards;
}
