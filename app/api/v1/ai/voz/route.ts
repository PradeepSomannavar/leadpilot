import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET   /api/v1/ai/voz — a voz da organização (voice_id/model_id + o que há
 * disponível na credencial ElevenLabs) e PATCH para trocá-la.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { loadEnv } from "@/lib/agent-engine/env";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/run-model-call";
import {
  listarVozesDoProvedor,
  montarCatalogoDeVozes,
  type VozDoProvedor,
} from "@/lib/ai/voz/catalogo-do-provedor";
import { PADRAO_VOICE_ID } from "@/lib/ai/voz/voice-id";

export const dynamic = "force-dynamic";

interface VozSettings {
  voice_id?: string;
  model_id?: string;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const admin = createAdminClient();

  const [{ data: orgRow }, { data: credenciais }] = await Promise.all([
    admin.from("organizations").select("settings").eq("id", org.orgId).maybeSingle(),
    admin
      .from("ai_provider_credentials")
      .select("id, label, models_available, validated_at")
      .eq("organization_id", org.orgId)
      .eq("provider", "elevenlabs")
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
  ]);

  const voz = ((orgRow?.settings as { voz?: VozSettings } | null)?.voz ?? {}) as VozSettings;

  // Vozes de TODAS as credenciais ElevenLabs ativas, sem duplicar — o
  // operador comum tem uma só, mas nada impede uma segunda (ex.:
  const vozesDisponiveis = [
    ...new Set((credenciais ?? []).flatMap((c) => c.models_available ?? [])),
  ];

  // `models_available` só tem id. O pedido do #4260 é ver nome e idioma — e,
  // principalmente, enxergar vozes que a validação da credencial nunca listou. …
  const temCredencial = (credenciais ?? []).some((c) => c.validated_at !== null);
  let catalogo: VozDoProvedor[] = vozesDisponiveis.map((id) => ({ id, nome: id, idioma: null }));
  let catalogoVeioDoProvedor = false;
  if (temCredencial) {
    let chave: string | null = null;
    try {
      const elevenlabs = await resolveOrgLlmConfig(
        getRequestPool(),
        llmEdgeConfigFromEnv(loadEnv()),
        org.orgId,
        { provider: "elevenlabs" },
      );
      chave = elevenlabs.apiKey;
    } catch {
      chave = null;
    }
    if (chave !== null) {
      const chaveParaBuscar = chave;
      const montado = await montarCatalogoDeVozes({
        idsDaCredencial: vozesDisponiveis,
        buscar: () => listarVozesDoProvedor(chaveParaBuscar),
      });
      catalogo = montado.catalogo;
      catalogoVeioDoProvedor = montado.veioDoProvedor;
    }
  }

  return ok(
    {
      voiceId: voz.voice_id ?? null,
      modelId: voz.model_id ?? null,
      vozesDisponiveis,
      catalogo,
      catalogoVeioDoProvedor,
      temCredencial,
    },
    { requestId },
  );
}

const corpoDoPatch = z.object({
  // Formato, não catálogo: um id fora da lista é válido (#4260, item 2).
  voice_id: z.string().trim().regex(PADRAO_VOICE_ID),
  model_id: z.string().trim().min(1).max(200).nullable().optional(),
});

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { user, org } = authz;

  const parsed = corpoDoPatch.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { requestId, details: parsed.error.issues });
  }
  const corpo = parsed.data;

  const admin = createAdminClient();

  // MERGE, nunca sobrescrita — mesma razão do PATCH de `settings.llm`
  // (`app/api/v1/ai/providers/route.ts`):
  const { data: orgAtual } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();

  const settingsAtuais = ((orgAtual?.settings ?? {}) as Record<string, unknown>) || {};
  // Achado na revisão de código: isto fazia `model_id` desaparecer em
  // QUALQUER save — a única tela que chama este PATCH (`CartaoDeVoz`) manda …
  const vozAtual = (settingsAtuais.voz ?? {}) as VozSettings;
  const modelIdFinal = corpo.model_id !== undefined ? corpo.model_id : vozAtual.model_id ?? null;
  const settings = {
    ...settingsAtuais,
    voz: {
      voice_id: corpo.voice_id,
      ...(modelIdFinal ? { model_id: modelIdFinal } : {}),
    },
  };

  // Mesmo motivo do PATCH irmão: RLS de `organizations` só deixa platform
  // admin escrever com o client de sessão — o `.eq("id", org.orgId)` aqui é …
  const { data: gravado, error } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", org.orgId)
    .select("settings")
    .maybeSingle();

  if (error || !gravado) {
    return fail("internal_error", t("Error saving the voice."), 500, { requestId });
  }

  void audit({
    action: "ai.voz_settings_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    requestId,
    metadata: { voice_id: corpo.voice_id, model_id: corpo.model_id ?? null },
  });

  return ok({ voiceId: corpo.voice_id, modelId: corpo.model_id ?? null }, { requestId });
}
