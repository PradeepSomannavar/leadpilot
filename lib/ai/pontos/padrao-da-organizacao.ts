/**
 * A IA DA EMPRESA, ESCRITA NO PASSO EM QUE A PESSOA ESCOLHE — o padrão da
 * organização (`organizations.settings.llm`).
 */
import { escolherModeloNoCatalogo } from "@/lib/ai/agents/escolher-modelo";
import { audit } from "@/lib/audit";
import type { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoDoPadrao =
  | {
      ok: true;
      provider: string;
      modelo: string;
      /** De onde o modelo saiu: o marcado como padrão, ou a escolha automática. */
      origem: "curado" | "automatico";
    }
  | {
      ok: false;
      /** `sem_modelo_no_catalogo` é o único que a tela precisa distinguir: */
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
  const escolha = await escolherModeloNoCatalogo(p.admin, p.provider);
  if (escolha === null) return { ok: false, motivo: "leitura_falhou" };
  if (!escolha.escolhido) return { ok: false, motivo: "sem_modelo_no_catalogo" };

  const { data: orgAtual, error: leituraErr } = await p.admin
    .from("organizations")
    .select("settings")
    .eq("id", p.orgId)
    .maybeSingle();
  if (leituraErr || !orgAtual) return { ok: false, motivo: "leitura_falhou" };

  const settingsAtuais = (orgAtual.settings ?? {}) as Record<string, unknown>;
  const llmAtual = (settingsAtuais.llm ?? {}) as Record<string, unknown>;
  const settings = {
    ...settingsAtuais,
    llm: { ...llmAtual, provider: p.provider, default_model: escolha.modelId },
  };

  const { data: gravado, error: escritaErr } = await p.admin
    .from("organizations")
    .update({ settings })
    .eq("id", p.orgId)
    .select("settings")
    .maybeSingle();
  // Zero linhas volta como SUCESSO no PostgREST: sem esta conferência, o passo
  // diria "gravado" para uma escrita que não aconteceu.
  if (escritaErr || !gravado) return { ok: false, motivo: "escrita_recusada" };

  // Mesma ação de auditoria do PATCH da tela de provedores: é a MESMA mutação
  // (o padrão de IA da organização), vista de outra porta.
  void audit({
    action: "ai.org_default_updated",
    organizationId: p.orgId,
    actorUserId: p.actorUserId,
    resourceType: "organization",
    resourceId: p.orgId,
    metadata: {
      provider: p.provider,
      default_model: escolha.modelId,
      origem: "onboarding",
    },
  });

  return { ok: true, provider: p.provider, modelo: escolha.modelId, origem: escolha.origem };
}
