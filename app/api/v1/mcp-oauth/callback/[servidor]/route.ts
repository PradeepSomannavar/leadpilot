/**
 * GET /api/v1/mcp-oauth/callback/<servidor_id> — callback from the authorization
 * server for an external `oauth_por_contato` MCP server (migration 9095).
 */
import { NextResponse, type NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { paginaDoDesfecho, processarRetorno } from "@/lib/mcp/servidor-externo/do-agente/retorno";
import { createAdminClient } from "@/lib/supabase/admin";
import { withRequestId } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

const LIMIT_PER_IP = 30;
const WINDOW_SECONDS = 60;

const STATUS = {
  autorizado: 200,
  pedido_invalido: 410,
  recusado_pelo_contato: 200,
  servidor_indisponivel: 503,
  troca_falhou: 502,
} as const;

export async function GET(req: NextRequest, context: { params: Promise<{ servidor: string }> }): Promise<NextResponse> {
  const ip = clientIpFromHeaders(req.headers) ?? "sem-ip";
  const rateLimit = await checkRateLimit(`mcp-oauth-callback:${ip}`, LIMIT_PER_IP, WINDOW_SECONDS);
  if (!rateLimit.allowed) {
    return withRequestId(new NextResponse(null, { status: 429, headers: { "Retry-After": String(WINDOW_SECONDS) } }), req);
  }
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "mcp_por_agente"))) return withRequestId(new NextResponse(null, { status: 404 }), req);
  const p = req.nextUrl.searchParams;
  const { servidor: server } = await context.params;
  const outcome = await processarRetorno(admin, {
    servidor: server,
    iss: p.get("iss"),
    state: p.get("state"),
    code: p.get("code"),
    error: p.get("error"),
  });
  return withRequestId(new NextResponse(paginaDoDesfecho(outcome), {
    status: STATUS[outcome],
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  }), req);
}
