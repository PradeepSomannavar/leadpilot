
import { escolherModeloNoCatalogo } from "@/lib/ai/agents/escolher-modelo";
import { audit } from "@/lib/audit";
import type { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDoPadrao =
  | {
      ok: true;
      provider: string;
      modelo: string;

      origem: "curado" | "automatico";
    }
  | {
      ok: false;

      motivo: "sem_modelo_no_catalogo" | "leitura_falhou" | "escrita_recusada";
    };

export interface PedidoDePadrao {
  admin: ReturnType<typeof createAdminClient>;
  /** Resolvido da sessão por quem chama — nunca do corpo da requisição. */
  orgId: string;
  actorUserId: string;
  provider: string;
}

export async function definirPadraoDeIaDaOrganizacao(
  p: PedidoDePadrao,
): Promise<ResultadoDoPadrao> {
  const choice = await escolherModeloNoCatalogo(p.admin, p.provider);
  if (choice === null) return { ok: false, motivo: "leitura_falhou" };
  if (!choice.escolhido) return { ok: false, motivo: "sem_modelo_no_catalogo" };

  const { data: currentOrg, error: readErr } = await p.admin
    .from("organizations")
    .select("settings")
    .eq("id", p.orgId)
    .maybeSingle();
  if (readErr || !currentOrg) return { ok: false, motivo: "leitura_falhou" };

  const currentSettings = (currentOrg.settings ?? {}) as Record<string, unknown>;
  const currentLlm = (currentSettings.llm ?? {}) as Record<string, unknown>;
  const settings = {
    ...currentSettings,
    llm: { ...currentLlm, provider: p.provider, default_model: choice.modelId },
  };

  const { data: recorded, error: writeErr } = await p.admin
    .from("organizations")
    .update({ settings })
    .eq("id", p.orgId)
    .select("settings")
    .maybeSingle();


  if (writeErr || !recorded) return { ok: false, motivo: "escrita_recusada" };



  void audit({
    action: "ai.org_default_updated",
    organizationId: p.orgId,
    actorUserId: p.actorUserId,
    resourceType: "organization",
    resourceId: p.orgId,
    metadata: {
      provider: p.provider,
      default_model: choice.modelId,
      origem: "onboarding",
    },
  });

  return { ok: true, provider: p.provider, modelo: choice.modelId, origem: choice.origem };
}
