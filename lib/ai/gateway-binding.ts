
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import { DEEPSEEK_ENDPOINT, REQUESTY_ENDPOINT } from "@/lib/agent-engine/edge/llm/providers";
import { fetchParaDestinoDaOrganizacao } from "@/lib/automation/destinos-internos-autorizados";
import { decryptKey, byteaToBuffer } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { escolherModeloNoCatalogo } from "./agents/escolher-modelo";
import { DEFAULT_CLASSIFIER_MODEL, OPENROUTER_BASE_URL, resolveLanguageModel, type ModelId } from "./gateway";
import { logarResolucaoDeModelo, provedorNaturalDoModelo, validarParProvedorModelo } from "./par-provedor-modelo";

export interface ModeloResolvido {
  model: LanguageModel;

  modelId: string;
  origem: "binding" | "credencial_da_organizacao" | "padrao";

  provider: string;
}


type ResolutionWithoutProvider = Omit<ModeloResolvido, "provider">;


export interface OpcoesDoResolvedor {

  naFaltaUsarOPadraoDaOrganizacao?: boolean;
}

export async function resolverModeloDoPonto(
  purpose: string,
  organizationId: string,
  defaultValue: ModelId,
  options: OpcoesDoResolvedor = {},
): Promise<ModeloResolvido | null> {
  const defaultId = String(defaultValue);
  const binding = await readBinding(purpose, organizationId);



  const fromOrg = binding === null ? await organizationCredential(organizationId) : null;
  const effectiveProvider = binding !== null ? binding.provider : fromOrg?.provider ?? null;

  const returnValue = (
    resolved: ResolutionWithoutProvider | null,
    provider: string,
    model: string,
    origin: string,
    reason?: string,
  ): ModeloResolvido | null => {


    logarResolucaoDeModelo(logger, {
      organization_id: organizationId,
      purpose,
      provider,
      model,
      origem: origin,
      motivo: reason,
    });

    return resolved === null
      ? null
      : { ...resolved, provider: resolved.origem === "padrao" ? "" : provider };
  };



  const defaultDoesNotRunHere =
    isProductAnthropicDefault(defaultId) && nonAnthropicDirectProvider(effectiveProvider);


  const executableDefault = async (
    fallbackReason?: string,


    discardedBinding = false,
  ): Promise<ModeloResolvido | null> => {
    const defaultProvider = discardedBinding
      ? provedorNaturalDoModelo(defaultId) ?? effectiveProvider
      : effectiveProvider;
    if (defaultDoesNotRunHere && !discardedBinding) {
      const reason =
        `this point's default is Anthropic's default ("${defaultId}") and the effective provider is "${effectiveProvider}" — the product's default isn't run under another provider`;


      if (options.naFaltaUsarOPadraoDaOrganizacao !== true) {
        logarResolucaoDeModelo(logger, {
          organization_id: organizationId,
          purpose,
          provider: effectiveProvider ?? "",
          model: defaultId,
          origem: "padrao",
          motivo: `${reason} — and this point doesn't ask to fall back to the organization's pair`,
        });
        return null;
      }
      const consistent = await organizationDefault(organizationId, usableCredential(fromOrg), purpose);
      if (consistent !== null) return returnValue(consistent, effectiveProvider ?? "", consistent.modelId, consistent.origem, reason);


      const floor = await installationDefault(provedorNaturalDoModelo(defaultId), defaultValue, { purpose, organizationId });
      return returnValue(
        floor === null ? null : { model: floor, modelId: defaultId, origem: "padrao" },
        provedorNaturalDoModelo(defaultId) ?? "",
        defaultId,
        "padrao",
        `${reason} — and the organization has no runnable pair of its own: the product's default runs as the floor`,
      );
    }
    const model = await installationDefault(defaultProvider, defaultValue, { purpose, organizationId });
    if (model === null) return null;
    return returnValue({ model, modelId: defaultId, origem: "padrao" }, defaultProvider ?? "", defaultId, "padrao", fallbackReason);
  };

  if (binding === null) {

    if (defaultId.trim() === "") {
      const consistent = options.naFaltaUsarOPadraoDaOrganizacao === true
        ? await organizationDefault(organizationId, usableCredential(fromOrg), purpose)
        : null;
      if (consistent !== null) return returnValue(consistent, effectiveProvider ?? "", consistent.modelId, consistent.origem);
      return returnValue(
        null,
        effectiveProvider ?? "",
        "",
        "padrao",
        "the resolver received no model at all for this point and the organization has no pair of its own",
      );
    }

    if (defaultDoesNotRunHere) return executableDefault();



    if (fromOrg !== null && fromOrg.apiKey !== null) {
      const providerId = idForProvider(fromOrg.provider ?? "", defaultId);
      if (fromOrg.provider !== null && providerId !== null) {
        const pair = validarParProvedorModelo(fromOrg.provider, providerId);
        const model =
          pair.valido ? instantiate(fromOrg.provider, fromOrg.apiKey, providerId, null) : null;
        if (model !== null) {
          return returnValue(
            { model, modelId: defaultId, origem: "credencial_da_organizacao" },
            fromOrg.provider,
            defaultId,
            "credencial_da_organizacao",
          );
        }
        if (!pair.valido) {
          logarResolucaoDeModelo(logger, {
            organization_id: organizationId,
            purpose,
            provider: fromOrg.provider,
            model: defaultId,
            origem: "credencial_da_organizacao",
            motivo: pair.motivo,
          });
        }
      }
    }


    const installation = await executableDefault(
      "no key on this installation serves the point's provider+model pair",
    );
    if (installation !== null) return installation;
    if (options.naFaltaUsarOPadraoDaOrganizacao === true) {
      const consistent = await organizationDefault(organizationId, usableCredential(fromOrg), purpose);
      return returnValue(
        consistent,
        effectiveProvider ?? "",
        consistent?.modelId ?? "",
        consistent?.origem ?? "padrao_da_organizacao",
        consistent === null ? "the effective provider doesn't run the point's default and the organization has no pair of its own" : undefined,
      );
    }
    return returnValue(null, effectiveProvider ?? "", defaultId, "padrao", "no key on this installation serves the point's provider+model pair");
  }

  const apiKey = await decryptKeyLocal(binding.credential_id, organizationId);
  if (apiKey === null) {


    logger.warn("[gateway-binding] binding sem credencial utilizável — usando o padrão", {
      organization_id: organizationId,
      purpose,
    });
    return executableDefault("the binding's provider doesn't run the point's default", true);
  }



  const bindingPair = validarParProvedorModelo(binding.provider, binding.model_id);
  const model =
    bindingPair.valido ? instantiate(binding.provider, apiKey, binding.model_id, binding.base_url) : null;
  if (model !== null) {
    return returnValue(
      { model, modelId: binding.model_id, origem: "binding" },
      binding.provider,
      binding.model_id,
      "binding",
    );
  }
  logger.warn("[gateway-binding] provider do binding é desconhecido — usando o padrão", {
    organization_id: organizationId,
    purpose,
    provider: binding.provider,
    ...(bindingPair.valido ? {} : { motivo: bindingPair.motivo }),
  });
  return executableDefault(
    bindingPair.valido
      ? "the binding's provider doesn't run the point's default"
      : bindingPair.motivo,
    true,
  );
}


