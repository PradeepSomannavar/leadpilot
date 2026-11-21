/**
 * GET /api/v1/voice/events — relay SSE do pareamento de chamada de voz pro
 * navegador (spec §4.2/§5.1). Escopo único:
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
  // Sem sessão ainda não é erro: é o primeiro pareamento, e a stream precisa
  // estar aberta antes de a sessão existir. O nome fecha a lacuna.
  const nossas = new Set<string>(session ? [session.wacallsSessionId] : []);
  const nome = nomeDaSessaoDeVoz(activeOrg.orgId);
  // A sessão cujo QR está na tela agora. "Venceu" só vale para ELA:
  let sessaoDoQrNaTela: string | null = null;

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
      // Sem este primeiro byte, os headers desta resposta ficam retidos pelo
      // Next até o corpo produzir ALGO — e o corpo só produz algo quando um …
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
              const lista = Array.isArray(ev["sessions"])
                ? (ev["sessions"] as Array<Record<string, unknown>>)
                : [];
              for (const s of lista) {
                if (s["name"] === nome && typeof s["id"] === "string") nossas.add(s["id"]);
              }
              continue;
            }
            if (ev["type"] !== "auth-state") continue;
            if (typeof ev["sessionId"] !== "string" || !nossas.has(ev["sessionId"])) continue;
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
              sessaoDoQrNaTela = ev["sessionId"];
              continue;
            }
            // O whatsmeow encerrou o canal de QR sem leitura (`startPairing`,
            // caso "timeout" → `setAuth(logged_out)`).
            if (ev["state"] === "logged_out" && ev["sessionId"] === sessaoDoQrNaTela) {
              controller.enqueue(encoder.encode(sseLine({ type: "expired" })));
              controller.close();
              reader.cancel().catch(() => {});
              return;
            }
          }
        }
        controller.close();
      } catch {
        // Erro no meio do laço (um QR que não codifica, um enqueue sobre
        // stream já fechada) fecha a ponta do navegador — e precisa fechar a de …
        reader.cancel().catch(() => {});
        try {
          controller.close();
        } catch {
          // stream já fechada — nada a fazer
        }
      }
    },
    cancel() {
      // O body está travado pelo reader; só ele consegue cancelar a conexão.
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
