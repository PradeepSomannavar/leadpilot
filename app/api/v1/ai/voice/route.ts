import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET   /api/v1/ai/voice — the organization's voice (voice_id/model_id + what's
 * available on the ElevenLabs credential) and PATCH to change it.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { loadEnv } from "@/lib/agent-engine/env";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/run-model-call";
import {
  listProviderVoices,
  buildVoiceCatalog,
  type ProviderVoice,
} from "@/lib/ai/voice/provider-catalog";
import { VOICE_ID_PATTERN } from "@/lib/ai/voice/voice-id";

export const dynamic = "force-dynamic";

interface VoiceSettings {
  voice_id?: string;
  model_id?: string;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const admin = createAdminClient();

  const [{ data: orgRow }, { data: credentials }] = await Promise.all([
    admin.from("organizations").select("settings").eq("id", org.orgId).maybeSingle(),
    admin
      .from("ai_provider_credentials")
      .select("id, label, models_available, validated_at")
      .eq("organization_id", org.orgId)
      .eq("provider", "elevenlabs")
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
  ]);

  const orgSettings = (orgRow?.settings ?? null) as { voice?: VoiceSettings; voz?: VoiceSettings } | null;
  const voice = (orgSettings?.voice ?? orgSettings?.voz ?? {}) as VoiceSettings;

  // Voices from ALL active ElevenLabs credentials, without duplicates — the
  // ordinary operator has one, but nothing prevents a second (e.g.:
  const availableVoices = [
    ...new Set((credentials ?? []).flatMap((c) => c.models_available ?? [])),
  ];

  // `models_available` only has the id. Issue #4260's request is to see name and language — and,
  // mainly, to see voices that credential validation never listed. …
  const hasCredential = (credentials ?? []).some((c) => c.validated_at !== null);
  let catalog: ProviderVoice[] = availableVoices.map((id) => ({ id, nome: id, idioma: null }));
  let catalogCameFromProvider = false;
  if (hasCredential) {
    let apiKey: string | null = null;
    try {
      const elevenlabs = await resolveOrgLlmConfig(
        getRequestPool(),
        llmEdgeConfigFromEnv(loadEnv()),
        org.orgId,
        { provider: "elevenlabs" },
      );
      apiKey = elevenlabs.apiKey;
    } catch {
      apiKey = null;
    }
    if (apiKey !== null) {
      const keyForLookup = apiKey;
      const built = await buildVoiceCatalog({
        idsDaCredencial: availableVoices,
        buscar: () => listProviderVoices(keyForLookup),
      });
      catalog = built.catalogo;
      catalogCameFromProvider = built.veioDoProvedor;
    }
  }

  return ok(
    {
      voiceId: voice.voice_id ?? null,
      modelId: voice.model_id ?? null,
      vozesDisponiveis: availableVoices,
      catalogo: catalog,
      catalogoVeioDoProvedor: catalogCameFromProvider,
      temCredencial: hasCredential,
    },
    { requestId },
  );
}

const patchBody = z.object({
  // Format, not catalog: an id outside the list is valid (#4260, item 2).
  voice_id: z.string().trim().regex(VOICE_ID_PATTERN),
  model_id: z.string().trim().min(1).max(200).nullable().optional(),
});

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = patchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { requestId, details: parsed.error.issues });
  }
  const body = parsed.data;

  const admin = createAdminClient();

  // MERGE, never overwrite — same reason as the `settings.llm` PATCH
  // (`app/api/v1/ai/providers/route.ts`):
  const { data: currentOrg } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();

  const currentSettings = ((currentOrg?.settings ?? {}) as Record<string, unknown>) || {};
  // Found in code review: this used to make `model_id` disappear on
  // ANY save — the only screen that calls this PATCH (`CartaoDeVoz`) sends …
  const currentVoice = (currentSettings.voice ?? currentSettings.voz ?? {}) as VoiceSettings;
  const modelIdFinal = body.model_id !== undefined ? body.model_id : currentVoice.model_id ?? null;
  const nextVoice = {
    voice_id: body.voice_id,
    ...(modelIdFinal ? { model_id: modelIdFinal } : {}),
  };
  const settings = {
    ...currentSettings,
    voice: nextVoice,
    voz: nextVoice,
  };

  // Same reason as the sibling PATCH: RLS of `organizations` only lets platform
  // admin write with the session client — the `.eq("id", org.orgId)` here is …
  const { data: saved, error } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", org.orgId)
    .select("settings")
    .maybeSingle();

  if (error || !saved) {
    return fail("internal_error", t("Error saving the voice."), 500, { requestId });
  }

  void audit({
    action: "ai.voice_settings_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    requestId,
    metadata: { voice_id: body.voice_id, model_id: body.model_id ?? null },
  });

  return ok({ voiceId: body.voice_id, modelId: body.model_id ?? null }, { requestId });
}
