/** O resolvedor da marca — quem junta as camadas de configuração e NUNCA lança. */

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

/** Códigos que nascem da RESOLUÇÃO (os da derivação vêm de `contraste.ts`). */
export type CodigoDaResolucao =
  | "cor_ausente"
  | "envelope_malformado"
  | "semente_invalida"
  | "formato_desconhecido"
  | "algoritmo_desconhecido"
  | "papel_desconhecido"
  | "papel_nao_pinta"
  | "derivacao_falhou"
  /** A cor do TEMA ESCURO (#2482) é neutra: o escuro pinta com a escala do produto. */
  | "cor_escura_acromatica";

/**
 * Mesma disciplina do `Motivo` de `contraste.ts`: emite FORMA, nunca
 * IDENTIDADE.
 */
export type MotivoDaMarca = {
  readonly codigo: CodigoDaResolucao | CodigoDeMotivo;
  /** Qual camada produziu o motivo (`env`, `organizacao`, …). */
  readonly origem: string;
  readonly tema: Tema | null;
  readonly alvo: string | null;
  readonly detalhe: string;
};

/**
 * Uma camada de configuração. Campos ausentes NÃO apagam a camada de baixo —
 * é isso que "precedência por campo" quer dizer:
 */
export type CamadaDeMarca = {
  readonly origem: string;
  readonly nome?: string | null;
  readonly logoUrl?: string | null;
  readonly logoDarkUrl?: string | null;
  /** O envelope CRU, como veio da fonte — `unknown` de propósito: */
  readonly cor?: unknown;
  /**
   * A cor da marca NO TEMA ESCURO (#2482) — o par, do jeito que `logoDarkUrl`
   * é o par de `logoUrl`. Envelope CRU, mesmo desenho de `cor`:
   */
  readonly corEscura?: unknown;
};

export type CorResolvida = {
  /** O hex do cliente, normalizado. Vai para `--color-brand` mesmo sem pintar. */
  readonly semente: string;
  readonly papel: PapelDaSemente | "desconhecido";
  /** Os tokens derivados. `null` quando a semente não pinta o produto. */
  readonly derivada: Marca | null;
  /** A derivação da SEGUNDA semente (#2482) — só o bloco escuro a consome. */
  readonly corEscura?: { readonly semente: string; readonly derivada: Marca };
};

export type MarcaResolvida = Branding & {
  readonly cor: CorResolvida | null;
  /** De qual camada veio cada campo — o que torna a precedência auditável. */
  readonly origens: {
    readonly nome: string;
    readonly logoUrl: string;
    readonly logoDarkUrl?: string;
    readonly cor: string;
    /** Só existe quando a MESMA camada que venceu a cor definiu a do escuro. */
    readonly corEscura?: string;
  };
  readonly motivos: readonly MotivoDaMarca[];
};

const PADRAO = "padrao";

