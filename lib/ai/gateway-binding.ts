/** O PAINEL DE PROVEDORES ALCANÇA TAMBÉM A PILHA ANTIGA. */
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
  /** Para o log: qual modelo e de onde veio a decisão. */
  modelId: string;
  origem: "binding" | "credencial_da_organizacao" | "padrao";
  /**
   * O provedor do binding ou da credencial da organização; vazio quando quem
   * atende é a chave da instalação (origem `padrao`).
   */
  provider: string;
}

/**
 * O que os degraus internos montam antes de o provedor ser anexado: só
 * `devolver` sabe o provedor do endereço, e é dele que o par sai completo.
 */
type ResolucaoSemProvedor = Omit<ModeloResolvido, "provider">;

/** Resolve o modelo de um ponto, honrando o painel quando há binding. */
export interface OpcoesDoResolvedor {
  /**
   * Quando nem a credencial da organização nem a chave da instalação executam
   * o modelo pedido, usar o padrão da organização (`settings.llm`:
   */
  naFaltaUsarOPadraoDaOrganizacao?: boolean;
}

export async function resolverModeloDoPonto(
  purpose: string,
  organizationId: string,
  padrao: ModelId,
  opcoes: OpcoesDoResolvedor = {},
): Promise<ModeloResolvido | null> {
  const idPadrao = String(padrao);
  const binding = await lerBinding(purpose, organizationId);

  // O provedor do ENDEREÇO vem de quem vai receber a chamada: o binding, ou a
  // credencial da própria organização — cuja leitura já abre `settings.llm` …
  const daOrg = binding === null ? await credencialDaOrganizacao(organizationId) : null;
  const providerEfetivo = binding !== null ? binding.provider : daOrg?.provider ?? null;

  const devolver = (
    resolvido: ResolucaoSemProvedor | null,
    provider: string,
    model: string,
    origem: string,
    motivo?: string,
  ): ModeloResolvido | null => {
    // O log da execução: provedor, modelo, propósito e origem da configuração,
    // em TODO ponto — é o que a tela e o operador usam para dizer qual modelo …
    logarResolucaoDeModelo(logger, {
      organization_id: organizationId,
      purpose,
      provider,
      model,
      origem,
      motivo,
    });
    // O provedor EFETIVO entra aqui, e não em cada degrau (#3098):
    return resolvido === null
      ? null
      : { ...resolvido, provider: resolvido.origem === "padrao" ? "" : provider };
  };

  // `DEFAULT_CLASSIFIER_MODEL` nasceu Anthropic quando a Anthropic era a
  // única chave que o instalador pedia:
  const defaultNaoExecutaAqui =
    ehODefaultAnthropicDoProduto(idPadrao) && provedorDiretoNaoAnthropic(providerEfetivo);

  /**
   * O fallback comum aos TRÊS pontos em que o resolvedor precisava escolher
   * algo para executar:
   */
  const padraoExecutavel = async (
    motivoDeQueda?: string,
    // `true` quando o BINDING foi descartado (sem chave utilizavel ou par
    // invalido):
    bindingDescartado = false,
  ): Promise<ModeloResolvido | null> => {
    const providerDoPadrao = bindingDescartado
      ? provedorNaturalDoModelo(idPadrao) ?? providerEfetivo
      : providerEfetivo;
    if (defaultNaoExecutaAqui && !bindingDescartado) {
      const motivo =
        `this point's default is Anthropic's default ("${idPadrao}") and the effective provider is "${providerEfetivo}" — the product's default isn't run under another provider`;
      // Quem NÃO pediu a queda continua recebendo `null` (a mesma regra da
      // opção `naFaltaUsarOPadraoDaOrganizacao`):
      if (opcoes.naFaltaUsarOPadraoDaOrganizacao !== true) {
        logarResolucaoDeModelo(logger, {
          organization_id: organizationId,
          purpose,
          provider: providerEfetivo ?? "",
          model: idPadrao,
          origem: "padrao",
          motivo: `${motivo} — and this point doesn't ask to fall back to the organization's pair`,
        });
        return null;
      }
      const coerente = await padraoDaOrganizacao(organizationId, credencialUtilizavel(daOrg), purpose);
      if (coerente !== null) return devolver(coerente, providerEfetivo ?? "", coerente.modelId, coerente.origem, motivo);
      // PISO, não silêncio: sem par próprio executável, o default do produto
      // segue rodando pelo PRÓPRIO provedor dele, como antes da régua — uma …
      const piso = await padraoDaInstalacao(provedorNaturalDoModelo(idPadrao), padrao, { purpose, organizationId });
      return devolver(
        piso === null ? null : { model: piso, modelId: idPadrao, origem: "padrao" },
        provedorNaturalDoModelo(idPadrao) ?? "",
        idPadrao,
        "padrao",
        `${motivo} — and the organization has no runnable pair of its own: the product's default runs as the floor`,
      );
    }
    const model = await padraoDaInstalacao(providerDoPadrao, padrao, { purpose, organizationId });
    if (model === null) return null;
    return devolver({ model, modelId: idPadrao, origem: "padrao" }, providerDoPadrao ?? "", idPadrao, "padrao", motivoDeQueda);
  };

  if (binding === null) {
    // Sem modelo nenhum para servir de padrão: nada é inventado.
    if (idPadrao.trim() === "") {
      const coerente = opcoes.naFaltaUsarOPadraoDaOrganizacao === true
        ? await padraoDaOrganizacao(organizationId, credencialUtilizavel(daOrg), purpose)
        : null;
      if (coerente !== null) return devolver(coerente, providerEfetivo ?? "", coerente.modelId, coerente.origem);
      return devolver(
        null,
        providerEfetivo ?? "",
        "",
        "padrao",
        "the resolver received no model at all for this point and the organization has no pair of its own",
      );
    }

    if (defaultNaoExecutaAqui) return padraoExecutavel();

    // Antes da chave da instalação vem a credencial da PRÓPRIA organização —
    // o degrau do meio de `resolveOrgLlmConfig`, que esta pilha pulava.
    if (daOrg !== null && daOrg.apiKey !== null) {
      const idNoProvider = idParaOProvider(daOrg.provider ?? "", idPadrao);
      if (daOrg.provider !== null && idNoProvider !== null) {
        const par = validarParProvedorModelo(daOrg.provider, idNoProvider);
        const model =
          par.valido ? instanciar(daOrg.provider, daOrg.apiKey, idNoProvider, null) : null;
        if (model !== null) {
          return devolver(
            { model, modelId: idPadrao, origem: "credencial_da_organizacao" },
            daOrg.provider,
            idPadrao,
            "credencial_da_organizacao",
          );
        }
        if (!par.valido) {
          logarResolucaoDeModelo(logger, {
            organization_id: organizationId,
            purpose,
            provider: daOrg.provider,
            model: idPadrao,
            origem: "credencial_da_organizacao",
            motivo: par.motivo,
          });
        }
      }
    }
    // Sem credencial cadastrada sobra a chave da INSTALAÇÃO, e quem diz de QUEM
    // é essa chave é o provedor que a organização escolheu (issue #1181).
    const instalacao = await padraoExecutavel(
      "no key on this installation serves the point's provider+model pair",
    );
    if (instalacao !== null) return instalacao;
    if (opcoes.naFaltaUsarOPadraoDaOrganizacao === true) {
      const coerente = await padraoDaOrganizacao(organizationId, credencialUtilizavel(daOrg), purpose);
      return devolver(
        coerente,
        providerEfetivo ?? "",
        coerente?.modelId ?? "",
        coerente?.origem ?? "padrao_da_organizacao",
        coerente === null ? "the effective provider doesn't run the point's default and the organization has no pair of its own" : undefined,
      );
    }
    return devolver(null, providerEfetivo ?? "", idPadrao, "padrao", "no key on this installation serves the point's provider+model pair");
  }

  const apiKey = await decifrarChave(binding.credential_id, organizationId);
  if (apiKey === null) {
    // Binding configurado mas sem chave utilizável: cai no padrão em vez de
    // deixar o ponto morto.
    logger.warn("[gateway-binding] binding sem credencial utilizável — usando o padrão", {
      organization_id: organizationId,
      purpose,
    });
    return padraoExecutavel("the binding's provider doesn't run the point's default", true);
  }

  // O PAR DO BINDING também é conferido antes de instanciar: a tela valida na
  // escrita, mas uma linha gravada antes da validação (ou um provedor que …
  const parDoBinding = validarParProvedorModelo(binding.provider, binding.model_id);
  const model =
    parDoBinding.valido ? instanciar(binding.provider, apiKey, binding.model_id, binding.base_url) : null;
  if (model !== null) {
    return devolver(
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
    ...(parDoBinding.valido ? {} : { motivo: parDoBinding.motivo }),
  });
  return padraoExecutavel(
    parDoBinding.valido
      ? "the binding's provider doesn't run the point's default"
      : parDoBinding.motivo,
    true,
  );
}

