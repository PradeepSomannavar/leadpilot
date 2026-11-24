import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/system/relogio/tick — one clock tick. */
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { executarTickDoRelogio } from "@/lib/relogio/executar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** CONSTANT-TIME comparison, and not `includes()`. */
function bearerValido(req: NextRequest): boolean {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "";
  const provided = bearer || (req.headers.get("x-cron-secret")?.trim() ?? "");
  if (!provided) return false;
  const accepted = [env.INTERNAL_CRON_SECRET, env.INTERNAL_SECRET].filter(Boolean);
  return accepted.some((expected) => {
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/**
 * Through `requireRole`, and not the manual comparison of before: it gains the MFA gate
 * for free — an `aal1` admin session must not be able to trigger manually …
 */
async function adminSession(requestId: string): Promise<boolean> {
  const authz = await requireRole("admin", {
    requestId,
    resource: "system_relogio_tick",
    allowPlatformAdmin: true,
  });
  return authz.ok;
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const viaSecret = bearerValido(req);
  if (!viaSecret && !(await adminSession(requestId))) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  try {
    const result = await executarTickDoRelogio();
    if (result.mexeu) {
      const user = viaSecret ? null : await loadAuthUser();
      void audit({
        action: "relogio.tick_run",
        actorUserId: user?.id,
        organizationId: null,
        bypassedRls: true,
        requestId,
        metadata: { tarefas: result.tarefas.map((t) => ({ id: t.id, ok: t.ok })) },
      });
    }
    return ok(result, { requestId });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return fail("internal_error", detail, 500, { requestId });
  }
}

/** Some external crons only know GET. Same work as the POST. */
export async function GET(req: NextRequest): Promise<Response> {
  return POST(req);
}
