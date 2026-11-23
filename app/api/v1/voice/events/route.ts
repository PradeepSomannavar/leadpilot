/**
 * GET /api/v1/voice/events — SSE relay of the voice call pairing to the
 * browser (spec §4.2/§5.1). Single scope:
 */
import { randomUUID } from "node:crypto";

import QRCode from "qrcode";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { resolveWacallsSession } from "@/lib/wacalls/session";
import { getWacallsClient } from "@/lib/wacalls/client";
import { nomeDaSessaoDeVoz } from "@/lib/wacalls/nome-da-sessao";
import { env } from "@/lib/env";
import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

function sseLine(data: unknown): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  if (!getWacallsClient()) {
    return comIdDaRequisicao(new Response(null, { status: 503 }), requestId);
  }

  const supabase = await createClient();
  const session = await resolveWacallsSession(supabase, activeOrg.orgId);
  // No session yet is not an error: it is the first pairing, and the stream must
  // be open before the session exists. The name closes the gap.
  const ours = new Set<string>(session ? [session.wacallsSessionId] : []);
  const sessionName = nomeDaSessaoDeVoz(activeOrg.orgId);
  // The session whose QR is on screen now. "Expired" only applies to IT:
  let qrSessionOnScreen: string | null = null;

  const upstream = await fetch(`${env.WACALLS_API_BASE_URL}/api/events`, {
    headers: {
      "X-Client-Id": `web_${activeOrg.orgId.slice(0, 8)}`,
      Authorization: `Bearer ${env.WACALLS_API_TOKEN.trim()}`,
    },
  });
  if (!upstream.ok || !upstream.body) {
    return comIdDaRequisicao(new Response(null, { status: 502 }), requestId);
  }

  const reader = upstream.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let buf = "";
      // Without this first byte, this response's headers are held by
      // Next until the body produces SOMETHING — and the body only produces something when an …
      controller.enqueue(encoder.encode(": conectado\n\n"));
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (!payload) continue;
            let ev: Record<string, unknown>;
            try {
              ev = JSON.parse(payload) as Record<string, unknown>;
            } catch {
              continue;
            }
            if (ev["type"] === "session-list") {
              const list = Array.isArray(ev["sessions"])
                ? (ev["sessions"] as Array<Record<string, unknown>>)
                : [];
              for (const s of list) {
                if (s["name"] === sessionName && typeof s["id"] === "string") ours.add(s["id"]);
              }
              continue;
            }
            if (ev["type"] !== "auth-state") continue;
            if (typeof ev["sessionId"] !== "string" || !ours.has(ev["sessionId"])) continue;
            const paired = ev["paired"] === true;
            const qr = typeof ev["qr"] === "string" ? ev["qr"] : null;
            if (paired) {
              controller.enqueue(encoder.encode(sseLine({ type: "paired" })));
              controller.close();
              reader.cancel().catch(() => {});
              return;
            }
            if (qr) {
              const dataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
              controller.enqueue(encoder.encode(sseLine({ type: "qr", dataUrl })));
              qrSessionOnScreen = ev["sessionId"];
              continue;
            }
            // whatsmeow closed the QR channel without a read (`startPairing`,
            // "timeout" case → `setAuth(logged_out)`).
            if (ev["state"] === "logged_out" && ev["sessionId"] === qrSessionOnScreen) {
              controller.enqueue(encoder.encode(sseLine({ type: "expired" })));
              controller.close();
              reader.cancel().catch(() => {});
              return;
            }
          }
        }
        controller.close();
      } catch {
        // An error in the middle of the loop (a QR that does not encode, an enqueue on
        // an already closed stream) closes the browser end — and must close the …
        reader.cancel().catch(() => {});
        try {
          controller.close();
        } catch {
          // stream already closed — nothing to do
        }
      }
    },
    cancel() {
      // The body is locked by the reader; only it can cancel the connection.
      reader.cancel().catch(() => {});
    },
  });

  return comIdDaRequisicao(new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  }), requestId);
}
