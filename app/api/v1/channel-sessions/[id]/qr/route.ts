import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/channel-sessions/[id]/qr — proxies the QR code for ONE specific channel. */
import { NextResponse } from "next/server";

import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { createClient } from "@/lib/supabase/server";
import { withRequestId } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const { id } = await params;

  const user = await loadAuthUser();
  if (!user) return withRequestId(new NextResponse(null, { status: 401 }), _req);
  const activeResult = await apiActiveOrganization(user);
  if (!activeResult.ok) return activeResult.response;
  const activeOrg = activeResult.org;
  if (!activeOrg) return withRequestId(new NextResponse(null, { status: 403 }), _req);

  const supabase = await createClient();
  const querySession = (columns: string) =>
    supabase
      .from("channel_sessions")
      .select(columns)
      .eq("organization_id", activeOrg.orgId)
      .eq("id", id)
      .maybeSingle();
  // Tolerant of a missing column: on a clone without migration 0106, nothing is
  // archived, and requiring the column here would remove the QR from someone pairing now …
  const { data: sessionRaw } = await queryTolerantToMissingArchived(
    () => querySession(`waha_session_name, ${ARCHIVED_AT}`),
    () => querySession("waha_session_name"),
  );
  const session = sessionRaw as {
    waha_session_name: string | null;
    archived_at?: string | null;
  } | null;
  if (!session) return withRequestId(new NextResponse(null, { status: 404 }), _req);
  // 409, not 404: the channel EXISTS in the organization — it was deleted. The body is empty
  // because this is consumed by an <img>; the header is for whoever is debugging.
  if (session.archived_at) {
    return withRequestId(new NextResponse(null, {
      status: 409,
      headers: { "x-channel-state": "archived" },
    }), _req);
  }
  // Official channels don't pair by QR: `waha_session_name` is NULL due to a CHECK constraint.
  if (!session.waha_session_name) {
    return withRequestId(new NextResponse(null, {
      status: 409,
      headers: { "x-channel-state": "no-session" },
    }), _req);
  }

  const baseUrl = process.env.WAHA_API_BASE_URL;
  const apiKey = process.env.WAHA_API_KEY;
  if (!baseUrl || !apiKey || apiKey === "dev_plaintext_change_me") {
    return withRequestId(new NextResponse(null, { status: 503 }), _req);
  }

  const upstream = await fetch(
    `${baseUrl}/api/${encodeURIComponent(session.waha_session_name)}/auth/qr?format=image`,
    { headers: { "X-Api-Key": apiKey }, cache: "no-store" },
  );
  if (!upstream.ok) {
    return withRequestId(new NextResponse(null, {
      status: upstream.status,
      headers: { "x-waha-status": String(upstream.status) },
    }), _req);
  }

  const ct = upstream.headers.get("content-type") ?? "image/png";
  const buf = await upstream.arrayBuffer();
  return withRequestId(new NextResponse(buf, {
    status: 200,
    headers: { "content-type": ct, "cache-control": "no-store, max-age=0" },
  }), _req);
}
