/**
 * GET /api/v1/conversation-tags — canonical conversation tag vocabulary for the
 * active organization (spec 13 §3.3, G3-05). Provides inbox suggestions.
 */
import { randomUUID } from "node:crypto";
import { tagsPageQuerySchema, tagsPageResultSchema } from "@/lib/schemas/tags";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { canonicalConversationTagsSchema } from "@/lib/schemas/settings";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// How many conversations are read to SORT by usage (#3180). The tag list itself
// has no cap here — `fn_tags_de_conversa_em_uso` returns it, with a cap …
const CONVERSATIONS_TO_READ = 1000;

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  if (_req.nextUrl.searchParams.has("busca")) {
    const query = tagsPageQuerySchema.safeParse({ busca: _req.nextUrl.searchParams.get("busca") });
    if (!query.success) return fail("validation_failed", "Check the search and the page.", 422, { requestId });
    const { data: result, error: readError } = await supabase.rpc("fn_vocabulario_de_tags_pagina", {
      p_org: activeOrg.orgId, p_busca: query.data.busca, p_offset: 0, p_limit: 200,
    });
    const parsed = tagsPageResultSchema.safeParse(result);
    if (readError || !parsed.success) return fail("internal_error", "We couldn't load the tags.", 500, { requestId });
    const tags = [...new Set(parsed.data.items.map(row => row.tag.trim().toLowerCase().slice(0,40)))];
    return ok(tags, { requestId, meta: { total: parsed.data.total, has_more: parsed.data.total > tags.length } });
  }

  const { data, error } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const raw = (data?.settings as Record<string, unknown> | null)?.[
    "canonical_conversation_tags"
  ];
  const canonicalTags = canonicalConversationTagsSchema.parse(raw ?? []);

  // Only the canonical vocabulary is curated by hand. Measured on a real
  // installation:
  const { data: inUse, error: usageError } = await supabase.rpc(
    "fn_tags_de_conversa_em_uso",
    { p_org: activeOrg.orgId },
  );
  // Propagate the failure. Swallowing it would pass off the curated vocabulary
  // as the complete list — exactly the misrepresentation this route fixes.
  if (usageError) return fail("internal_error", usageError.message, 500, { requestId });

  const usedTags = (inUse ?? []).map((tagRow: { tag: string }) => tagRow.tag);

  // The conversation tag editor suggests the FIRST entries in this list when
  // the field is empty.
  const { data: conversations, error: countError } = await supabase
    .from("conversations")
    .select("tags")
    .eq("organization_id", activeOrg.orgId)
    .neq("tags", "{}")
    .order("updated_at", { ascending: false })
    .limit(CONVERSATIONS_TO_READ);
  if (countError) {
    // This route promises the complete LIST: the function supplied it using
    // all conversations.
    logger.warn("conversation-tags: contagem de uso falhou; ordem alfabética", {
      requestId,
      orgId: activeOrg.orgId,
      cause: countError.message,
    });
  }
  const count = new Map<string, number>();
  for (const conversation of conversations ?? []) {
    for (const tag of conversation.tags ?? []) {
      count.set(tag, (count.get(tag) ?? 0) + 1);
    }
  }
  // Break ties alphabetically: the organization's SEED tags (zero uses) fall
  // to the bottom in stable order, so identical responses sort the same way.
  const tags = [...new Set([...canonicalTags, ...usedTags])].sort(
    (a, b) => (count.get(b) ?? 0) - (count.get(a) ?? 0) || a.localeCompare(b, "pt-BR"),
  );
  return ok(tags, { requestId });
}
