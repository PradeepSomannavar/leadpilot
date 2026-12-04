/** GET /api/v1/contacts/compare?ids=<uuid>,<uuid> — two contact records side by side (Spec 31, PR A). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { nomeDoContatoParaComparar } from "@/lib/contacts/duplicados";
import { linksParaExibir } from "@/lib/leads/links-de-contato";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const PROFILE_COLUMNS =
  "id, name, display_name, address_book_name, email, phone_number, source, source_metadata, custom_fields, created_at, last_activity_at, is_merged_into, is_anonymized";

/** Exactly two different records. UUIDs are case-insensitive: comparison ignores capitalization. */
const comparisonIds = z
  .array(z.string().uuid())
  .length(2)
  // `refine` runs even when `length(2)` has already failed (a non-fatal Zod issue):
  // with only one ID, `ids[1]` is `undefined` — hence `?.`.
  .refine((ids) => ids[0]?.toLowerCase() !== ids[1]?.toLowerCase(), {
    message: "The two profiles must be different.",
  });

interface ProfileRow {
  id: string;
  name: string | null;
  display_name: string | null;
  address_book_name: string | null;
  email: string | null;
  phone_number: string | null;
  source: string | null;
  source_metadata: Record<string, unknown> | null;
  custom_fields: Record<string, unknown> | null;
  created_at: string;
  last_activity_at: string | null;
  is_merged_into: string | null;
  is_anonymized: boolean;
}

interface Prospecting {
  categorias: string[];
  enderecos: string[];
  sites: string[];
  redes: string[];
  emails: string[];
  telefones: string[];
  maps: string[];
}

/** Non-empty, trimmed text — or `null`. The prospecting JSON is not trusted to have a specific shape. */
function textFrom(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function listFrom(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(textFrom).filter((v): v is string => v !== null);
}

/**
 * Combines prospecting data found for the record without duplicates. A record may have
 * multiple candidates (different campaigns): each candidate's findings go into the same list.
 */
function prospectingFrom(candidates: Array<{ contact_id: string; data: unknown }>, contactId: string): Prospecting {
  const categories = new Set<string>();
  const addresses = new Set<string>();
  const websites = new Set<string>();
  const socialNetworks = new Set<string>();
  const emails = new Set<string>();
  const phones = new Set<string>();
  const maps = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.contact_id !== contactId) continue;
    const data = (candidate.data ?? {}) as Record<string, unknown>;
    const category = textFrom(data.category);
    if (category) categories.add(category);
    const address = textFrom(data.address);
    if (address) addresses.add(address);
    const website = textFrom(data.website);
    if (website) websites.add(website);
    for (const social of listFrom(data.socials)) socialNetworks.add(social);
    for (const email of listFrom(data.emails)) emails.add(email);
    const phone = textFrom(data.phone);
    if (phone) phones.add(phone);
    const map = textFrom(data.maps_url);
    if (map) maps.add(map);
  }
  return {
    categorias: [...categories],
    enderecos: [...addresses],
    sites: [...websites],
    redes: [...socialNetworks],
    emails: [...emails],
    telefones: [...phones],
    maps: [...maps],
  };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const user = await loadAuthUser();
  if (!user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const activeOrg = await apiActiveOrganization(user, requestId);
  if (!activeOrg.ok) return activeOrg.response;
  const org = activeOrg.org;
  if (!org) {
    return fail("forbidden_tenant", "Active organization not resolved.", 403, { requestId });
  }

  const requestedIds = (new URL(req.url).searchParams.get("ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedIds = comparisonIds.safeParse(requestedIds);
  if (!parsedIds.success) {
    return fail("validation_error", "Compare exactly two different profiles: ?ids=<id>,<id>.", 422, {
      requestId,
    });
  }
  const ids = parsedIds.data.map((id) => id.toLowerCase());

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contacts")
    .select(PROFILE_COLUMNS)
    .eq("organization_id", org.orgId)
    .in("id", ids);
  if (error) {
    return fail("internal_error", "Couldn't read the profiles.", 500, { requestId });
  }

  // Merged and anonymized records cannot be compared: the first has become another record, the second
  // no longer has data. Both count as not found.
  const readable = ((data ?? []) as unknown as ProfileRow[]).filter(
    (c) => c.is_merged_into === null && !c.is_anonymized,
  );
  const byId = new Map(readable.map((c) => [c.id, c] as const));
  const profiles = ids.map((id) => byId.get(id)).filter((c): c is ProfileRow => c !== undefined);
  if (profiles.length < 2) {
    return fail("not_found", "One of the profiles isn't available for comparison.", 404, { requestId });
  }

  // Conversations and deals: exact counts, filtered by the session's organization.
  const counts = new Map<string, { conversas: number; negocios: number }>();
  for (const profile of profiles) {
    const [conversations, deals] = await Promise.all([
      supabase
        .from("conversations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.orgId)
        .eq("contact_id", profile.id),
      supabase
        .from("crm_leads")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org.orgId)
        .eq("contact_id", profile.id),
    ]);
    if (conversations.error || deals.error) {
      return fail("internal_error", "Couldn't count conversations and deals.", 500, { requestId });
    }
    counts.set(profile.id, { conversas: conversations.count ?? 0, negocios: deals.count ?? 0 });
  }

  // Prospecting: use the admin client only for IDs just read by the SESSION, and only in
  // the session's organization. No new grant on `prospecting_candidates` (C17).
  const readIds = profiles.map((profile) => profile.id);
  const { data: candidates, error: prospectingError } = await createAdminClient()
    .from("prospecting_candidates")
    .select("contact_id, data")
    .eq("organization_id", org.orgId)
    .in("contact_id", readIds);
  if (prospectingError) {
    return fail("internal_error", "Couldn't read the prospecting data.", 500, { requestId });
  }
  const prospectingFindings = (candidates ?? []) as Array<{ contact_id: string; data: unknown }>;

  return ok(
    {
      contatos: profiles.map((profile) => {
        const count = counts.get(profile.id) ?? { conversas: 0, negocios: 0 };
        return {
          id: profile.id,
          nome: nomeDoContatoParaComparar(profile),
          name: profile.name,
          display_name: profile.display_name,
          address_book_name: profile.address_book_name,
          phone_number: profile.phone_number,
          email: profile.email,
          source: profile.source,
          maps_url: textFrom(profile.source_metadata?.["maps_url"]),
          created_at: profile.created_at,
          last_activity_at: profile.last_activity_at,
          conversas: count.conversas,
          negocios: count.negocios,
          links: linksParaExibir(profile.custom_fields),
          prospeccao: prospectingFrom(prospectingFindings, profile.id),
        };
      }),
    },
    { requestId },
  );
}
