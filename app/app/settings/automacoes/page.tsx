/** Configurações → Automações (issue #2367). */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { DEFAULT_AI_DECIDE, CHAVE_DAS_AUTOMACOES } from "@/lib/automation/ai-decide-da-org";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

import { InterruptorAiDecide } from "./_interruptor";

export const dynamic = "force-dynamic";

const DESCRICAO = "The single brake for the step where the AI chooses among a rule's options, for the whole company.";
// Falhar ABERTO na informação: com a leitura falhando, mostrar LIGADO seria a
// tela afirmar um estado que ela não leu — e a empresa pode ter desligado.
const ERRO_DE_LEITURA =
  "I couldn't read this switch's state right now. While it can't be read, no AI-decides step consults the model. Reload the page; if it keeps happening, tell whoever looks after the installation.";

export default async function AutomacoesSettingsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", activeOrg.orgId)
    .maybeSingle();

  const settings = (data?.settings ?? null) as Record<string, unknown> | null;
  const automacoes = (settings?.[CHAVE_DAS_AUTOMACOES] ?? null) as Record<string, unknown> | null;
  const bruto = automacoes?.ai_decide;
  // A mesma régua do leitor de runtime: só um `false` gravado desliga.
  const ligado = typeof bruto === "boolean" ? bruto : DEFAULT_AI_DECIDE;
  const idioma = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto p-6">
      <CabecalhoDaSubTela titulo={translate("Automations", idioma)} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">{translate(DESCRICAO, idioma)}</p>
      </CabecalhoDaSubTela>

      {error ? (
        <p role="alert" className="max-w-2xl rounded-md border border-destructive/40 p-4 text-sm text-destructive">
          {translate(ERRO_DE_LEITURA, idioma)}
        </p>
      ) : (
        <InterruptorAiDecide ligado={ligado} idioma={idioma} />
      )}
    </div>
  );
}
