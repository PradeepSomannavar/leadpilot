
import { logger } from "@/lib/logger";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  cssDaExtensaoDeTema,
  ESCOPO_DA_INSTALACAO,
  esquemaDaContribuicaoDeTema,
  semAsChavesDaCorDeAcao,
  type TemaDeExtensao,
} from "./tema";


export const CHAVE_TEMA_DA_PLATAFORMA = "APP_TEMA_DA_PLATAFORMA";

const TTL_MEMO_MS = 30_000;


const LIMIT_OF_INSTALLATIONS = 128;


export type TemaInstalado = {
  readonly instalacaoId: string;

  readonly rotulo: string;
  readonly versao: string;
  readonly tema: TemaDeExtensao;
};




const SELECT_FROM_INSTALLATION =
  "id,publisher,name,version,removed_at,extension_artifacts!extension_installations_artifact_id_fkey(manifest)" as const;

function themeOfManifest(manifest: unknown): TemaDeExtensao | null {
  if (typeof manifest !== "object" || manifest === null) return null;
  const contributionsLocal = (manifest as Record<string, unknown>).contributions;
  if (typeof contributionsLocal !== "object" || contributionsLocal === null) return null;
  const raw = (contributionsLocal as Record<string, unknown>).theme;
  if (raw === undefined) return null;
  const themeLocal = esquemaDaContribuicaoDeTema.safeParse(raw);
  return themeLocal.success ? themeLocal.data : null;
}

function ofArtifact(value: unknown): unknown {
  const artifact = Array.isArray(value) ? value[0] : value;
  if (typeof artifact !== "object" || artifact === null) return null;
  return (artifact as Record<string, unknown>).manifest;
}


export async function temasInstaladosDaPlataforma(): Promise<readonly TemaInstalado[]> {
  try {
    const { data, error } = await createAdminClient()
      .from("extension_installations")
      .select(SELECT_FROM_INSTALLATION)
      .is("removed_at", null)
      .order("installed_at", { ascending: false })
      .limit(LIMIT_OF_INSTALLATIONS);
    if (error) {
      logger.warn("tema da plataforma: a lista de extensões instaladas não foi lida", {
        codigo: "platform_theme_list_failed",
      });
      return [];
    }
    const themes: TemaInstalado[] = [];
    for (const row of data ?? []) {
      const themeLocal2 = themeOfManifest(ofArtifact(row.extension_artifacts));
      if (themeLocal2 === null) continue;
      themes.push({
        instalacaoId: row.id,
        rotulo: `${row.publisher}/${row.name}`,
        versao: row.version,
        tema: themeLocal2,
      });
    }
    return themes;
  } catch (errorLocal) {
    logger.warn("tema da plataforma: a lista de extensões instaladas não foi lida", {
      codigo: "platform_theme_list_failed",
      erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return [];
  }
}


export async function idDoTemaDaPlataforma(): Promise<string | null> {
  try {
    const { valor: valueLocal } = await valorDaInstalacao(CHAVE_TEMA_DA_PLATAFORMA);
    const id = valueLocal?.trim();
    return id ? id : null;
  } catch (errorLocal2) {
    logger.warn("tema da plataforma: a escolha não foi lida", {
      codigo: "platform_theme_read_failed",
      erro: errorLocal2 instanceof Error ? errorLocal2.message : String(errorLocal2),
    });
    return null;
  }
}

export type ConferenciaDoTema =
  | { readonly ok: true; readonly tema: TemaDeExtensao }
  | { readonly ok: false; readonly motivo: "nao_instalada" | "sem_tema" | "banco_indisponivel" };


export async function conferirTemaDaPlataforma(installationId: string): Promise<ConferenciaDoTema> {
  let data: unknown;
  try {
    const reply = await createAdminClient()
      .from("extension_installations")
      .select(SELECT_FROM_INSTALLATION)
      .eq("id", installationId)
      .is("removed_at", null)
      .maybeSingle();
    if (reply.error) {
      logger.warn("tema da plataforma: a instalação escolhida não foi conferida", {
        codigo: "platform_theme_check_failed",
      });
      return { ok: false, motivo: "banco_indisponivel" };
    }
    data = reply.data;
  } catch (errorLocal3) {
    logger.warn("tema da plataforma: a instalação escolhida não foi conferida", {
      codigo: "platform_theme_check_failed",
      erro: errorLocal3 instanceof Error ? errorLocal3.message : String(errorLocal3),
    });
    return { ok: false, motivo: "banco_indisponivel" };
  }

  if (typeof data !== "object" || data === null) return { ok: false, motivo: "nao_instalada" };
  const themeLocal3 = themeOfManifest(ofArtifact((data as Record<string, unknown>).extension_artifacts));
  if (themeLocal3 === null) return { ok: false, motivo: "sem_tema" };
  return { ok: true, tema: themeLocal3 };
}

type ThemeCache = {
  readonly css: string | null;
  readonly expiraEm: number;
};
type GlobalState = typeof globalThis & {
  __temaDaPlataformaDaInstalacao?: ThemeCache;
  __geracaoTemaDaPlataformaDaInstalacao?: number;
};


async function readOfDatabase(): Promise<{
  readonly css: string | null;
  readonly memoizavel: boolean;
}> {
  const id = await idDoTemaDaPlataforma();
  if (id === null) return { css: null, memoizavel: true };

  const check = await conferirTemaDaPlataforma(id);
  if (!check.ok) {


    const memoizable = check.motivo !== "banco_indisponivel";
    if (memoizable) {
      logger.warn("tema da plataforma: a escolha gravada não vale mais; paleta de fábrica", {
        codigo: "platform_theme_stale",
        motivo: check.motivo,
      });
    }
    return { css: null, memoizavel: memoizable };
  }



  const { css, motivos: reasons } = cssDaExtensaoDeTema(
    semAsChavesDaCorDeAcao(check.tema),
    ESCOPO_DA_INSTALACAO,
  );
  if (reasons.length > 0) {
    logger.warn("tema da plataforma: o tema escolhido não foi aplicado como está", {
      codigo: "platform_theme_refused",
      motivos: reasons,
    });
    return { css: null, memoizavel: true };
  }
  return { css, memoizavel: true };
}

async function readMemoized(): Promise<string | null> {
  const global = globalThis as GlobalState;
  const current = global.__temaDaPlataformaDaInstalacao;
  if (current && current.expiraEm > Date.now()) return current.css;

  const generation = global.__geracaoTemaDaPlataformaDaInstalacao ?? 0;
  const { css, memoizavel: memoizableLocal1 } = await readOfDatabase();


  if (memoizableLocal1 && (global.__geracaoTemaDaPlataformaDaInstalacao ?? 0) === generation) {
    global.__temaDaPlataformaDaInstalacao = { css, expiraEm: Date.now() + TTL_MEMO_MS };
  }
  return css;
}


export async function cssDoTemaDaPlataforma(disabled: boolean): Promise<string | null> {
  if (disabled) return null;
  try {
    return await readMemoized();
  } catch (errorLocal4) {
    logger.warn("tema da plataforma: indisponível; paleta de fábrica", {
      codigo: "platform_theme_unavailable",
      erro: errorLocal4 instanceof Error ? errorLocal4.message : String(errorLocal4),
    });
    return null;
  }
}


export function invalidarTemaDaPlataforma(): void {
  const global = globalThis as GlobalState;
  global.__geracaoTemaDaPlataformaDaInstalacao =
    (global.__geracaoTemaDaPlataformaDaInstalacao ?? 0) + 1;
  delete global.__temaDaPlataformaDaInstalacao;
}
