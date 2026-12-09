// lib/proposals/templates/catalogo-da-organizacao.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import { BASE_TEMPLATES } from "./catalogo-base";
import { TEMPLATE_LABEL } from "./rotulos";

export type TemplateOrigin = "plataforma" | "personalizado" | "empresa";

export interface ListedTemplate {
  slug: string;
  nome: string;
  origem: TemplateOrigin;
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
export async function listOrganizationTemplates(db: SupabaseClient, organizationId: string): Promise<ListedTemplate[]> {
  const { data } = await db
    .from("proposal_templates")
    .select("slug, nome, version, sections")
    .eq("organization_id", organizationId)
    .eq("is_active", true);
  const rows = (data ?? []) as RowActive[];
  const bySlug = new Map(rows.map((l) => [l.slug, l]));
  const count = (s: unknown) => (Array.isArray(s) ? s.length : 0);

  const hidden = await readSlugsHidden(db, organizationId);

  const ofPlatform: ListedTemplate[] = Object.keys(TEMPLATE_LABEL).map((slug) => {
    const copy = bySlug.get(slug);
    const base = BASE_TEMPLATES[slug]!;

    // remove pela tela, nunca se desliga por slug.
    const hiddenLocal = hidden.has(slug);
    return copy
      ? { slug, nome: copy.nome?.trim() || TEMPLATE_LABEL[slug]!, origem: "personalizado", secoes: count(copy.sections), version: copy.version, oculto: hiddenLocal }
      : { slug, nome: TEMPLATE_LABEL[slug]!, origem: "plataforma", secoes: base.sections.length, version: base.version, oculto: hiddenLocal };
  });

  const ofCompany: ListedTemplate[] = rows
    .filter((l) => !Object.hasOwn(TEMPLATE_LABEL, l.slug))
    .map((l) => ({ slug: l.slug, nome: l.nome?.trim() || l.slug, origem: "empresa" as const, secoes: count(l.sections), version: l.version, oculto: false }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));

  return [...ofPlatform, ...ofCompany];
}


export async function listActiveTemplates(db: SupabaseClient, organizationId: string): Promise<ListedTemplate[]> {
  return (await listOrganizationTemplates(db, organizationId)).filter((m) => !m.oculto);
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
