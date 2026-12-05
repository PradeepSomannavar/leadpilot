/**
 * GET /api/v1/mcp-oauth/iniciar/<state> — SHORT LINK the agent sends so the
 * contact can authorize access to their account on an external MCP server …
 */
import { NextResponse, type NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { iniciarAutorizacao, paginaDoDesfecho } from "@/lib/mcp/servidor-externo/do-agente/retorno";
import { createAdminClient } from "@/lib/supabase/admin";
import { withRequestId } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

const LIMIT_PER_IP = 30;
const WINDOW_SECONDS = 60;

function renderPage(status: number, outcome: Parameters<typeof paginaDoDesfecho>[0], req: NextRequest): NextResponse {
  // #4107: the outcome page is also a response under /api/ and carries the ID.
  return withRequestId(
    new NextResponse(paginaDoDesfecho(outcome), {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    }),
    req,
  );
}

export async function GET(req: NextRequest, context: { params: Promise<{ state: string }> }): Promise<NextResponse> {
  const ip = clientIpFromHeaders(req.headers) ?? "sem-ip";
  const rateLimit = await checkRateLimit(`mcp-oauth-iniciar:${ip}`, LIMIT_PER_IP, WINDOW_SECONDS);
  if (!rateLimit.allowed) {
    return withRequestId(new NextResponse(null, { status: 429, headers: { "Retry-After": String(WINDOW_SECONDS) } }), req);
  }
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "mcp_por_agente"))) return withRequestId(new NextResponse(null, { status: 404 }), req);
  const { state } = await context.params;
  const outcome = await iniciarAutorizacao(admin, state);
  if (!outcome.ok) {
    return renderPage(
      outcome.motivo === "pedido_invalido" ? 410 : 503,
      outcome.motivo === "pedido_invalido" ? "pedido_invalido_inicio" : "servidor_indisponivel",
      req,
    );
  }
  return withRequestId(new NextResponse(null, {
    status: 302,
    headers: { Location: outcome.destino, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  }), req);
}