function isProductAnthropicDefault(id: string): boolean {
  return id === DEFAULT_CLASSIFIER_MODEL;
}

function nonAnthropicDirectProvider(provider: string | null): boolean {
  return provider !== null && ["openai", "google", "deepseek"].includes(provider);
}

function usableCredential(
  fromOrg: { provider: string | null; apiKey: string | null } | null,
): { provider: string; apiKey: string } | null {
  if (fromOrg === null || fromOrg.provider === null || fromOrg.apiKey === null) return null;
  return { provider: fromOrg.provider, apiKey: fromOrg.apiKey };
}

interface BindingRow {
  provider: string;
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
}

async function readBinding(
  purpose: string,
  organizationId: string,
): Promise<BindingRow | null> {
  try {
    const admin = createAdminClient();
    // Admin client bypassa RLS, então o filtro por organização é PROGRAMÁTICO e
    // obrigatório (CLAUDE.md, anti-pattern 10).
    const { data } = await admin
      .from("ai_purpose_bindings")
      .select("provider, credential_id, model_id, base_url")
      .eq("organization_id", organizationId)
      .eq("purpose", purpose)
      .eq("is_enabled", true)
      .maybeSingle();
    return (data as BindingRow | null) ?? null;
  } catch (err) {


    logger.warn("[gateway-binding] não consegui ler o binding — usando o padrão", {
      organization_id: organizationId,
      purpose,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}


function idForProvider(provider: string, id: string): string | null {


  if (provider === "openrouter" || provider === "requesty" || provider === "custom")
    return id;
  if (!id.includes("/")) return id;
  if (id.startsWith(`${provider}/`)) return id.slice(provider.length + 1);
  return null;
}


async function installationDefault(
  effectiveProvider: string | null,
  defaultValue: ModelId,
  context: { purpose: string; organizationId: string },
): Promise<LanguageModel | null> {
  const id = String(defaultValue);
  const refuse = (provider: string, reason: string): null => {


    logarResolucaoDeModelo(logger, {
      organization_id: context.organizationId,
      purpose: context.purpose,
      provider,
      model: id,
      origem: "padrao",
      motivo: reason,
    });
    return null;
  };

  const provider = effectiveProvider;
  const isBare = !id.includes("/");
  const canRouteByProvider = provider !== null && provider !== "openrouter";



  let providerRefusal: string | null = null;
  if (isBare && canRouteByProvider) {
    const pair = validarParProvedorModelo(provider, id);
    if (!pair.valido) providerRefusal = pair.motivo;
  }
  const countRefusal = (): null => {
    if (providerRefusal === null || provider === null) return null;
    return refuse(provider, providerRefusal);
  };



  if (providerRefusal === null) {
    const byId = resolveLanguageModel(id);
    if (byId !== null) return byId;
  }
  if (!isBare) return countRefusal();


  if (providerRefusal === null && canRouteByProvider) {
    const byProvider = resolveLanguageModel(`${provider}/${id}`);
    if (byProvider !== null) return byProvider;
  }



  const modelProvider = await catalogModelProvider(id);
  if (modelProvider !== null) {
    const catalogPair = validarParProvedorModelo(modelProvider, id);
    if (!catalogPair.valido) return refuse(modelProvider, catalogPair.motivo);


    if (modelProvider !== provider) {
      const byCatalog = resolveLanguageModel(`${modelProvider}/${id}`);
      if (byCatalog !== null) return byCatalog;
    }
  }


  return countRefusal();
}


async function catalogModelProvider(modelId: string): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("ai_models")
      .select("provider")
      .eq("model_id", modelId)
      .limit(1)
      .maybeSingle();
    const provider = (data as { provider?: unknown } | null)?.provider;
    return typeof provider === "string" && provider !== "" ? provider : null;
  } catch (error) {


    logger.warn("[gateway-binding] não consegui ler o provedor do modelo no catálogo", {
      model_id: modelId,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}


async function organizationDefault(
  organizationId: string,
  fromOrg: { provider: string; apiKey: string | null } | null,
  purpose: string,
): Promise<ResolutionWithoutProvider | null> {
  const llm = await organizationLlm(organizationId);
  if (llm === null || llm.defaultModel === null) return null;
  const defaultModel = await providerModel(organizationId, llm.provider, llm.defaultModel);
  const modelId =
    llm.provider === "openrouter" ||
    llm.provider === "requesty" ||
    llm.provider === "custom" ||
    defaultModel.startsWith(`${llm.provider}/`)
      ? defaultModel
      : `${llm.provider}/${defaultModel}`;


  const pair = validarParProvedorModelo(llm.provider, modelId);
  if (!pair.valido) {
    logarResolucaoDeModelo(logger, {
      organization_id: organizationId,
      purpose,
      provider: llm.provider,
      model: modelId,
      origem: "padrao_da_organizacao",
      motivo: pair.motivo,
    });
    return null;
  }
  if (fromOrg !== null && fromOrg.provider === llm.provider && fromOrg.apiKey !== null) {
    const id = idForProvider(llm.provider, modelId);
    const model = id === null ? null : instantiate(llm.provider, fromOrg.apiKey, id, null);
    if (model !== null) return { model, modelId, origem: "credencial_da_organizacao" };
  }
  const model = await installationDefault(llm.provider, modelId as ModelId, {
    purpose,
    organizationId,
  });
  return model === null ? null : { model, modelId, origem: "padrao" };
}


async function providerModel(
  organizationId: string,
  provider: string,
  defaultModel: string,
): Promise<string> {
  const catalogId =
    provider !== "openrouter" && defaultModel.startsWith(`${provider}/`)
      ? defaultModel.slice(provider.length + 1)
      : defaultModel;
  const storedValue = (reason: string): string => {
    logger.warn("[gateway-binding] não consegui conferir o modelo padrão no catálogo — usando o gravado", {
      organization_id: organizationId,
      provider,
      motivo: reason,
    });
    return defaultModel;
  };
  try {
    // `ai_models` é o catálogo da instalação, sem `organization_id`: não há
    // tenant a filtrar aqui.
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("ai_models")
      .select("model_id")
      .eq("provider", provider)
      .eq("model_id", catalogId)
      .limit(1)
      .maybeSingle();
    if (error) return storedValue(error.message);
    if (data !== null) return defaultModel;

    const choice = await escolherModeloNoCatalogo(admin, provider);
    if (choice === null) return storedValue("unreadable catalog");
    if (!choice.escolhido) return defaultModel;
    logger.warn("[gateway-binding] o modelo padrão da organização não é do provedor dela — usando o do catálogo", {
      organization_id: organizationId,
      provider,
      gravado: defaultModel,
      usado: choice.modelId,
    });
    return choice.modelId;
  } catch (error) {
    return storedValue(error instanceof Error ? error.name : typeof error);
  }
}


async function organizationLlm(
  organizationId: string,
): Promise<{ provider: string; defaultModel: string | null } | null> {
  try {
    const admin = createAdminClient();
    // Admin client bypassa RLS: filtro por organização é PROGRAMÁTICO e
    // obrigatório (CLAUDE.md, anti-pattern 10).
    const { data } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    const llm = (data?.settings as { llm?: { provider?: unknown; default_model?: unknown } } | null)
      ?.llm;
    if (typeof llm?.provider !== "string" || llm.provider === "") return null;
    const defaultModel =
      typeof llm.default_model === "string" && llm.default_model !== "" ? llm.default_model : null;
    return { provider: llm.provider, defaultModel };
  } catch (error) {
    logger.warn("[gateway-binding] não consegui ler o provedor da organização", {
      organization_id: organizationId,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}


async function organizationCredential(
  organizationId: string,
): Promise<{ provider: string | null; apiKey: string | null }> {

  try {
    const admin = createAdminClient();
    const { data: org } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    const provider = (org?.settings as { llm?: { provider?: string } } | null)?.llm?.provider;
    const chosenProvider = typeof provider === "string" && provider !== "" ? provider : null;
    if (chosenProvider === null) return { provider: null, apiKey: null };

    // Admin client bypassa RLS: filtro por organização é PROGRAMÁTICO e
    // obrigatório (CLAUDE.md, anti-pattern 10).
    const { data } = await admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag")
      .eq("organization_id", organizationId)
      .eq("provider", chosenProvider)
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return { provider: chosenProvider, apiKey: null };

    return {
      provider: chosenProvider,
      apiKey: decryptKey({
        ciphertext: byteaToBuffer(data.api_key_encrypted),
        iv: byteaToBuffer(data.api_key_iv),
        tag: byteaToBuffer(data.api_key_tag),
      }),
    };
  } catch (error) {


    logger.warn("credencial da organização não pôde ser lida; seguindo para a chave da instalação", {
      organizationId,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return { provider: null, apiKey: null };
  }
}


async function decryptKeyLocal(
  credentialId: string | null,
  organizationId: string,
): Promise<string | null> {
  if (credentialId === null) return null;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag")
      .eq("id", credentialId)
      .eq("organization_id", organizationId)
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .maybeSingle();
    if (!data) return null;
    return decryptKey({
      ciphertext: byteaToBuffer(data.api_key_encrypted),
      iv: byteaToBuffer(data.api_key_iv),
      tag: byteaToBuffer(data.api_key_tag),
    });
  } catch (error) {


    logger.warn("credencial escolhida no painel não pôde ser decifrada; seguindo para o padrão", {
      credentialId,
      erro: error instanceof Error ? error.name : typeof error,
    });
    return null;
  }
}


function instantiate(
  provider: string,
  apiKey: string,
  modelId: string,
  baseUrl: string | null,
): LanguageModel | null {
  switch (provider) {
    case "anthropic":
      return createAnthropic({ apiKey })(modelId);
    case "openai":
      return createOpenAI({ apiKey })(modelId);
    case "google":
      return createGoogleGenerativeAI({ apiKey })(modelId);
    case "openrouter":
      return createOpenAI({ apiKey, baseURL: baseUrl ?? OPENROUTER_BASE_URL }).chat(modelId);
    case "deepseek":
      return createOpenAI({ apiKey, baseURL: baseUrl ?? DEEPSEEK_ENDPOINT })(modelId);
    case "requesty":
      return createOpenAI({ apiKey, baseURL: baseUrl ?? REQUESTY_ENDPOINT }).chat(modelId);

    case "custom":
      return baseUrl
        ? createOpenAI({
            apiKey,
            baseURL: baseUrl,
            fetch: fetchParaDestinoDaOrganizacao(),
            headers: { Accept: "application/json" }, // ver o provedor `custom` de providers.ts
          }).chat(modelId)
        : null;
    default:
      return null;
  }
}
