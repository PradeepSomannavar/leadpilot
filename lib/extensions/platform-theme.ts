
import { logger } from "@/lib/logger";
import { installationValue } from "@/lib/installation/config";
import { createAdminClient } from "@/lib/supabase/admin";

import {
  extensionThemeCss,
  INSTALLATION_SCOPE,
  themeContributionSchema,
  withoutActionColorKeys,
  type ExtensionTheme,
} from "./theme";


export const PLATFORM_THEME_KEY = "APP_TEMA_DA_PLATAFORMA";

const TTL_MEMO_MS = 30_000;


const LIMIT_OF_INSTALLATIONS = 128;


export type InstalledTheme = {
  readonly instalacaoId: string;

  readonly rotulo: string;
  readonly versao: string;
  readonly tema: ExtensionTheme;
};




const SELECT_FROM_INSTALLATION =
  "id,publisher,name,version,removed_at,extension_artifacts!extension_installations_artifact_id_fkey(manifest)" as const;

function themeOfManifest(manifest: unknown): ExtensionTheme | null {
  if (typeof manifest !== "object" || manifest === null) return null;
  const contributionsLocal = (manifest as Record<string, unknown>).contributions;
  if (typeof contributionsLocal !== "object" || contributionsLocal === null) return null;
  const raw = (contributionsLocal as Record<string, unknown>).theme;
  if (raw === undefined) return null;
  const themeLocal = themeContributionSchema.safeParse(raw);
  return themeLocal.success ? themeLocal.data : null;
}

function ofArtifact(value: unknown): unknown {
  const artifact = Array.isArray(value) ? value[0] : value;
  if (typeof artifact !== "object" || artifact === null) return null;
  return (artifact as Record<string, unknown>).manifest;
}


export async function installedPlatformThemes(): Promise<readonly InstalledTheme[]> {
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
    const themes: InstalledTheme[] = [];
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


export async function platformThemeId(): Promise<string | null> {
  try {
    const { valor: valueLocal } = await installationValue(PLATFORM_THEME_KEY);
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

export type ThemeCheck =
  | { readonly ok: true; readonly tema: ExtensionTheme }
  | { readonly ok: false; readonly motivo: "nao_instalada" | "sem_tema" | "banco_indisponivel" };


export async function checkPlatformTheme(installationId: string): Promise<ThemeCheck> {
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
  const id = await platformThemeId();
  if (id === null) return { css: null, memoizavel: true };

  const check = await checkPlatformTheme(id);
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



  const { css, motivos: reasons } = extensionThemeCss(
    withoutActionColorKeys(check.tema),
    INSTALLATION_SCOPE,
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


export async function platformThemeCss(disabled: boolean): Promise<string | null> {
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


export function invalidatePlatformTheme(): void {
  const global = globalThis as GlobalState;
  global.__geracaoTemaDaPlataformaDaInstalacao =
    (global.__geracaoTemaDaPlataformaDaInstalacao ?? 0) + 1;
  delete global.__temaDaPlataformaDaInstalacao;
}
