
import { NextResponse, type NextRequest } from "next/server";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";

/** Mesma lição de `lib/auth/rate-limit.ts`: sem IP identificável, não conta —
 * um balde global aqui trancaria a landing page da instalação inteira. */
export function clientIp(req: NextRequest): string | null {
  return clientIpFromHeaders(req.headers);
}


export { textoSemRef } from "./texto-do-ref";

export function whatsAppUrl(whatsappE164: string, message: string): string {
  const digits = whatsappE164.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/**
 * A página de saída para todo caminho que não é o feliz. Sem CSS de marca —
 * é intencionalmente neutra, porque o dono da organização é quem decide como …
 */
export function paginaDeSaida(destination: string | null): NextResponse {
  if (destination) {
    return NextResponse.redirect(destination, { status: 302 });
  }
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link unavailable</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center;color:#333"><p>This link isn't available right now.</p></body></html>`,
    { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}
