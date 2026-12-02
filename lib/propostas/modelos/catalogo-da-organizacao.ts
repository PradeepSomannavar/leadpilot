// lib/propostas/modelos/catalogo-da-organizacao.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { MODELOS_BASE } from "./catalogo-base";
import { ROTULO_DO_MODELO } from "./rotulos";

export type OrigemDoModelo = "plataforma" | "personalizado" | "empresa";

export interface ModeloListado {
  slug: string;
  nome: string;
  origem: OrigemDoModelo;
  secoes: number;
  version: number;

  oculto: boolean;
}

interface RowActive {
  slug: string;
  nome: string | null;
  version: number;
  sections: unknown;
}

/** O que esta organização pode usar como modelo — uma leitura, um dono. */
export async function listarModelosDaOrganizacao(db: SupabaseClient, organizationId: string): Promise<ModeloListado[]> {
  const { data } = await db
    .from("proposal_templates")
    .select("slug, nome, version, sections")
    .eq("organization_id", organizationId)
    .eq("is_active", true);
  const rows = (data ?? []) as RowActive[];
  const bySlug = new Map(rows.map((l) => [l.slug, l]));
  const count = (s: unknown) => (Array.isArray(s) ? s.length : 0);

  const hidden = await readSlugsHidden(db, organizationId);

  const ofPlatform: ModeloListado[] = Object.keys(ROTULO_DO_MODELO).map((slug) => {
    const copy = bySlug.get(slug);
    const base = MODELOS_BASE[slug]!;

    // remove pela tela, nunca se desliga por slug.
    const hiddenLocal = hidden.has(slug);
    return copy
      ? { slug, nome: copy.nome?.trim() || ROTULO_DO_MODELO[slug]!, origem: "personalizado", secoes: count(copy.sections), version: copy.version, oculto: hiddenLocal }
      : { slug, nome: ROTULO_DO_MODELO[slug]!, origem: "plataforma", secoes: base.sections.length, version: base.version, oculto: hiddenLocal };
  });

  const ofCompany: ModeloListado[] = rows
    .filter((l) => !Object.hasOwn(ROTULO_DO_MODELO, l.slug))
    .map((l) => ({ slug: l.slug, nome: l.nome?.trim() || l.slug, origem: "empresa" as const, secoes: count(l.sections), version: l.version, oculto: false }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  return [...ofPlatform, ...ofCompany];
}


export async function listarModelosAtivos(db: SupabaseClient, organizationId: string): Promise<ModeloListado[]> {
  return (await listarModelosDaOrganizacao(db, organizationId)).filter((m) => !m.oculto);
}

function object(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}


async function readSlugsHidden(db: SupabaseClient, organizationId: string): Promise<Set<string>> {
  const { data } = await db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
  const proposals = object(object((data as { settings?: unknown } | null)?.settings)?.proposals);
  const list = proposals?.modelos_ocultos;
  if (!Array.isArray(list)) return new Set();
  return new Set(list.filter((s): s is string => typeof s === "string"));
}
