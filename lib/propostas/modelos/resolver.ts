import type { SupabaseClient } from "@supabase/supabase-js";

import { BASE_TEMPLATES } from "./catalogo-base";
import type { BaseTemplate, TemplateSection } from "./tipos";

export type ResolvedTemplate = BaseTemplate & { origem: "organizacao" | "base" };

interface RowOfTemplate {
  slug: string;
  version: number;
  sections: Array<{
    id: string;
    title: string;
    title_es: string | null;
    body: string;
    body_es: string | null;
    required: boolean;
    conditional: boolean;
  }>;
  section_order: string[];
}

function mapSections(rows: RowOfTemplate["sections"]): TemplateSection[] {
  return rows.map((s) => ({
    id: s.id,
    title: s.title,
    titleEs: s.title_es,
    body: s.body,
    bodyEs: s.body_es,
    required: s.required,
    conditional: s.conditional,
  }));
}

/**
 * A cópia da organização SEMPRE vence quando existe (decisão #15 da spec de
 * modelos: cópia nunca auto-atualiza a partir da base).
 */
export async function resolveTemplate(
  db: SupabaseClient,
  organizationId: string,
  slug: string,
): Promise<ResolvedTemplate | null> {
  const { data } = await db
    .from("proposal_templates")
    .select("slug, version, sections, section_order")
    .eq("organization_id", organizationId)
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();

  if (data) {
    const row = data as RowOfTemplate;
    return {
      slug: row.slug,
      version: row.version,
      sections: mapSections(row.sections),
      sectionOrder: row.section_order,
      origem: "organizacao",
    };
  }



  if (!Object.hasOwn(BASE_TEMPLATES, slug)) return null;

  const base = BASE_TEMPLATES[slug]!;
  return { ...base, origem: "base" };
}
