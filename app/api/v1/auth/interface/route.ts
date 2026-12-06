import { randomUUID } from "node:crypto";
import { requireRole } from "@/lib/auth/require-role";
import { readInterface } from "@/lib/navigation/interface";
import { ok } from "@/lib/api/wrappers";
export const dynamic = "force-dynamic";
/** Own context only. An invalid Realtime payload invalidates; it never authorizes. */
export async function GET() {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "interface" });
  if (!authz.ok) return authz.response;
  const settings = readInterface(authz.org.interface_settings).settings;
  const response = ok(
    {
      organization_id: authz.org.orgId,
      // The name alongside the ID: this is what the #2335 notice shows on screen — a raw UUID
      // in the notice is exactly the defect fixed by `no_active_org` …
      organization_name: authz.org.name,
      interface_settings: settings,
      signature: JSON.stringify(settings),
    },
    { requestId },
  );
  response.headers.set("Cache-Control", "no-store");
  return response;
}
