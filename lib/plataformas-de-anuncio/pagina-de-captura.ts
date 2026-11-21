/** As peças de NAVEGADOR das rotas públicas de captura de clique. */
import { NextResponse, type NextRequest } from "next/server";

import { ipDoCliente } from "@/lib/http/ip-do-cliente";

/** Mesma lição de `lib/auth/rate-limit.ts`: sem IP identificável, não conta —
 * um balde global aqui trancaria a landing page da instalação inteira. */
export function clientIp(req: NextRequest): string | null {
  return ipDoCliente(req.headers);
}

/**
 * O texto pré-preenchido quando NÃO há ref para embutir (hit sem o que
 * capturar, ou falha ao gravar a linha do clique).
 */
export { textoSemRef } from "./texto-do-ref";

export function whatsAppUrl(whatsappE164: string, mensagem: string): string {
  const digitos = whatsappE164.replace(/\D/g, "");
  return `https://wa.me/${digitos}?text=${encodeURIComponent(mensagem)}`;
}

/**
 * A página de saída para todo caminho que não é o feliz. Sem CSS de marca —
 * é intencionalmente neutra, porque o dono da organização é quem decide como …
 */
export function paginaDeSaida(destino: string | null): NextResponse {
  if (destino) {
    return NextResponse.redirect(destino, { status: 302 });
  }
  return new NextResponse(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link unavailable</title></head><body style="font-family:system-ui,sans-serif;padding:2rem;text-align:center;color:#333"><p>This link isn't available right now.</p></body></html>`,
    { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
  );
}
