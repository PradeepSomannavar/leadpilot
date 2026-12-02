

import { resolveBranding, type Branding } from "@/lib/branding";

import { derivarMarca, type CodigoDeMotivo, type Marca, type Regua, type Tema } from "./contraste";
import { logoDaCamada } from "./logo";
import { normalizarHex } from "./rampa";
import {
  ALGORITMO_ATUAL,
  ehPapelConhecido,
  envelopeDeSemente,
  esquemaDaCorDaMarca,
  FORMATO_ATUAL,
  type PapelDaSemente,
} from "./schema";


export type CodigoDaResolucao =
  | "cor_ausente"
  | "envelope_malformado"
  | "semente_invalida"
  | "formato_desconhecido"
  | "algoritmo_desconhecido"
  | "papel_desconhecido"
  | "papel_nao_pinta"
  | "derivacao_falhou"

  | "cor_escura_acromatica";


export type MotivoDaMarca = {
  readonly codigo: CodigoDaResolucao | CodigoDeMotivo;

  readonly origem: string;
  readonly tema: Tema | null;
  readonly alvo: string | null;
  readonly detalhe: string;
};


export type CamadaDeMarca = {
  readonly origem: string;
  readonly nome?: string | null;
  readonly logoUrl?: string | null;
  readonly logoDarkUrl?: string | null;

  readonly cor?: unknown;

  readonly corEscura?: unknown;
};

export type CorResolvida = {

  readonly semente: string;
  readonly papel: PapelDaSemente | "desconhecido";

  readonly derivada: Marca | null;

  readonly corEscura?: { readonly semente: string; readonly derivada: Marca };
};

export type MarcaResolvida = Branding & {
  readonly cor: CorResolvida | null;

  readonly origens: {
    readonly nome: string;
    readonly logoUrl: string;
    readonly logoDarkUrl?: string;
    readonly cor: string;

    readonly corEscura?: string;
  };
  readonly motivos: readonly MotivoDaMarca[];
};

const DEFAULT = "padrao";