/** O default de CLASSIFICAÇÃO do produto — o único que sobrou como constante. */
function ehODefaultAnthropicDoProduto(id: string): boolean {
  return id === DEFAULT_CLASSIFIER_MODEL;
}

function provedorDiretoNaoAnthropic(provider: string | null): boolean {
  return provider !== null && ["openai", "google", "deepseek"].includes(provider);
}

function credencialUtilizavel(
  daOrg: { provider: string | null; apiKey: string | null } | null,
): { provider: string; apiKey: string } | null {
  if (daOrg === null || daOrg.provider === null || daOrg.apiKey === null) return null;
  return { provider: daOrg.provider, apiKey: daOrg.apiKey };
}

interface LinhaBinding {
  provider: string;
  credential_id: string | null;
  model_id: string;
  base_url: string | null;
}

async function lerBinding(
  purpose: string,
  organizationId: string,
): Promise<LinhaBinding | null> {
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
    return (data as LinhaBinding | null) ?? null;
  } catch (err) {
    // Tabela ausente (clone sem o baseline aplicado) não pode derrubar o
    // atendimento — mas também não pode passar em silêncio.
    logger.warn("[gateway-binding] não consegui ler o binding — usando o padrão", {
      organization_id: organizationId,
      purpose,
      motivo: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * O id canônico traduzido para o que o provider da organização entende — ou
 * `null` quando ele não sabe executar aquele modelo.
 */
function idParaOProvider(provider: string, id: string): string | null {
  // Os roteadores levam o prefixo inteiro — inclusive o provedor personalizado
  // (#1642), que serve id de QUALQUER fabricante atrás do próprio endpoint.
  if (provider === "openrouter" || provider === "requesty" || provider === "custom")
    return id;
  if (!id.includes("/")) return id;
  if (id.startsWith(`${provider}/`)) return id.slice(provider.length + 1);
  return null;
}

/**
 * O último degrau da escada: a chave da INSTALAÇÃO, no provedor que a
 * configuração manda usar.
 */
async function padraoDaInstalacao(
  providerEfetivo: string | null,
  padrao: ModelId,
  contexto: { purpose: string; organizationId: string },
): Promise<LanguageModel | null> {
  const id = String(padrao);
  const recusar = (provider: string, motivo: string): null => {
    // O buraco da issue #2377: o prefixo desta linha era sintetizado AQUI, a
    // partir do provedor da configuração, e um id BARE como `claude-sonnet-5` …
    logarResolucaoDeModelo(logger, {
      organization_id: contexto.organizationId,
      purpose: contexto.purpose,
      provider,
      model: id,
      origem: "padrao",
      motivo,
    });
    return null;
  };

  const provider = providerEfetivo;
  const ehBare = !id.includes("/");
  const podeRotearPeloProvider = provider !== null && provider !== "openrouter";

  // Id BARE: quem decide o destino desta linha é ESTA função (degrau 1, o id
  // cru; degrau 2, `${providerEfetivo}/${id}` sintetizado aqui).
  let recusaDoProvider: string | null = null;
  if (ehBare && podeRotearPeloProvider) {
    const par = validarParProvedorModelo(provider, id);
    if (!par.valido) recusaDoProvider = par.motivo;
  }
  const cobrarRecusa = (): null => {
    if (recusaDoProvider === null || provider === null) return null;
    return recusar(provider, recusaDoProvider);
  };

  // Degrau 1 — o id cru. Pulado quando a configuração já prova que este id não
  // é deste endereço:
  if (recusaDoProvider === null) {
    const peloId = resolveLanguageModel(id);
    if (peloId !== null) return peloId;
  }
  if (!ehBare) return cobrarRecusa();

  // Degrau 2 — a rota sintetizada com o provedor da configuração.
  if (recusaDoProvider === null && podeRotearPeloProvider) {
    const peloProvider = resolveLanguageModel(`${provider}/${id}`);
    if (peloProvider !== null) return peloProvider;
  }

  // A CONTA NÃO TEM CHAVE PARA ESTE ID — e a instalação tem. A rota de cima
  // sintetiza o prefixo a partir do provedor que a ORGANIZAÇÃO escolheu (ou do …
  const provedorDoModelo = await provedorDoModeloNoCatalogo(id);
  if (provedorDoModelo !== null) {
    const parDoCatalogo = validarParProvedorModelo(provedorDoModelo, id);
    if (!parDoCatalogo.valido) return recusar(provedorDoModelo, parDoCatalogo.motivo);
    // O mesmo provedor da configuração já foi tentado no degrau 2 — repetir é
    // custo de leitura sem resposta nova.
    if (provedorDoModelo !== provider) {
      const peloCatalogo = resolveLanguageModel(`${provedorDoModelo}/${id}`);
      if (peloCatalogo !== null) return peloCatalogo;
    }
  }
  // Nenhum degrau achou endereço para este id: se o par com a configuração
  // estava errado, agora sim ele é cobrado — com provedor, modelo e motivo no …
  return cobrarRecusa();
}

/**
 * O provedor de um id BARE segundo o catálogo `ai_models` — `null` quando o
 * catálogo não o conhece (id legado, catálogo ainda não sincronizado).
 */
async function provedorDoModeloNoCatalogo(modelId: string): Promise<string | null> {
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
  } catch (erro) {
    // Mesma regra das outras leituras do módulo: fecha a ação (o desfecho é o
    // `null` de antes), abre a informação, e o log leva só a CLASSE do erro.
    logger.warn("[gateway-binding] não consegui ler o provedor do modelo no catálogo", {
      model_id: modelId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return null;
  }
}

/**
 * O último recurso de `naFaltaUsarOPadraoDaOrganizacao`: o par (provedor,
 * modelo) que a organização escolheu, com a credencial dela quando existe e …
 */
async function padraoDaOrganizacao(
  organizationId: string,
  daOrg: { provider: string; apiKey: string | null } | null,
  purpose: string,
): Promise<ResolucaoSemProvedor | null> {
  const llm = await llmDaOrganizacao(organizationId);
  if (llm === null || llm.defaultModel === null) return null;
  const defaultModel = await modeloDoProvedor(organizationId, llm.provider, llm.defaultModel);
  const modelId =
    llm.provider === "openrouter" ||
    llm.provider === "requesty" ||
    llm.provider === "custom" ||
    defaultModel.startsWith(`${llm.provider}/`)
      ? defaultModel
      : `${llm.provider}/${defaultModel}`;
  // O ÚLTIMO freio do par (issue #2377): `modeloDoProvedor` conserta o par
  // lido no caminho normal, mas o degrau `oGravado` — catálogo ilegível …
  const par = validarParProvedorModelo(llm.provider, modelId);
  if (!par.valido) {
    logarResolucaoDeModelo(logger, {
      organization_id: organizationId,
      purpose,
      provider: llm.provider,
      model: modelId,
      origem: "padrao_da_organizacao",
      motivo: par.motivo,
    });
    return null;
  }
  if (daOrg !== null && daOrg.provider === llm.provider && daOrg.apiKey !== null) {
    const id = idParaOProvider(llm.provider, modelId);
    const model = id === null ? null : instanciar(llm.provider, daOrg.apiKey, id, null);
    if (model !== null) return { model, modelId, origem: "credencial_da_organizacao" };
  }
  const model = await padraoDaInstalacao(llm.provider, modelId as ModelId, {
    purpose,
    organizationId,
  });
  return model === null ? null : { model, modelId, origem: "padrao" };
}

/**
 * O `default_model` da organização, se ele for DESTE provedor — senão, o do
 * catálogo do provedor pela régua do onboarding.
 */
async function modeloDoProvedor(
  organizationId: string,
  provider: string,
  defaultModel: string,
): Promise<string> {
  const idNoCatalogo =
    provider !== "openrouter" && defaultModel.startsWith(`${provider}/`)
      ? defaultModel.slice(provider.length + 1)
      : defaultModel;
  const oGravado = (motivo: string): string => {
    logger.warn("[gateway-binding] não consegui conferir o modelo padrão no catálogo — usando o gravado", {
      organization_id: organizationId,
      provider,
      motivo,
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
      .eq("model_id", idNoCatalogo)
      .limit(1)
      .maybeSingle();
    if (error) return oGravado(error.message);
    if (data !== null) return defaultModel;

    const escolha = await escolherModeloNoCatalogo(admin, provider);
    if (escolha === null) return oGravado("unreadable catalog");
    if (!escolha.escolhido) return defaultModel;
    logger.warn("[gateway-binding] o modelo padrão da organização não é do provedor dela — usando o do catálogo", {
      organization_id: organizationId,
      provider,
      gravado: defaultModel,
      usado: escolha.modelId,
    });
    return escolha.modelId;
  } catch (erro) {
    return oGravado(erro instanceof Error ? erro.name : typeof erro);
  }
}

/** O provedor que a organização escolheu (Configurações › IA). */
async function llmDaOrganizacao(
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
  } catch (erro) {
    logger.warn("[gateway-binding] não consegui ler o provedor da organização", {
      organization_id: organizationId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return null;
  }
}

/** A credencial que a organização cadastrou para o SEU provider. */
async function credencialDaOrganizacao(
  organizationId: string,
): Promise<{ provider: string | null; apiKey: string | null }> {
  // O PROVEDOR sai desta leitura mesmo sem credencial utilizável:
  try {
    const admin = createAdminClient();
    const { data: org } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    const provider = (org?.settings as { llm?: { provider?: string } } | null)?.llm?.provider;
    const provedorEscolhido = typeof provider === "string" && provider !== "" ? provider : null;
    if (provedorEscolhido === null) return { provider: null, apiKey: null };

    // Admin client bypassa RLS: filtro por organização é PROGRAMÁTICO e
    // obrigatório (CLAUDE.md, anti-pattern 10).
    const { data } = await admin
      .from("ai_provider_credentials")
      .select("api_key_encrypted, api_key_iv, api_key_tag")
      .eq("organization_id", organizationId)
      .eq("provider", provedorEscolhido)
      .eq("is_active", true)
      .not("validated_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return { provider: provedorEscolhido, apiKey: null };

    return {
      provider: provedorEscolhido,
      apiKey: decryptKey({
        ciphertext: byteaToBuffer(data.api_key_encrypted),
        iv: byteaToBuffer(data.api_key_iv),
        tag: byteaToBuffer(data.api_key_tag),
      }),
    };
  } catch (erro) {
    // Falha FECHADA na ação (segue para a chave da instalação) e ABERTA na
    // informação.
    logger.warn("credencial da organização não pôde ser lida; seguindo para a chave da instalação", {
      organizationId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return { provider: null, apiKey: null };
  }
}

/** Decifra a chave da organização. Plaintext só existe no retorno. */
async function decifrarChave(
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
  } catch (erro) {
    // Mesma regra do catch acima: fecha a ação, abre a informação, e o log leva
    // só a classe do erro.
    logger.warn("credencial escolhida no painel não pôde ser decifrada; seguindo para o padrão", {
      credentialId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return null;
  }
}

/**
 * Instancia o provider. Espelha `createDefaultRegistry` do agent-engine — e a
 * duplicação é consciente e temporária:
 */
function instanciar(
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
      return createOpenAI({ apiKey, baseURL: baseUrl ?? OPENROUTER_BASE_URL }).chat(modelId); // ver providers.ts A DeepSeek fala a API da OpenAI.
    case "deepseek":
      return createOpenAI({ apiKey, baseURL: baseUrl ?? DEEPSEEK_ENDPOINT })(modelId);
    case "requesty":
      return createOpenAI({ apiKey, baseURL: baseUrl ?? REQUESTY_ENDPOINT }).chat(modelId); // ver providers.ts Provedor personalizado (#1642): endpoint do
      // operador.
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
