import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  MENSAGEM_PROVEDOR_DESLIGADO,
  provedorDesligadoNaInstalacao,
  provedorOferecido,
} from "@/lib/ai/pontos/provedores-oferecidos";
/** GET/PUT /api/v1/ai/providers — the AI configuration of each system point. */
import { enxergaImagem } from "@/lib/ai/pontos/capacidade-em-vigor";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import {
  decidirBinding,
  escolherModeloEconomico,
  EXPLICACAO_DA_ORIGEM,
  PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL,
  PONTOS_DO_AGENTE_PUBLICADO,
  PONTOS_QUE_HERDAM_DO_AGENTE,
  type LinhaDeBinding,
} from "@/lib/ai/pontos/resolver";
import { PAPEIS, PONTOS_DE_IA, PONTO_POR_ID } from "@/lib/ai/pontos/registro";
import { PROVEDORES, ehProvedorSuportado, PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { ehProvedorDeServicoSuportado } from "@/lib/ai/pontos/provedores-de-servico";
import { listarModelosDaAssinaturaOuVazio } from "@/lib/ai/catalogo/modelos-da-assinatura";
import { validarBinding } from "@/lib/ai/pontos/validar-binding";
import { lerAmbiente } from "@/lib/instalacao/ambiente";
import { decidirTranscricao } from "@/lib/messaging/media/escada-de-transcricao";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { temPrecoNoMotor } from "@/lib/agent-engine/edge/llm/pricing";

export const dynamic = "force-dynamic";

interface CatalogModel {
  provider: string;
  model_id: string;
  display_name: string;
  supports_tools: boolean;
  supports_vision: boolean;
  supports_embedding: boolean;
  input_price_per_million_cents: number | null;
  output_price_per_million_cents: number | null;
  context_window: number | null;
}

/** The environment knob of the economic-tier points — the same one `lib/agent-engine/env.ts` reads in the worker. */
function economicPointKnob(pointId: string): string | undefined {
  const envName =
    pointId === "stage_classifier"
      ? "STAGE_CLASSIFIER_MODEL"
      : pointId === "jailbreak_detect"
        ? "JAILBREAK_CLASSIFIER_MODEL"
        : undefined;
  const envValue = envName === undefined ? undefined : process.env[envName]?.trim();
  return envValue ? envValue : undefined;
}

export async function GET(): Promise<Response> {
  const authz = await requireRole("manager", { resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;

  const db = await createClient();

  const [bindingsRes, credsRes, modelsRes, orgRes, agentRes] = await Promise.all([
    db
      .from("ai_purpose_bindings")
      .select("purpose, provider, credential_id, model_id, base_url, is_enabled")
      .eq("organization_id", org.orgId),
    db
      .from("ai_provider_credentials")
      .select("id, provider, label, api_key_last4, validated_at, is_active")
      .eq("organization_id", org.orgId)
      .eq("is_active", true),
    db
      .from("ai_models")
      .select(
        "provider, model_id, display_name, supports_tools, supports_vision, supports_embedding, input_price_per_million_cents, output_price_per_million_cents, context_window",
      )
      .is("deprecated_at", null)
      .order("provider")
      .order("display_name"),
    db.from("organizations").select("settings").eq("id", org.orgId).maybeSingle(),
    db
      .from("ai_agents")
      .select(
        "id, name, published_version_id, versao:ai_agent_versions!ai_agents_published_version_id_fkey(provider, model, credential_id)",
      )
      .eq("organization_id", org.orgId)
      .is("archived_at", null)
      .not("published_version_id", "is", null)
      .limit(1)
      .maybeSingle(),
  ]);

  const bindings = new Map<string, LinhaDeBinding>(
    ((bindingsRes.data ?? []) as LinhaDeBinding[]).map((b) => [b.purpose, b]),
  );

  const llm = ((orgRes.data?.settings as { llm?: Record<string, unknown> } | null)?.llm ??
    {}) as { provider?: string; default_model?: string | null; enabled_models?: unknown };
  const organizationDefault = {
    provider: typeof llm.provider === "string" ? llm.provider : "anthropic",
    defaultModel: typeof llm.default_model === "string" ? llm.default_model : null,
  };

  const version = (agentRes.data as { versao?: { provider: string; model: string; credential_id: string | null } } | null)
    ?.versao;
  const publishedAgent = version
    ? { provider: version.provider, credentialId: version.credential_id, model: version.model }
    : null;

  // ⚠️ THE LIST THE SCREEN DRAWS comes from here, and its `supports_vision` used to come from the
  // column — the same one that disagreed with the engine.
  const globalModels = ((modelsRes.data ?? []) as CatalogModel[]).map((m) => ({
    ...m,
    supports_vision: enxergaImagem({
      provider: m.provider,
      modelId: m.model_id,
      doCatalogo: m.supports_vision,
    }),
  }));
  const hasSubscription = (credsRes.data ?? []).some(
    (credential) => credential.provider === PROVEDOR_POR_ASSINATURA,
  );
  // The subscription listing only FEEDS this screen: if the SIWC catalog API
  // fails, the Credentials screen still opens (with the empty list and the …
  const subscriptionModels = hasSubscription
    ? await listarModelosDaAssinaturaOuVazio(org.orgId)
    : null;
  const allModels = [
    ...globalModels,
    ...(subscriptionModels ?? []).map((m) => ({
      ...m,
      supports_vision: enxergaImagem({
        provider: "openai",
        modelId: m.model_id,
        doCatalogo: m.supports_vision,
      }),
    })),
  ];
  const capabilityByModel = new Map(allModels.map((m) => [`${m.provider}|${m.model_id}`, m]));

  // The screen doesn't decide on its own what the worker decides far away:
  const installationEnv = lerAmbiente();
  const credentials = (credsRes.data ?? []) as { provider: string; validated_at: string | null }[];
  const keyExists = (provider: string): string | null =>
    credentials.some((c) => c.provider === provider && c.validated_at) ||
    installationEnv.chavesDeProvedor[provider] === true
      ? "chave-existente"
      : null;
  const transcricao = await decidirTranscricao({
    conversa:
      organizationDefault.defaultModel !== null
        ? {
            provider: organizationDefault.provider,
            apiKey: keyExists(organizationDefault.provider),
            modelId: organizationDefault.defaultModel,
            // The custom provider's base isn't picked here; it only changes
            // WHERE the call goes, and this side asks WHICH tier runs.
            baseUrl: null,
          }
        : null,
    chaveOpenai: async () => keyExists("openai"),
    // Tier 0: the worker's same criterion — binding enabled on Scribe AND an
    // existing ElevenLabs key.
    elevenlabsEscolhido: async () => {
      const b = bindings.get("transcricao_de_audio");
      return b?.is_enabled && b.provider === "elevenlabs" && keyExists("elevenlabs")
        ? { apiKey: "chave-existente", modelId: b.model_id ?? "scribe_v1" }
        : null;
    },
  });

  const points = PONTOS_DE_IA.map((point) => {
    const decisao = decidirBinding({
      pontoId: point.id,
      binding: bindings.get(point.id) ?? null,
      // Only the points that actually consume the agent. At runtime what signals the
      // inheritance is the PRESENCE of `llmOverride`, and this screen has no such signal …
      agentePublicado:
        PONTOS_DO_AGENTE_PUBLICADO.has(point.id) ||
        PONTOS_DO_AGENTE_COM_ESCOLHA_NO_PAINEL.has(point.id) ||
        PONTOS_QUE_HERDAM_DO_AGENTE.has(point.id)
          ? publishedAgent
          : null,
      // DEBT, not impossibility. The justification here used to say "the web server
      // can't see the worker's env", and that's false:
      modeloDeAmbiente: economicPointKnob(point.id),
      padraoDaOrganizacao: organizationDefault,
      // The SAME economic choice as the seam (`binding-do-ponto.ts`), over the same
      // catalog and the same enabled-models restriction — otherwise the screen …
      economicoDoProvedor: (provider, currentModel) =>
        escolherModeloEconomico(
          modelsRes.data ?? [],
          provider,
          currentModel,
          Array.isArray(llm.enabled_models)
            ? llm.enabled_models.filter((m): m is string => typeof m === "string")
            : [],
          temPrecoNoMotor,
        ),
      // The ladder only changes the answer of the point it governs; the resolver
      // reads it only in `fixo.escada`.
      transcricao,
    });
    const cacheKey = `${decisao.provider}|${decisao.modelId ?? ""}`;
    const capability = capabilityByModel.get(cacheKey);
    return {
      id: point.id,
      rotulo: point.rotulo,
      oQueFaz: point.oQueFaz,
      papel: point.papel,
      exige: point.exige,
      sintomaDeFalha: point.sintomaDeFalha,
      fixo: point.fixo ?? null,
      /** The published agent's choice — the screen shows it as read-only, with a link. */
      mandadoPeloAgente: publishedAgent !== null && PONTOS_DO_AGENTE_PUBLICADO.has(point.id),
      efetivo: {
        provider: decisao.provider,
        // The transcription model comes FROM THE LADDER, not from a literal in the
        // registry nor from an override here (#2190):
        modelId: decisao.modelId,
        credentialId: decisao.credentialId,
        baseUrl: decisao.baseUrl,
        origem: decisao.origem,
        // The reason is the CHOSEN one, when the origin has one (the ladder returns the
        // degrau escolhido):
        porQue: decisao.motivo ?? EXPLICACAO_DA_ORIGEM[decisao.origem],
      },
      avisos: [
        ...decisao.avisos,
        // The capability warning is recomputed here because only the server has the
        // catalog; the pure resolver doesn't query the database.
        ...(capability && point.exige.tools === true && !capability.supports_tools
          ? [
              t(`The model in use doesn't know how to use the CRM's tools — the agent can chat, but it won't record anything in the pipeline.`),
            ]
          : []),
      ],
    };
  });

  // The `login_codex` module turned off removes the subscription from the list AND the
  // login row from credentials — the same rule as the Credentials screen.
  const isOffered = await provedorOferecido(createAdminClient());

  return ok({
    papeis: PAPEIS,
    pontos: points,
    // The default decides the model of EVERY point without an explicit binding — in a
    // fresh installation, 24 of the 25.
    padrao: organizationDefault,
    provedores: PROVEDORES.filter((p) => isOffered(p.id)),
    // Only the key of whoever CONVERSES. Counting Jev's here would erase the "you
    // haven't registered any key yet" warning with the company having no AI to answer, and …
    credenciais: (credsRes.data ?? []).filter((c) => isOffered(c.provider)),
    // With no key registered, the warning can only say "customer service uses the key that
    // came in the installation" when it exists.
    instalacaoTemChave: installationHasAiKey(),
    modelos: allModels,
    podeEditar: roleAtLeast(org.role, "admin"),
  });
}

const putBody = z.object({
  purpose: z.string().min(1),
  // Migration 0127 removed the database CHECKs saying that "the guarantee that
  // the screen offers no invalid option now lives" in the provider list …
  provider: z
    .string()
    .min(1)
    .refine((p) => ehProvedorSuportado(p) || ehProvedorDeServicoSuportado(p), {
      message:
        "provider not supported by this installation — choose one from the list in AI Agent → Providers",
    }),
  model_id: z.string().min(1),
  credential_id: z.string().uuid().nullable().optional(),
  base_url: z.string().url().nullable().optional(),
  is_enabled: z.boolean().optional(),
});

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", { resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = putBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { details: parsed.error.issues });
  }
  const corpo = parsed.data;
  const disabled = await disabledProvider(corpo.provider);
  if (disabled) return disabled;

  const point = PONTO_POR_ID.get(corpo.purpose);
  if (!point) return fail("ponto_desconhecido", `"${corpo.purpose}" isn't a system point`, 404);

  const db = await createClient();

  // The capability comes from the catalog (what the MANUFACTURER declares), never from
  // a heuristic over the model name.
  const { data: model } = await db
    .from("ai_models")
    .select("model_id, supports_tools, supports_vision")
    .eq("provider", corpo.provider)
    .eq("model_id", corpo.model_id)
    .is("deprecated_at", null)
    .maybeSingle();

  // Subscription models are per organization and don't get in the global
  // `ai_models`.
  const subscriptionModel =
    corpo.provider === PROVEDOR_POR_ASSINATURA
      ? (await listarModelosDaAssinaturaOuVazio(org.orgId)).find((m) => m.model_id === corpo.model_id) ?? null
      : null;
  const knownModel =
    corpo.provider === PROVEDOR_POR_ASSINATURA ? subscriptionModel !== null : model !== null;

  const validation = validarBinding({
    pontoId: corpo.purpose,
    provider: corpo.provider,
    modelo: {
      model_id: corpo.model_id,
      supports_tools:
        corpo.provider === PROVEDOR_POR_ASSINATURA
          ? subscriptionModel?.supports_tools ?? false
          : model?.supports_tools ?? false,
      // The capability comes from the ENGINE, not from the column: the two disagreed and the screen
      // warned "doesn't see images" about a model that does.
      supports_vision: enxergaImagem({
        provider: subscriptionModel ? "openai" : corpo.provider,
        modelId: corpo.model_id,
        doCatalogo:
          corpo.provider === PROVEDOR_POR_ASSINATURA
            ? subscriptionModel?.supports_vision ?? null
            : model?.supports_vision ?? null,
      }),
      conhecido: knownModel,
    },
  });
  if (!validation.ok) {
    return fail(validation.codigo, validation.mensagem, 422);
  }

  // The credential has to be THIS organization's. The session client already applies
  // RLS, but the explicit check returns a message instead of a silent …
  if (corpo.credential_id) {
    const { data: cred } = await db
      .from("ai_provider_credentials")
      .select("id, provider")
      .eq("id", corpo.credential_id)
      .eq("organization_id", org.orgId)
      .maybeSingle();
    if (!cred) return fail("credencial_invalida", t("key not found in this organization"), 422);
    if (cred.provider !== corpo.provider) {
      return fail(
        "credencial_de_outro_provedor",
        `the chosen key is from ${cred.provider}, but the point was set up for ${corpo.provider}. The model and key must be from the same provider, otherwise the endpoint refuses the call.`,
        422,
      );
    }
  }

  const { data: gravado, error } = await db
    .from("ai_purpose_bindings")
    .upsert(
      {
        organization_id: org.orgId,
        purpose: corpo.purpose,
        provider: corpo.provider,
        model_id: corpo.model_id,
        credential_id: corpo.credential_id ?? null,
        base_url: corpo.base_url ?? null,
        is_enabled: corpo.is_enabled ?? true,
      },
      { onConflict: "organization_id,purpose" },
    )
    .select("id, purpose, provider, model_id, credential_id, base_url, is_enabled")
    .maybeSingle();

  if (error) return fail("save_failed", error.message, 500);
  if (!gravado) {
    // An upsert matching zero rows returns success in PostgREST — the screen would say
    // "saved" with nothing having been written.
    return fail("save_failed", t("nothing was saved — check the organization's permissions"), 500);
  }

  void audit({
    action: "ai.purpose_binding_updated",
    organizationId: org.orgId,
    actorUserId: user.id,
    resourceType: "ai_purpose_binding",
    // THE ROW'S ID, not `purpose`. `api_audit_log.resource_id` is **uuid**, and
    // `purpose` is text (`stage_classifier`):
    resourceId: (gravado as { id?: string }).id ?? null,
    // The model goes into the metadata, the credential does NOT — only its id would be
    // harmless, but the habit of sending a credential field to the audit is what …
    metadata: {
      purpose: corpo.purpose,
      provider: corpo.provider,
      model_id: corpo.model_id,
      tem_endpoint_proprio: Boolean(corpo.base_url),
    },
  });

  return ok({ binding: gravado, avisos: validation.avisos });
}


const patchBody = z.object({
  provider: z
    .string()
    .min(1)
    .refine(ehProvedorSuportado, {
      message:
        "provider not supported by this installation — choose one from the list in AI Agent → Providers",
    }),
  default_model: z.string().min(1),
});

/**
 * Swaps the organization's DEFAULT — the model that holds in every point without an
 * explicit binding.
 */
export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", { resource: "ai_providers" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = patchBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { details: parsed.error.issues });
  }
  const corpo = parsed.data;
  const disabled = await disabledProvider(corpo.provider);
  if (disabled) return disabled;

  const db = await createClient();

  // The model has to exist in THAT provider's catalog. Without this check,
  // a typo becomes the organization's default and takes down every point …
  const { data: model } = await db
    .from("ai_models")
    .select("model_id")
    .eq("provider", corpo.provider)
    .eq("model_id", corpo.default_model)
    .maybeSingle();

  const subscriptionModel =
    corpo.provider === PROVEDOR_POR_ASSINATURA
      ? (await listarModelosDaAssinaturaOuVazio(org.orgId)).find((m) => m.model_id === corpo.default_model) ?? null
      : null;

  // BUT THE CHECK ONLY COUNTS IF THERE'S A CATALOG TO CHECK AGAINST. `ai_models` is
  // populated by the catalog sync;
  let warnings: string[] = [];
  const knownModel =
    corpo.provider === PROVEDOR_POR_ASSINATURA ? subscriptionModel !== null : model !== null;
  if (!knownModel) {
    if (corpo.provider !== PROVEDOR_POR_ASSINATURA) {
      const { data: anyFromProvider } = await db
        .from("ai_models")
        .select("model_id")
        .eq("provider", corpo.provider)
        .limit(1)
        .maybeSingle();
      if (anyFromProvider) {
        return fail(
          "modelo_desconhecido",
          t(`"${corpo.default_model}" isn't in the ${corpo.provider} catalog`),
          404,
        );
      }
    }
    warnings = [
      t(
        `the ${corpo.provider} catalog hasn't been synced on this installation yet, so "${corpo.default_model}" couldn't be checked — if the identifier is wrong, every point that inherits the default will fail.`,
      ),
    ];
  }

  // ⚠️ ADMIN CLIENT, AND IT'S NOT A SHORTCUT: `organizations` RLS only lets
  // WRITE a platform admin.
  const admin = createAdminClient();

  // MERGE, never overwrite. `organizations.settings` is a shared jsonb
  // — `branding` (the installation's brand) and `security` (the MFA policy) live …
  const { data: currentOrg } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();

  const currentSettings = ((currentOrg?.settings ?? {}) as Record<string, unknown>) || {};
  const settings = {
    ...currentSettings,
    llm: { provider: corpo.provider, default_model: corpo.default_model },
  };

  const { data: gravado, error } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", org.orgId)
    .select("settings")
    .maybeSingle();

  if (error) return fail("save_failed", error.message, 500);
  if (!gravado) {
    // Same trap as PUT: in PostgREST, an update matching zero rows comes back
    // as success, and the screen would say "saved" with nothing having been written.
    return fail("save_failed", t("nothing was saved — check the organization's permissions"), 500);
  }

  void audit({
    action: "ai.org_default_updated",
    organizationId: org.orgId,
    actorUserId: user.id,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { provider: corpo.provider, default_model: corpo.default_model },
  });

  return ok({
    padrao: { provider: corpo.provider, defaultModel: corpo.default_model },
    avisos: warnings,
  });
}

/**
 * Zod already refused the provider the system doesn't know; what lands here is one it
 * knows but this installation turned off (the ChatGPT subscription, with the module …
 */
async function disabledProvider(provider: string): Promise<Response | null> {
  if (!(await provedorDesligadoNaInstalacao(createAdminClient(), provider))) return null;
  return fail("provedor_desligado", MENSAGEM_PROVEDOR_DESLIGADO, 422);
}

function installationHasAiKey(): boolean {
  const envConfig = lerAmbiente();
  return envConfig.gateway || Object.values(envConfig.chavesDeProvedor).some(Boolean);
}
