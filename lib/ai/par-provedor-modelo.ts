
import { logger } from "@/lib/logger";
import { PROVIDER_IDS, SUBSCRIPTION_PROVIDER } from "./pontos/provedores";


const ADDRESS_VENDOR: Readonly<Record<string, string>> = {
  [SUBSCRIPTION_PROVIDER]: "openai",
};

export type PairResult =
  | { valido: true }
  | { valido: false; motivo: string };


const AGGREGATORS: ReadonlySet<string> = new Set(["openrouter", "requesty", "custom"]);


const DIRECT_PROVIDERS: ReadonlySet<string> = new Set(
  PROVIDER_IDS.filter((id) => !AGGREGATORS.has(id)),
);


const FAMILIES: ReadonlyArray<{ re: RegExp; provedor: string }> = [
  { re: /^claude[-./]/i, provedor: "anthropic" },
  { re: /^gpt-/i, provedor: "openai" },
  { re: /^o[0-9]/i, provedor: "openai" },
  { re: /^gemini-/i, provedor: "google" },
  { re: /^deepseek-/i, provedor: "deepseek" },
];


export function nativeModelProvider(modelId: string): string | null {
  const id = String(modelId ?? "").trim();
  if (id === "") return null;
  const name = partAfterRoute(id);
  if (name !== null) {
    const label = id.slice(0, id.indexOf("/")).toLowerCase();
    return DIRECT_PROVIDERS.has(label) ? label : null;
  }
  return familyProvider(id);
}


function partAfterRoute(id: string): string | null {
  const cutoff = id.indexOf("/");
  return cutoff > 0 ? id.slice(cutoff + 1) : null;
}


function familyProvider(name: string): string | null {
  for (const family of FAMILIES) {
    if (family.re.test(name)) return family.provedor;
  }
  return null;
}


export function validateProviderModelPair(provider: unknown, modelId: unknown): PairResult {
  const rawAddress = String(provider ?? "").trim().toLowerCase();
  const providerLocal = ADDRESS_VENDOR[rawAddress] ?? rawAddress;
  const model = String(modelId ?? "").trim();

  if (providerLocal === "") {
    return { valido: false, motivo: "the call's provider was empty — there's no address to go to" };
  }
  if (model === "") {
    return { valido: false, motivo: `the provider "${providerLocal}" received no model` };
  }

  if (AGGREGATORS.has(providerLocal)) return { valido: true };


  if (!DIRECT_PROVIDERS.has(providerLocal)) return { valido: true };

  const name = partAfterRoute(model);
  if (name === null) {

    const family = familyProvider(model);
    if (family === null || family === providerLocal) return { valido: true };
    return { valido: false, motivo: wrongPair(model, family, providerLocal) };
  }

  const label = model.slice(0, model.indexOf("/")).toLowerCase();
  if (!DIRECT_PROVIDERS.has(label)) {

    return { valido: true };
  }
  if (label !== providerLocal) {
    return { valido: false, motivo: wrongPair(model, label, providerLocal) };
  }
  const family = familyProvider(name);
  if (family === null || family === label) return { valido: true };
  return { valido: false, motivo: `the route "${label}" announces the model "${name}", but the name belongs to the "${family}" family` };
}

function wrongPair(model: string, modelProvider: string, callProvider: string): string {
  return (
    `the model "${model}" belongs to the provider "${modelProvider}", and the call's address is "${callProvider}" — sending it like this would hand over an id that provider doesn't know`
  );
}




export const COMPATIBILITY_PROVIDER = "anthropic";


export const COMPATIBILITY_MODELS: Readonly<Record<string, string>> = {
  anthropic: "claude-sonnet-5",
};


export type EffectivePairSource =
  | "informado"
  | "padrao_da_organizacao"
  | "compatibilidade_do_provedor"
  | "catalogo_do_provedor";


export interface OrganizationLlm {
  provider?: unknown;
  default_model?: unknown;
}

export interface EffectivePairRequest {

  modeloInformado?: string | null | undefined;

  llmDaOrganizacao?: OrganizationLlm | null | undefined;

  lerModeloDoCatalogo?: ((provider: string) => Promise<string | null>) | undefined;
}

export type EffectivePairResult =
  | { ok: true; provider: string; model: string; origem: EffectivePairSource }
  | { ok: false; provider: string; model: string; motivo: string };


