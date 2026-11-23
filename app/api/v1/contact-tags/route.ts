/**
 * Contact suggestions: preserve compatibility without search; with search, read a page
 * from the curated and in-use vocabulary using the session and RLS.
 */
import { randomUUID } from "node:crypto";
import { tagsPageQuerySchema, tagsPageResultSchema } from "@/lib/schemas/tags";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { normalizarTag } from "@/lib/contacts/tag-normalizada";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// ponytail: read only the latest 1000 tagged contacts (PostgREST does not support
// `distinct unnest`); suggestions can omit a rare tag used by an older contact.
const CONTACTS_READ = 1000;
const MAX_TAGS = 200;

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  if (_req.nextUrl.searchParams.has("busca")) {
    const query = tagsPageQuerySchema.safeParse({ busca: _req.nextUrl.searchParams.get("busca") });
    if (!query.success) return fail("validation_failed", "Check the search and the page.", 422, { requestId });
    const { data: result, error: readError } = await supabase.rpc("fn_vocabulario_de_tags_pagina", {
      p_org: authz.org.orgId, p_busca: query.data.busca, p_offset: 0, p_limit: 200,
    });
    const parsed = tagsPageResultSchema.safeParse(result);
    if (readError || !parsed.success) return fail("internal_error", "We couldn't load the tags.", 500, { requestId });
    const tags = [...new Set(parsed.data.items.map(row => row.tag.trim().toLowerCase().slice(0,40)))];
    return ok(tags, { requestId, meta: { total: parsed.data.total, has_more: parsed.data.total > tags.length } });
  }

  const { data, error } = await supabase
    .from("contacts")
    .select("tags")
    .eq("organization_id", authz.org.orgId)
    .neq("tags", "{}")
    .order("updated_at", { ascending: false })
    .limit(CONTACTS_READ);
  // PROPAGATE the failure: an empty list would report "no tags" despite the error.
  if (error) {
    logger.error("contact-tags: leitura das tags do contato falhou", {
      requestId,
      orgId: authz.org.orgId,
      cause: error.message,
    });
    return fail("internal_error", "We couldn't load the tags.", 500, { requestId });
  }

  // NORMALIZED using the same function the editor uses on write: the chip
  // label must show exactly what clicking it will save.
  const count = new Map<string, number>();
  for (const contact of data ?? []) {
    for (const crua of contact.tags ?? []) {
      const tag = normalizarTag(crua);
      if (tag === "") continue;
      count.set(tag, (count.get(tag) ?? 0) + 1);
    }
  }
  const tags = [...count]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR"))
    .map(([tag]) => tag)
    .slice(0, MAX_TAGS);
  return ok(tags, { requestId });
}
