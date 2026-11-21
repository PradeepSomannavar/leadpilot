/** GET/PUT /api/v1/voice/opt-in — a chamada de voz desta organização está ligada? */
import type { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { env } from "@/lib/env";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { despareaVoz } from "@/lib/voice/desparear";
import { lerEscolhaDaOrg } from "@/lib/voice/guarda";
import { estadoDaVoz, instalacaoOfereceVoz } from "@/lib/voice/opt-in";
import { getWacallsClient, wacallsFriendlyError } from "@/lib/wacalls/client";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "org_voice_calls" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const db = await createClient();

  // Falha FECHADA na informação de estado: dizer "ligada" porque a leitura
  // estourou faria a tela oferecer parear um número cujo consentimento ninguém …
  let escolha, riscoAceitoEm;
  try {
    ({ escolha, riscoAceitoEm } = await lerEscolhaDaOrg(db, org.orgId));
  } catch (err) {
    return fail("read_failed", err instanceof Error ? err.message : String(err), 500, {
      requestId,
    });
  }

  const estado = estadoDaVoz(escolha, instalacaoOfereceVoz(env.WACALLS_API_BASE_URL));

  return ok(
    { ...estado, riscoAceitoEm, podeEditar: roleAtLeast(org.role, "admin") },
    { requestId },
  );
}

const corpoDoPut = z.object({
  enabled: z.boolean(),
  /** Ligar exige aceitar o risco EXPLICITAMENTE, no mesmo corpo. */
  riscoAceito: z.boolean().optional(),
});

export async function PUT(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", { requestId, resource: "org_voice_calls" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;

  const parsed = corpoDoPut.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, {
      requestId,
      details: parsed.error.issues,
    });
  }
  const corpo = parsed.data;

  if (corpo.enabled && !corpo.riscoAceito) {
    return fail(
      "voice_risco_nao_aceito",
      t(
        "To turn on voice calling, you need to accept the risk of linking a second device to your number.",
      ),
      422,
      { requestId },
    );
  }

  // Ligar num ambiente sem o serviço grava uma escolha que não vira capacidade
  // nenhuma, e a tela mostraria "ligada" com o botão de parear devolvendo 503. …
  if (corpo.enabled && !instalacaoOfereceVoz(env.WACALLS_API_BASE_URL)) {
    return fail(
      "voice_indisponivel_na_instalacao",
      t(
        "Voice calling isn't available on this server. Whoever administers the installation needs to enable it first.",
      ),
      503,
      { requestId },
    );
  }

  const db = await createClient();

  // ═══ DESLIGAR DESCONECTA DE VERDADE ═══
  let aparelhoDesconectado = false;
  if (!corpo.enabled) {
    const wacalls = getWacallsClient();
    if (wacalls) {
      try {
        const resultado = await despareaVoz(db, wacalls, org.orgId);
        aparelhoDesconectado = resultado.desapareado;
        if (resultado.desapareado) {
          void audit({
            action: "voice.session_unpaired",
            actorUserId: user.id,
            organizationId: org.orgId,
            resourceType: "channel_session",
            resourceId: resultado.channelSessionId,
            requestId,
            metadata: { origem: "desligou_a_feature" },
          });
        }
      } catch (err) {
        logger.error("wacalls: desligar a feature não conseguiu desparear", {
          request_id: requestId,
          organization_id: org.orgId,
          error: err instanceof Error ? err.message : String(err),
        });
        return fail("wacalls_error", wacallsFriendlyError(err), 502, { requestId });
      }
    }
    // `wacalls === null` (instalação sem o serviço) NÃO bloqueia o desligamento:
    // não há a quem pedir o logout, e impedir a organização de registrar que não
    // quer mais a feature seria prendê-la na decisão por causa da configuração
    // de outra pessoa.
  }

  const agora = new Date().toISOString();
  const { data: gravado, error } = await db
    .from("org_voice_calls")
    .upsert(
      {
        organization_id: org.orgId,
        enabled: corpo.enabled,
        // Desligar não apaga quem aceitou: o rastro de que alguém autorizou
        // aquilo um dia é o que responde "quem foi" depois de um bloqueio.
        ...(corpo.enabled ? { risco_aceito_em: agora, risco_aceito_por: user.id } : {}),
        updated_at: agora,
      },
      { onConflict: "organization_id" },
    )
    .select("enabled, risco_aceito_em")
    .maybeSingle();

  if (error) return fail("save_failed", error.message, 500, { requestId });
  if (!gravado) {
    // Upsert que casa zero linhas devolve SUCESSO no PostgREST — a tela diria
    // "salvo" sem nada ter sido gravado. Mesmo cuidado da rota de guardrails.
    return fail(
      "save_failed",
      t("nothing was saved — check the organization's permissions"),
      500,
      { requestId },
    );
  }

  void audit({
    action: "voice.opt_in_changed",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "org_voice_calls",
    // A chave é a própria organização — não há uuid de recurso a referenciar.
    resourceId: null,
    requestId,
    metadata: { enabled: corpo.enabled },
  });

  // `aparelhoDesconectado` viaja porque a TELA não pode inventá-lo.
  return ok({ ...gravado, aparelhoDesconectado }, { requestId });
}