/** Tira qualquer hex de um texto livre antes de ele virar `detalhe`. */
function semIdentidade(texto: string): string {
  return texto.replace(/#[0-9a-fA-F]{3,8}/g, "#…");
}

/** O primeiro valor não-vazio, na ordem das camadas. `null` = ninguém definiu. */
function primeiroDefinido(
  camadas: readonly CamadaDeMarca[],
  ler: (c: CamadaDeMarca) => string | null | undefined,
): { valor: string; origem: string } | null {
  for (const camada of camadas) {
    const valor = (ler(camada) ?? "").trim();
    if (valor.length > 0) return { valor, origem: camada.origem };
  }
  return null;
}

/** Cache da derivação, por régua e por semente. */
const memoria = new WeakMap<Regua, Map<string, Marca>>();

/** Quantas sementes distintas cada régua guarda. */
const TETO_DE_SEMENTES = 64;

function derivarComCache(semente: string, regua: Regua): Marca {
  let porSemente = memoria.get(regua);
  if (!porSemente) {
    porSemente = new Map();
    memoria.set(regua, porSemente);
  }
  const guardada = porSemente.get(semente);
  if (guardada) return guardada;
  const nova = derivarMarca(semente, regua);
  porSemente.set(semente, nova);
  if (porSemente.size > TETO_DE_SEMENTES) {
    // `Map` preserva a ordem de INSERÇÃO, então a primeira chave é a mais antiga.
    const maisAntiga = porSemente.keys().next().value;
    if (maisAntiga !== undefined) porSemente.delete(maisAntiga);
  }
  return nova;
}

/**
 * A SEGUNDA semente — a cor do tema escuro (#2482), da mesma camada que venceu
 * a cor principal.
 */
function derivarCorEscura(
  cru: unknown,
  origem: string,
  regua: Regua,
  motivos: MotivoDaMarca[],
): { semente: string; derivada: Marca } | null {
  const recusar = (codigo: CodigoDaResolucao, detalhe: string) => {
    motivos.push({ codigo, origem, tema: "escuro", alvo: "--color-accent", detalhe });
    return null;
  };
  if (cru === null || cru === undefined) return null;

  const lido = esquemaDaCorDaMarca.safeParse(cru);
  if (!lido.success) {
    const noHex = lido.error.issues.some((i) => i.path[0] === "semente_hex" && i.code === "custom");
    if (noHex) {
      return recusar(
        "semente_invalida",
        "the dark theme color isn't a color hex (#rgb or #rrggbb); the dark theme keeps deriving from the main color",
      );
    }
    const campos = [...new Set(lido.error.issues.map((i) => i.path.join(".") || "(raiz)"))].sort();
    return recusar(
      "envelope_malformado",
      `the dark theme color is outside the expected form (${campos.join(", ")}); the dark theme keeps deriving from the main color`,
    );
  }

  const envelope = lido.data;
  if (envelope.format !== FORMATO_ATUAL) {
    return recusar(
      "formato_desconhecido",
      `format ${envelope.format} isn't this version's (${FORMATO_ATUAL}); the dark theme keeps deriving from the main color`,
    );
  }
  if (envelope.algo !== ALGORITMO_ATUAL) {
    // Mesmo tratamento do envelope principal: a semente é ENTRADA, então esta
    // versão deriva com o algoritmo dela e anota — é o que faz rollback manter …
    motivos.push({
      codigo: "algoritmo_desconhecido",
      origem,
      tema: "escuro",
      alvo: "--color-accent",
      detalhe: `the dark theme color was saved in version ${envelope.algo}; this installation derives in ${ALGORITMO_ATUAL}`,
    });
  }
  if (!ehPapelConhecido(envelope.papel_da_semente) || envelope.papel_da_semente !== "accent") {
    return recusar(
      "papel_nao_pinta",
      "the dark theme color was set only as identity; the dark theme keeps deriving from the main color",
    );
  }

  const semente = normalizarHex(envelope.semente_hex);
  try {
    const derivada = derivarComCache(semente, regua);
    if (derivada.origemDaRampa === "produto") {
      motivos.push({
        codigo: "cor_escura_acromatica",
        origem,
        tema: "escuro",
        alvo: "--color-accent",
        detalhe: "the dark theme color is neutral; the dark theme paints with the product's scale",
      });
      return { semente, derivada };
    }
    for (const m of derivada.motivos) {
      if (m.tema !== "escuro") continue;
      motivos.push({ codigo: m.codigo, origem, tema: m.tema, alvo: m.alvo, detalhe: m.detalhe });
    }
    return { semente, derivada };
  } catch (erro) {
    return recusar("derivacao_falhou", semIdentidade(erro instanceof Error ? erro.message : String(erro)));
  }
}

/** Valida um envelope cru e, se ele pintar, deriva os tokens. */
function resolverCor(
  cru: unknown,
  origem: string,
  regua: Regua,
  cruEscura?: unknown,
): { cor: CorResolvida | null; motivos: MotivoDaMarca[] } {
  const motivos: MotivoDaMarca[] = [];
  const anotar = (codigo: CodigoDaResolucao, detalhe: string, alvo: string | null = null) => {
    motivos.push({ codigo, origem, tema: null, alvo, detalhe });
  };

  // Campo presente e vazio é anomalia (jsonb `{}`, `null` gravado);
  if (cru === null || (typeof cru === "object" && Object.keys(cru).length === 0)) {
    anotar("cor_ausente", "the layer declares a color, but with no content");
    return { cor: null, motivos };
  }
  if (cru === undefined) return { cor: null, motivos };

  const lido = esquemaDaCorDaMarca.safeParse(cru);
  if (!lido.success) {
    // A distinção que importa para quem lê o diagnóstico: `semente_invalida` é
    // "o operador digitou uma cor errada" (o campo é string e não passou no …
    const noHex = lido.error.issues.some((i) => i.path[0] === "semente_hex" && i.code === "custom");
    if (noHex) {
      anotar("semente_invalida", "semente_hex isn't a color hex (#rgb or #rrggbb)");
    } else {
      const campos = [
        ...new Set(lido.error.issues.map((i) => i.path.join(".") || "(raiz)")),
      ].sort();
      anotar("envelope_malformado", `fields outside the expected form: ${campos.join(", ")}`);
    }
    return { cor: null, motivos };
  }

  const envelope = lido.data;

  // `format` governa o SIGNIFICADO dos campos. Se ele mudou, ler `semente_hex`
  // seria adivinhar — e o dano de pintar o produto inteiro com uma cor mal lida …
  if (envelope.format !== FORMATO_ATUAL) {
    anotar(
      "formato_desconhecido",
      `format ${envelope.format} isn't this version's (${FORMATO_ATUAL}); the product color stays`,
    );
    return { cor: null, motivos };
  }

  // `algo` é o oposto: o que se grava é ENTRADA, então esta versão sabe derivar
  // a partir dela mesmo que outra versão tenha gravado.
  if (envelope.algo !== ALGORITMO_ATUAL) {
    anotar(
      "algoritmo_desconhecido",
      `derivation saved in version ${envelope.algo}; this installation derives in ${ALGORITMO_ATUAL} and uses the seed as input`,
    );
  }

  const semente = normalizarHex(envelope.semente_hex);
  const papel = envelope.papel_da_semente;

  if (!ehPapelConhecido(papel)) {
    // Falhar fechado na AÇÃO (não pintar o produto com uma cor cujo alcance não
    // se entende) e aberto na INFORMAÇÃO (a identidade continua disponível em …
    anotar(
      "papel_desconhecido",
      "the seed's role isn't known in this version; the color doesn't paint the interface",
      "--color-brand",
    );
    return { cor: { semente, papel: "desconhecido", derivada: null }, motivos };
  }

  if (papel !== "accent") {
    anotar(
      "papel_nao_pinta",
      "the seed was set only as identity; the interface keeps the product color",
      "--color-brand",
    );
    return { cor: { semente, papel, derivada: null }, motivos };
  }

  try {
    const derivada = derivarComCache(semente, regua);
    // A segunda semente SÓ entra depois de a principal ter pintado:
    const motivosDoEscuro: MotivoDaMarca[] = [];
    const corEscura =
      cruEscura === undefined || cruEscura === null
        ? undefined
        : derivarCorEscura(cruEscura, origem, regua, motivosDoEscuro);
    for (const m of derivada.motivos) {
      // Com a segunda semente, o escuro deixa de derivar desta: os ajustes que
      // a principal faria no escuro descrevem um bloco que ela não pinta mais.
      if (corEscura && m.tema === "escuro") continue;
      motivos.push({ codigo: m.codigo, origem, tema: m.tema, alvo: m.alvo, detalhe: m.detalhe });
    }
    motivos.push(...motivosDoEscuro);
    return {
      cor: { semente, papel, derivada, ...(corEscura ? { corEscura } : {}) },
      motivos,
    };
  } catch (erro) {
    // Não é `catch` que silencia: o motivo sai com a mensagem real (sem o hex).
    anotar("derivacao_falhou", semIdentidade(erro instanceof Error ? erro.message : String(erro)));
    return { cor: { semente, papel, derivada: null }, motivos };
  }
}

/** Junta as camadas, da MAIS específica para a MAIS genérica. */
export function resolverMarca(camadas: readonly CamadaDeMarca[], regua: Regua): MarcaResolvida {
  const nome = primeiroDefinido(camadas, (c) => c.nome);
  const logo = primeiroDefinido(camadas, (c) => c.logoUrl);
  const base = resolveBranding(nome?.valor, logo?.valor);
  // Uma camada com logo próprio encerra a herança do par: a empresa não pode
  // ganhar o logo escuro de OUTRA marca só porque enviou apenas o padrão.
  let logoEscuro: { valor: string; origem: string } | undefined;
  for (const camada of camadas) {
    const escuro = camada.logoDarkUrl?.trim();
    if (escuro) {
      logoEscuro = { valor: escuro, origem: camada.origem };
      break;
    }
    if (camada.logoUrl?.trim()) break;
  }

  const motivos: MotivoDaMarca[] = [];
  let cor: CorResolvida | null = null;
  let origemDaCor = PADRAO;

  for (const camada of camadas) {
    if (!("cor" in camada)) continue;
    const tentativa = resolverCor(camada.cor, camada.origem, regua, camada.corEscura);
    motivos.push(...tentativa.motivos);
    if (tentativa.cor) {
      cor = tentativa.cor;
      origemDaCor = camada.origem;
      break;
    }
  }

  return {
    ...base,
    ...(logoEscuro ? { logoDarkUrl: logoEscuro.valor } : {}),
    cor,
    origens: {
      nome: nome?.origem ?? PADRAO,
      logoUrl: logo?.origem ?? PADRAO,
      ...(logoEscuro ? { logoDarkUrl: logoEscuro.origem } : {}),
      cor: origemDaCor,
      ...(cor?.corEscura ? { corEscura: origemDaCor } : {}),
    },
    motivos,
  };
}

/** A forma da linha de `platform_branding` que o RESOLVEDOR precisa conhecer. */
export type LinhaDaInstalacao = {
  readonly app_name?: string | null;
  readonly logo_url?: string | null;
  /**
   * O ARQUIVO subido pela tela, dentro do bucket `brand-logos`. Caminho, nunca
   * URL — a razão está no cabeçalho de `lib/branding/logo.ts` (DIRC-C:
   */
  readonly logo_path?: string | null;
  readonly logo_dark_path?: string | null;
  /**
   * O ícone da aba subido pela tela (migration 0443). Não entra na camada de
   * marca: só o `<head>` o usa, lendo a linha crua em `app/layout.tsx`.
   */
  readonly favicon_path?: string | null;
  readonly accent_hex?: string | null;
  /**
   * A cor do TEMA ESCURO (#2482), migration 0627. Opcional e `null` = a
   * instalação não definiu, e os dois temas derivam de `accent_hex` — que é o …
   */
  readonly accent_dark_hex?: string | null;
};

/** A camada do BANCO — a configuração viva da instalação, acima do `.env`. */
export function camadaDaInstalacao(linha: LinhaDaInstalacao | null): CamadaDeMarca {
  if (!linha) return { origem: "banco" };
  const hex = (linha.accent_hex ?? "").trim();
  // A cor do escuro é da MESMA camada que a do claro (#2482): o par se fecha
  // aqui, como o de logo — ver `logoDarkUrl` acima. Hex vazio não vira a chave.
  const hexEscuro = (linha.accent_dark_hex ?? "").trim();
  // O arquivo subido vence a URL colada, DENTRO desta camada — ver `logoDaCamada`.
  const logoUrl = logoDaCamada(linha.logo_path, linha.logo_url);
  const logoDarkUrl = logoDaCamada(linha.logo_dark_path, null);
  // Mesma regra do `.env`: campo vazio é ausência de configuração, não cor com
  // defeito.
  if (hex.length === 0) {
    return {
      origem: "banco",
      nome: linha.app_name,
      logoUrl,
      ...(logoDarkUrl ? { logoDarkUrl } : {}),
    };
  }
  return {
    origem: "banco",
    nome: linha.app_name,
    logoUrl,
    ...(logoDarkUrl ? { logoDarkUrl } : {}),
    cor: envelopeDeSemente(hex),
    ...(hexEscuro.length > 0 ? { corEscura: envelopeDeSemente(hexEscuro) } : {}),
  };
}

/** A camada do `.env` — a SEMENTE, e a que nunca deixa de existir. */
export function camadaDoAmbiente(fonte: {
  APP_NAME?: string;
  APP_LOGO_URL?: string;
  APP_ACCENT_HEX?: string;
}): CamadaDeMarca {
  const hex = (fonte.APP_ACCENT_HEX ?? "").trim();
  // Chave declarada e vazia (`APP_ACCENT_HEX=`) é o estado que o `install.sh`
  // deixa quando o operador não responde — o mesmo caso que `resolveBranding` …
  if (hex.length === 0) return { origem: "env", nome: fonte.APP_NAME, logoUrl: fonte.APP_LOGO_URL };
  return {
    origem: "env",
    nome: fonte.APP_NAME,
    logoUrl: fonte.APP_LOGO_URL,
    cor: envelopeDeSemente(hex),
  };
}

/**
 * O que fica gravado em `organizations.settings.branding` — a marca do cliente
 * final do revendedor, como o RESOLVEDOR precisa conhecer.
 */
export type MarcaDaOrganizacao = {
  readonly app_name?: string | null;
  readonly accent_hex?: string | null;
  /**
   * O logo DESTA organização — caminho dentro de `brand-logos`, sob o prefixo do
   * próprio `organization_id`. Sem `logo_url` par:
   */
  readonly logo_path?: string | null;
  readonly logo_dark_path?: string | null;
  /**
   * A cor do TEMA ESCURO desta organização (#2482) — a chave `accent_dark_hex`
   * de `settings.branding`, sem coluna nova:
   */
  readonly accent_dark_hex?: string | null;
  /**
   * O NOME de exibição e o "responder para" do e-mail que a AUTOMAÇÃO manda ao
   * cliente final (#3287, fatia 1).
   */
  readonly email_from_name?: string | null;
  readonly email_reply_to?: string | null;
};

/** A camada da ORGANIZAÇÃO — o cliente do revendedor, acima de tudo. */
export function camadaDaOrganizacao(marca: MarcaDaOrganizacao | null): CamadaDeMarca {
  if (!marca) return { origem: "organizacao" };
  const hex = (marca.accent_hex ?? "").trim();
  const hexEscuro = (marca.accent_dark_hex ?? "").trim();
  const logoUrl = logoDaCamada(marca.logo_path, null);
  const logoDarkUrl = logoDaCamada(marca.logo_dark_path, null);
  if (hex.length === 0)
    return {
      origem: "organizacao",
      nome: marca.app_name,
      logoUrl,
      ...(logoDarkUrl ? { logoDarkUrl } : {}),
    };
  return {
    origem: "organizacao",
    nome: marca.app_name,
    logoUrl,
    ...(logoDarkUrl ? { logoDarkUrl } : {}),
    cor: envelopeDeSemente(hex),
    ...(hexEscuro.length > 0 ? { corEscura: envelopeDeSemente(hexEscuro) } : {}),
  };
}
