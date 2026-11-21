import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { canalDesativado } from "@/lib/channels/desativado";
import { sincronizarAvisoDePausa } from "@/lib/channels/central-de-pausa";

export const dynamic = "force-dynamic";

/** AÇÃO EM LOTE da Central de Conexões (issue #2387). */

/** Mesmo teto do lote de leads (`AT-06`): instalação típica tem dezenas. */
export const MAX_LOTE = 50;

const loteSchema = z
  .object({
    disabled: z.boolean(),
    ids: z.array(z.uuid()).min(1).max(MAX_LOTE),
  })
  .strict();

/** O que a ação em lote fez — a conta que o toast da tela divulga. */
export type ResultadoDoLoteDePausa = {
  /** Estado pedido (`true` = pausar, `false` = retomar). */
  disabled: boolean;
  /** Ids recebidos, depois de deduplicar. */
  pedidos: number;
  /** Mudaram agora (uma RPC e um audit por canal). */
  alterados: number;
  /** Já estavam no estado alvo: sem RPC, sem audit. */
  jaEstavam: number;
  /** Arquivados: fora da operação, sem erro. */
  arquivados: number;
  /** Ids que não saíram — na ordem em que foram pedidos. */
  falharam: string[];
};

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const auth = await requireRole("admin", {
    requestId,
    resource: "channel_sessions",
    allowPlatformAdmin: true,
  });
  if (!auth.ok) return auth.response;

  const parsed = loteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(
      "validation_failed",
      `Provide disabled and a list of 1 to ${MAX_LOTE} channel ids.`,
      422,
      { requestId },
    );
  }

  // Id repetido no pedido não vira duas escritas nem dois audits: uma ação por
  // canal, e `pedidos` conta o que a tela realmente pediu.
  const ids = [...new Set(parsed.data.ids)];
  const { disabled } = parsed.data;

  const admin = createAdminClient();
  const { data: linhas, error } = await admin
    .from("channel_sessions")
    .select("id, metadata, archived_at")
    .eq("organization_id", auth.org.orgId)
    .in("id", ids);
  if (error) {
    return fail(
      "internal_error",
      "Couldn't read the channels' status. Check that the database is up to date.",
      500,
      { requestId },
    );
  }

  const alterados: string[] = [];
  const jaEstavam: string[] = [];
  const falharam = new Set<string>();
  const encontrados = new Set<string>();
  let arquivados = 0;

  for (const linha of linhas ?? []) {
    const id = String(linha.id);
    encontrados.add(id);
    if (linha.archived_at !== null) {
      // Excluído não pausa nem retoma: fora da operação, sem erro e sem audit.
      arquivados += 1;
      continue;
    }
    if (canalDesativado(linha.metadata) === disabled) {
      // Já no estado alvo: idempotência declarada, não repetida.
      jaEstavam.push(id);
      continue;
    }
    const { data: mudou, error: rpcError } = await admin.rpc("fn_definir_canal_desativado", {
      p_org: auth.org.orgId,
      p_canal: id,
      p_desativado: disabled,
    });
    // `mudou !== 1` cobre o canal arquivado/apagado na corrida entre a leitura
    // e a escrita: a RPC filtra `archived_at is null` e devolve 0 linha.
    if (rpcError || mudou !== 1) {
      falharam.add(id);
      continue;
    }
    alterados.push(id);
    void audit({
      action: disabled ? "channel.disabled" : "channel.enabled",
      actorUserId: auth.user.id,
      organizationId: auth.org.orgId,
      resourceType: "channel_session",
      resourceId: id,
      requestId,
      metadata: { disabled },
    });
  }

  // Id que não voltou na leitura não existe nesta organização (ou nunca
  // existiu): falha nomeada, nunca sucesso falso.
  for (const id of ids) if (!encontrados.has(id)) falharam.add(id);

  // Um item da Central POR canal que mudou (critério 5 da #2389) — a mesma
  // conta do audit:
  const autor = (auth.user.full_name ?? "").trim() || auth.user.email || auth.user.id;
  await Promise.all(
    alterados.map((canal) =>
      sincronizarAvisoDePausa(
        admin,
        { id: canal, organization_id: auth.org.orgId },
        { autor, idioma: auth.user.idioma },
      ),
    ),
  );

  return ok(
    {
      disabled,
      pedidos: ids.length,
      alterados: alterados.length,
      jaEstavam: jaEstavam.length,
      arquivados,
      falharam: ids.filter((id) => falharam.has(id)),
    } satisfies ResultadoDoLoteDePausa,
    { requestId },
  );
}
