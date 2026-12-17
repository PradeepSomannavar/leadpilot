
import type { SupabaseClient } from "@supabase/supabase-js";

import { PROVIDER_BY_ID } from "@/lib/ai/points/providers";
import { readEnvironment, isNameStillPlaceholder, type EnvironmentSource } from "@/lib/installation/environment";

export interface InstallationSnapshot {
  empresa: { nome: string | null; aindaSemNomeProprio: boolean };
  inteligencia: {
    provedor: string;
    rotulo: string;
    origemDaChave: "org" | "instalacao" | "nenhuma";

    chaveEmVerificacao: boolean;

    chaveDaOrg: { id: string; label: string; final: string } | null;
    modeloCurado: string | null;
    prontaParaPublicar: boolean;
  };
  whatsapp: { transporteApontado: boolean; canais: { total: number; conectados: number } | null };
  email: { configurado: boolean };
  funil: { id: string; nome: string } | null;
}


export function orgProvider(settings: unknown): string {
  const llm = (settings as { llm?: unknown } | null)?.llm;
  const p = (llm as { provider?: unknown } | null | undefined)?.provider;
  return typeof p === "string" && p.trim() !== "" ? p : "anthropic";
}

export interface SnapshotDependencies {
  /** Client com a sessão do usuário — o RLS faz o escopo. */
  supabase: SupabaseClient;
  orgId: string;

  ambiente?: EnvironmentSource;

  contarCanais?: () => Promise<{ total: number; conectados: number } | null>;
}

export async function readInstallationSnapshot(
  deps: SnapshotDependencies,
): Promise<InstallationSnapshot> {
  const { supabase, orgId } = deps;
  const environment = readEnvironment(deps.ambiente);

  const { data: orgRow } = await supabase
    .from("organizations")
    .select("slug, display_name, settings")
    .eq("id", orgId)
    .maybeSingle();

  const provider = orgProvider(orgRow?.settings);



  const { data: credentials } = await supabase
    .from("ai_provider_credentials")
    .select("id, label, api_key_last4, validated_at")
    .eq("organization_id", orgId)
    .eq("provider", provider)
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(5);

  const credential = (credentials ?? []).find((c) => c.validated_at !== null) ?? null;
  const inVerification =
    !credential && (credentials ?? []).some((c) => c.validated_at === null);

  const { data: template } = await supabase
    .from("ai_models")
    .select("model_id")
    .eq("provider", provider)
    .eq("is_default_for_provider", true)
    .is("deprecated_at", null)
    .limit(1)
    .maybeSingle();

  const { data: pipeline } = await supabase
    .from("crm_pipelines")
    .select("id, name")
    .eq("organization_id", orgId)
    .eq("is_default", true)
    .eq("is_archived", false)
    .maybeSingle();

  const sourceOfKey: InstallationSnapshot["inteligencia"]["origemDaChave"] = credential
    ? "org"
    : environment.chavesDeProvedor[provider] === true
      ? "instalacao"
      : "nenhuma";

  const templateCurated = (template?.model_id as string | undefined) ?? null;

  return {
    empresa: {
      nome: (orgRow?.display_name as string | null) ?? null,
      aindaSemNomeProprio: isNameStillPlaceholder(orgRow ?? {}),
    },
    inteligencia: {
      provedor: provider,
      rotulo: PROVIDER_BY_ID.get(provider)?.rotulo ?? provider,
      origemDaChave: sourceOfKey,
      chaveEmVerificacao: inVerification,
      chaveDaOrg: credential
        ? {
            id: credential.id as string,
            label: credential.label as string,
            final: credential.api_key_last4 as string,
          }
        : null,
      modeloCurado: templateCurated,


      prontaParaPublicar: sourceOfKey !== "nenhuma" && Boolean(templateCurated),
    },
    whatsapp: {
      transporteApontado: environment.transporteDeWhatsapp.apontado && environment.transporteDeWhatsapp.comChave,
      canais: deps.contarCanais ? await deps.contarCanais() : null,
    },
    email: { configurado: environment.email },
    funil: pipeline ? { id: pipeline.id as string, nome: pipeline.name as string } : null,
  };
}
