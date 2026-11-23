import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  criarTabelaDeValores,
  listarTabelasDeValores,
} from "@/lib/tabela-de-valores/store";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

/** TABELAS DE VALORES DE NEGOCIAÇÃO — listar e criar (issue #4612, fatia 1). */
const createSchema = z.object({
  nome: z.string().trim().min(2).max(120),
  descricao: z.string().trim().max(500).nullish(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "tabela_de_valores",
    role: "viewer",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;

  const tables = await listarTabelasDeValores(getRequestPool(), authz.organizationId);
  return ok({ tabelas: tables }, { requestId, headers });
}

export async function POST(req: NextRequest): Promise<Response> {
  const support = await requireSupportWrite();
  if (support) return support;
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "tabela_de_valores",
    role: "admin",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const cap = await tetoDeEscritaDoToken(authz, "tabela_de_valores", requestId);
  if (cap) return cap;
  const t = (text: string) => traduzir(text, authz.idioma ?? "en");
  // As with prospecting imports, creating a price table is a
  // UI operation.
  if (authz.via === "token")
    return fail("forbidden", t("Creating a price table requires the screen."), 403, {
      requestId,
      headers,
    });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("validation_failed", t("Send a JSON with the table name."), 422, {
      requestId,
      headers,
    });
  }
  const fields = createSchema.safeParse(body);
  if (!fields.success)
    return fail("validation_failed", t("Check the table name."), 422, {
      requestId,
      headers,
      details: fields.error.flatten().fieldErrors as Record<string, unknown>,
    });

  const table = await criarTabelaDeValores(
    getRequestPool(),
    authz.organizationId,
    fields.data,
    authz.actor.type === "user" ? authz.actor.id : null,
  );
  await audit({
    action: "tabela_de_valores.criada",
    organizationId: authz.organizationId,
    actorUserId: authz.actor.type === "user" ? authz.actor.id : null,
    resourceType: "tabela_de_valores",
    resourceId: table.id,
    metadata: { nome: table.nome },
    requestId,
  });
  return ok({ id: table.id, nome: table.nome }, { requestId, headers });
}