function routeProvider(id: string): string | null {
  const cutoff = id.indexOf("/");
  if (cutoff <= 0) return null;
  const label = id.slice(0, cutoff).toLowerCase();
  return DIRECT_PROVIDERS.has(label) || AGGREGATORS.has(label) ? label : null;
}


function idPair(id: string, addressProvider: string): { provider: string; model: string } {
  const name = id.trim();
  const route = routeProvider(name);
  if (route !== null) return { provider: route, model: name.slice(name.indexOf("/") + 1) };
  return { provider: addressProvider, model: name };
}


function defaultPair(provider: string, recorded: string): { provider: string; model: string } {
  if (AGGREGATORS.has(provider)) return { provider, model: recorded };
  const prefix = `${provider}/`;
  return { provider, model: recorded.startsWith(prefix) ? recorded.slice(prefix.length) : recorded };
}


export async function resolveEffectivePair(
  request: EffectivePairRequest,
): Promise<EffectivePairResult> {
  const reported = String(request.modeloInformado ?? "").trim();
  const fromOrganization = String(request.llmDaOrganizacao?.provider ?? "")
    .trim()
    .toLowerCase();
  const recorded = String(request.llmDaOrganizacao?.default_model ?? "").trim();
  const addressProvider = fromOrganization === "" ? COMPATIBILITY_PROVIDER : fromOrganization;


  if (reported !== "") {
    const pair = idPair(reported, addressProvider);
    const review = validateProviderModelPair(pair.provider, pair.model);
    if (!review.valido) {
      return { ok: false, provider: pair.provider, model: pair.model, motivo: review.motivo };
    }
    return { ok: true, provider: pair.provider, model: pair.model, origem: "informado" };
  }


  if (recorded !== "") {
    const pair = defaultPair(addressProvider, recorded);
    if (validateProviderModelPair(pair.provider, pair.model).valido) {
      return { ok: true, provider: pair.provider, model: pair.model, origem: "padrao_da_organizacao" };
    }
  }


  const compatibility = COMPATIBILITY_MODELS[addressProvider];
  if (
    compatibility !== undefined &&
    validateProviderModelPair(addressProvider, compatibility).valido
  ) {
    return {
      ok: true,
      provider: addressProvider,
      model: compatibility,
      origem: "compatibilidade_do_provedor",
    };
  }


  const fromCatalog = (await request.lerModeloDoCatalogo?.(addressProvider)) ?? "";
  if (String(fromCatalog).trim() !== "") {
    const pair = defaultPair(addressProvider, String(fromCatalog).trim());
    if (validateProviderModelPair(pair.provider, pair.model).valido) {
      return { ok: true, provider: pair.provider, model: pair.model, origem: "catalogo_do_provedor" };
    }
  }

  return {
    ok: false,
    provider: addressProvider,
    model: "",
    motivo:
      `this installation is on the provider "${addressProvider}"${(recorded === "" ? "" : ` and the saved default model ("${recorded}") isn't from it`)} — there's no model from this provider to save. Choose the model in AI Agent › Providers`,
  };
}


export class InvalidProviderModelPairError extends Error {
  readonly code = "par_provedor_modelo_invalido";
  override readonly name = "ParProvedorModeloInvalidoError";
  constructor(
    readonly provider: string,
    readonly model: string,
    reason: string,
    readonly purpose?: string,
  ) {
    super(
      `Invalid provider/model pair${purpose ? ` no ponto "${purpose}"` : ""}: ${reason}. Fix this point's model in AI Agent → Providers (the pair has to be from the same provider). No call was made.`,
    );
  }
}

interface Logger {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
}

export interface ResolutionRecord {
  organization_id?: string | undefined;

  purpose: string;
  provider: string;
  model: string;

  origem: string;

  motivo?: string | undefined;
}


export function logModelResolution(log: Logger, record: ResolutionRecord): void {
  const fields: Record<string, unknown> = {
    purpose: record.purpose,
    provider: record.provider,
    model: record.model,
    origem_da_configuracao: record.origem,
    ...(record.organization_id ? { organization_id: record.organization_id } : {}),
    ...(record.motivo ? { motivo: record.motivo } : {}),
  };
  if (record.motivo) log.warn("ia: par provedor+modelo recusado antes da chamada", fields);
  else log.info("ia: par provedor+modelo validado", fields);
}


export const defaultLogger: Logger = logger;
