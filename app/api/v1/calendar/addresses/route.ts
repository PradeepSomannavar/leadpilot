import { requireSupportWrite } from "@/lib/impersonate/support";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { mergeAddresses, normalizeAddress, MAX_ADDRESS_LENGTH } from "@/lib/calendar/addresses";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

const busca = z.object({ q: z.string().max(100).optional() });
const body = z.object({
  address: z.string().trim().min(1).max(MAX_ADDRESS_LENGTH),
});

function ilike(q: string | undefined): string | undefined {
  const term = q?.replace(/[%_]/g, "").trim();
  return term ? `%${term}%` : undefined;
}

export async function GET(req: Request) {
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "agenda" });
  if (!auth.ok) return auth.response;
  const input = busca.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!input.success) return fail("validation_failed", "Confira a busca.", 422, { requestId });

  const db = await createClient();
  const org = auth.org.orgId;
  const like = ilike(input.data.q);

  const savedQuery = db.from("calendar_locations").select("address").eq("organization_id", org);
  const tiposQ = db
    .from("calendar_event_types")
    .select("location_details")
    .eq("organization_id", org)
    .not("location_details", "is", null);
  const usadosQ = db
    .from("calendar_appointments")
    .select("location_details")
    .eq("organization_id", org)
    .not("location_details", "is", null);

  const [savedAddresses, tipos, usados] = await Promise.all([
    (like ? savedQuery.ilike("address", like) : savedQuery).order("address").limit(50),
    (like ? tiposQ.ilike("location_details", like) : tiposQ).limit(50),
    (like ? usadosQ.ilike("location_details", like) : usadosQ)
      .order("starts_at", { ascending: false })
      .limit(50),
  ]);
  if (savedAddresses.error || tipos.error || usados.error) {
    return fail("internal_error", "Couldn't load the addresses.", 500, { requestId });
  }

  return ok(
    {
      addresses: mergeAddresses(
        (savedAddresses.data ?? []).map((l) => l.address),
        [
          ...(tipos.data ?? []).map((t) => t.location_details ?? ""),
          ...(usados.data ?? []).map((a) => a.location_details ?? ""),
        ],
        input.data.q ?? "",
      ),
    },
    { requestId },
  );
}

export async function POST(req: Request) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "agenda" });
  if (!auth.ok) return auth.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Check the address.", 422, { requestId });

  const address = normalizeAddress(parsed.data.address);
  const db = await createClient();
  const { data, error } = await db
    .from("calendar_locations")
    .insert({
      organization_id: auth.org.orgId,
      address,
      created_by: auth.user.id,
    })
    .select("address")
    .single();

  if (error?.code === "23505") {
    return ok({ address, already_saved: true }, { requestId });
  }
  if (error) {
    return fail("internal_error", "Couldn't save the address.", 500, { requestId });
  }

  void audit({
    action: "calendar.address_saved",
    organizationId: auth.org.orgId,
    actorUserId: auth.user.id,
    requestId,
    resourceType: "calendar_location",
    metadata: { address },
  });
  return ok({ address: data?.address ?? address, already_saved: false }, { status: 201, requestId });
}