function withoutIdentity(text: string): string {
  return text.replace(/#[0-9a-fA-F]{3,8}/g, "#…");
}


function firstDefined(
  layers: readonly CamadaDeMarca[],
  read: (c: CamadaDeMarca) => string | null | undefined,
): { valor: string; origem: string } | null {
  for (const layer of layers) {
    const value = (read(layer) ?? "").trim();
    if (value.length > 0) return { valor: value, origem: layer.origem };
  }
  return null;
}


const memory = new WeakMap<Regua, Map<string, Marca>>();


const SEED_LIMIT = 64;

function deriveWithCache(seed: string, rule: Regua): Marca {
  let bySeed = memory.get(rule);
  if (!bySeed) {
    bySeed = new Map();
    memory.set(rule, bySeed);
  }
  const saved = bySeed.get(seed);
  if (saved) return saved;
  const newValue = derivarMarca(seed, rule);
  bySeed.set(seed, newValue);
  if (bySeed.size > SEED_LIMIT) {

    const oldest = bySeed.keys().next().value;
    if (oldest !== undefined) bySeed.delete(oldest);
  }
  return newValue;
}


function deriveColorDark(
  raw: unknown,
  origin: string,
  rule: Regua,
  reasons: MotivoDaMarca[],
): { semente: string; derivada: Marca } | null {
  const refuse = (code: CodigoDaResolucao, detail: string) => {
    reasons.push({ codigo: code, origem: origin, tema: "escuro", alvo: "--color-accent", detalhe: detail });
    return null;
  };
  if (raw === null || raw === undefined) return null;

  const readLocal = esquemaDaCorDaMarca.safeParse(raw);
  if (!readLocal.success) {
    const inHex = readLocal.error.issues.some((i) => i.path[0] === "semente_hex" && i.code === "custom");
    if (inHex) {
      return refuse(
        "semente_invalida",
        "the dark theme color isn't a color hex (#rgb or #rrggbb); the dark theme keeps deriving from the main color",
      );
    }
    const fields = [...new Set(readLocal.error.issues.map((i) => i.path.join(".") || "(raiz)"))].sort();
    return refuse(
      "envelope_malformado",
      `the dark theme color is outside the expected form (${fields.join(", ")}); the dark theme keeps deriving from the main color`,
    );
  }

  const envelope = readLocal.data;
  if (envelope.format !== FORMATO_ATUAL) {
    return refuse(
      "formato_desconhecido",
      `format ${envelope.format} isn't this version's (${FORMATO_ATUAL}); the dark theme keeps deriving from the main color`,
    );
  }
  if (envelope.algo !== ALGORITMO_ATUAL) {


    reasons.push({
      codigo: "algoritmo_desconhecido",
      origem: origin,
      tema: "escuro",
      alvo: "--color-accent",
      detalhe: `the dark theme color was saved in version ${envelope.algo}; this installation derives in ${ALGORITMO_ATUAL}`,
    });
  }
  if (!ehPapelConhecido(envelope.papel_da_semente) || envelope.papel_da_semente !== "accent") {
    return refuse(
      "papel_nao_pinta",
      "the dark theme color was set only as identity; the dark theme keeps deriving from the main color",
    );
  }

  const seed = normalizarHex(envelope.semente_hex);
  try {
    const derived = deriveWithCache(seed, rule);
    if (derived.origemDaRampa === "produto") {
      reasons.push({
        codigo: "cor_escura_acromatica",
        origem: origin,
        tema: "escuro",
        alvo: "--color-accent",
        detalhe: "the dark theme color is neutral; the dark theme paints with the product's scale",
      });
      return { semente: seed, derivada: derived };
    }
    for (const m of derived.motivos) {
      if (m.tema !== "escuro") continue;
      reasons.push({ codigo: m.codigo, origem: origin, tema: m.tema, alvo: m.alvo, detalhe: m.detalhe });
    }
    return { semente: seed, derivada: derived };
  } catch (error) {
    return refuse("derivacao_falhou", withoutIdentity(error instanceof Error ? error.message : String(error)));
  }
}


function resolveColor(
  raw: unknown,
  origin: string,
  rule: Regua,
  rawDark?: unknown,
): { cor: CorResolvida | null; motivos: MotivoDaMarca[] } {
  const reasons: MotivoDaMarca[] = [];
  const record = (code: CodigoDaResolucao, detail: string, target: string | null = null) => {
    reasons.push({ codigo: code, origem: origin, tema: null, alvo: target, detalhe: detail });
  };


  if (raw === null || (typeof raw === "object" && Object.keys(raw).length === 0)) {
    record("cor_ausente", "the layer declares a color, but with no content");
    return { cor: null, motivos: reasons };
  }
  if (raw === undefined) return { cor: null, motivos: reasons };

  const readLocal = esquemaDaCorDaMarca.safeParse(raw);
  if (!readLocal.success) {


    const inHex = readLocal.error.issues.some((i) => i.path[0] === "semente_hex" && i.code === "custom");
    if (inHex) {
      record("semente_invalida", "semente_hex isn't a color hex (#rgb or #rrggbb)");
    } else {
      const fields = [
        ...new Set(readLocal.error.issues.map((i) => i.path.join(".") || "(raiz)")),
      ].sort();
      record("envelope_malformado", `fields outside the expected form: ${fields.join(", ")}`);
    }
    return { cor: null, motivos: reasons };
  }

  const envelope = readLocal.data;



  if (envelope.format !== FORMATO_ATUAL) {
    record(
      "formato_desconhecido",
      `format ${envelope.format} isn't this version's (${FORMATO_ATUAL}); the product color stays`,
    );
    return { cor: null, motivos: reasons };
  }



  if (envelope.algo !== ALGORITMO_ATUAL) {
    record(
      "algoritmo_desconhecido",
      `derivation saved in version ${envelope.algo}; this installation derives in ${ALGORITMO_ATUAL} and uses the seed as input`,
    );
  }

  const seed = normalizarHex(envelope.semente_hex);
  const role = envelope.papel_da_semente;

  if (!ehPapelConhecido(role)) {


    record(
      "papel_desconhecido",
      "the seed's role isn't known in this version; the color doesn't paint the interface",
      "--color-brand",
    );
    return { cor: { semente: seed, papel: "desconhecido", derivada: null }, motivos: reasons };
  }

  if (role !== "accent") {
    record(
      "papel_nao_pinta",
      "the seed was set only as identity; the interface keeps the product color",
      "--color-brand",
    );
    return { cor: { semente: seed, papel: role, derivada: null }, motivos: reasons };
  }

  try {
    const derived = deriveWithCache(seed, rule);

    const reasonsOfDark: MotivoDaMarca[] = [];
    const colorDark =
      rawDark === undefined || rawDark === null
        ? undefined
        : deriveColorDark(rawDark, origin, rule, reasonsOfDark);
    for (const m of derived.motivos) {


      if (colorDark && m.tema === "escuro") continue;
      reasons.push({ codigo: m.codigo, origem: origin, tema: m.tema, alvo: m.alvo, detalhe: m.detalhe });
    }
    reasons.push(...reasonsOfDark);
    return {
      cor: { semente: seed, papel: role, derivada: derived, ...(colorDark ? { corEscura: colorDark } : {}) },
      motivos: reasons,
    };
  } catch (error) {

    record("derivacao_falhou", withoutIdentity(error instanceof Error ? error.message : String(error)));
    return { cor: { semente: seed, papel: role, derivada: null }, motivos: reasons };
  }
}


export function resolverMarca(layers: readonly CamadaDeMarca[], rule: Regua): MarcaResolvida {
  const name = firstDefined(layers, (c) => c.nome);
  const logo = firstDefined(layers, (c) => c.logoUrl);
  const base = resolveBranding(name?.valor, logo?.valor);


  let logoDark: { valor: string; origem: string } | undefined;
  for (const layer of layers) {
    const dark = layer.logoDarkUrl?.trim();
    if (dark) {
      logoDark = { valor: dark, origem: layer.origem };
      break;
    }
    if (layer.logoUrl?.trim()) break;
  }

  const reasons: MotivoDaMarca[] = [];
  let color: CorResolvida | null = null;
  let originOfColor = DEFAULT;

  for (const layer of layers) {
    if (!("cor" in layer)) continue;
    const attempt = resolveColor(layer.cor, layer.origem, rule, layer.corEscura);
    reasons.push(...attempt.motivos);
    if (attempt.cor) {
      color = attempt.cor;
      originOfColor = layer.origem;
      break;
    }
  }

  return {
    ...base,
    ...(logoDark ? { logoDarkUrl: logoDark.valor } : {}),
    cor: color,
    origens: {
      nome: name?.origem ?? DEFAULT,
      logoUrl: logo?.origem ?? DEFAULT,
      ...(logoDark ? { logoDarkUrl: logoDark.origem } : {}),
      cor: originOfColor,
      ...(color?.corEscura ? { corEscura: originOfColor } : {}),
    },
    motivos: reasons,
  };
}


export type LinhaDaInstalacao = {
  readonly app_name?: string | null;
  readonly logo_url?: string | null;

  readonly logo_path?: string | null;
  readonly logo_dark_path?: string | null;

  readonly favicon_path?: string | null;
  readonly accent_hex?: string | null;

  readonly accent_dark_hex?: string | null;
};


export function camadaDaInstalacao(row: LinhaDaInstalacao | null): CamadaDeMarca {
  if (!row) return { origem: "banco" };
  const hex = (row.accent_hex ?? "").trim();


  const hexDark = (row.accent_dark_hex ?? "").trim();

  const logoUrl = logoDaCamada(row.logo_path, row.logo_url);
  const logoDarkUrl = logoDaCamada(row.logo_dark_path, null);


  if (hex.length === 0) {
    return {
      origem: "banco",
      nome: row.app_name,
      logoUrl,
      ...(logoDarkUrl ? { logoDarkUrl } : {}),
    };
  }
  return {
    origem: "banco",
    nome: row.app_name,
    logoUrl,
    ...(logoDarkUrl ? { logoDarkUrl } : {}),
    cor: envelopeDeSemente(hex),
    ...(hexDark.length > 0 ? { corEscura: envelopeDeSemente(hexDark) } : {}),
  };
}


export function camadaDoAmbiente(source: {
  APP_NAME?: string;
  APP_LOGO_URL?: string;
  APP_ACCENT_HEX?: string;
}): CamadaDeMarca {
  const hex = (source.APP_ACCENT_HEX ?? "").trim();


  if (hex.length === 0) return { origem: "env", nome: source.APP_NAME, logoUrl: source.APP_LOGO_URL };
  return {
    origem: "env",
    nome: source.APP_NAME,
    logoUrl: source.APP_LOGO_URL,
    cor: envelopeDeSemente(hex),
  };
}


export type MarcaDaOrganizacao = {
  readonly app_name?: string | null;
  readonly accent_hex?: string | null;

  readonly logo_path?: string | null;
  readonly logo_dark_path?: string | null;

  readonly accent_dark_hex?: string | null;

  readonly email_from_name?: string | null;
  readonly email_reply_to?: string | null;
};


export function camadaDaOrganizacao(brand: MarcaDaOrganizacao | null): CamadaDeMarca {
  if (!brand) return { origem: "organizacao" };
  const hex = (brand.accent_hex ?? "").trim();
  const hexDark = (brand.accent_dark_hex ?? "").trim();
  const logoUrl = logoDaCamada(brand.logo_path, null);
  const logoDarkUrl = logoDaCamada(brand.logo_dark_path, null);
  if (hex.length === 0)
    return {
      origem: "organizacao",
      nome: brand.app_name,
      logoUrl,
      ...(logoDarkUrl ? { logoDarkUrl } : {}),
    };
  return {
    origem: "organizacao",
    nome: brand.app_name,
    logoUrl,
    ...(logoDarkUrl ? { logoDarkUrl } : {}),
    cor: envelopeDeSemente(hex),
    ...(hexDark.length > 0 ? { corEscura: envelopeDeSemente(hexDark) } : {}),
  };
}
