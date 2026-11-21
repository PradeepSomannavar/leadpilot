/** A CONTA A RECEBER DO GANHO PELO BARRAMENTO — #1477, item 1 da CR do PR #2220. */
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { audit } from "@/lib/audit";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { comandaDoGanho, ORIGEM_DA_COMANDA_DO_GANHO } from "./comanda-do-ganho";

/** A chave do consumidor em `event_log.consumed_by`. */
export const COMANDA_DO_GANHO_KEY = "financeiro.comanda-do-ganho.v1";

/** O interruptor, em `crm_pipelines.settings`. Só o booleano `true` liga: */
export const CHAVE_DA_COMANDA_NO_GANHO = "comanda_no_ganho";

/** O `DEFAULT` da coluna `crm_leads.currency` (`supabase/baseline.sql`). */
export const MOEDA_PADRAO_DO_LEAD = "BRL";

const resultado = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: COMANDA_DO_GANHO_KEY,
  status,
  detail,
});

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor : null;
}

async function handle(row: EventRow): Promise<HandlerResult> {
  const leadId = texto(row.payload.lead_id) ?? texto(row.entity_id);
  if (!leadId) return resultado("skipped", "sem_negocio");

  const admin = createAdminClient();
  const { data: lead, error: erroLeitura } = await admin
    .from("crm_leads")
    .select("status, pipeline_id, contact_id, owner_user_id, value_cents, currency")
    .eq("id", leadId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (erroLeitura) return resultado("error", `negocio: ${erroLeitura.message}`);
  if (!lead) return resultado("skipped", "negocio_nao_encontrado");

  const negocio = lead as {
    status: string | null;
    pipeline_id: string | null;
    contact_id: string | null;
    owner_user_id: string | null;
    value_cents: number | string | null;
    currency: string | null;
  };
  // O evento é PISTA, não fato: `emit_event` aceita chamador `authenticated`
  // com papel `viewer` e `lead.won` não está na lista reservada dele, então um …
  if (negocio.status !== "won") return resultado("skipped", "negocio_nao_ganho");

  const pipelineId = texto(negocio.pipeline_id);
  if (!pipelineId) return resultado("skipped", "sem_funil");

  const { data: funil, error: erroFunil } = await admin
    .from("crm_pipelines")
    .select("name, vocabulary, settings")
    .eq("id", pipelineId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (erroFunil) return resultado("error", `funil: ${erroFunil.message}`);

  const linhaDoFunil = funil as { name?: unknown; vocabulary?: unknown; settings?: unknown } | null;
  const settings = linhaDoFunil?.settings;
  const ligado =
    settings !== null &&
    typeof settings === "object" &&
    (settings as Record<string, unknown>)[CHAVE_DA_COMANDA_NO_GANHO] === true;
  if (!ligado) return resultado("skipped", "comanda_no_ganho_desligada");
  // A comanda é módulo de tabela (#1907): sem o `financeiro` instalado, `sales`
  // não existe.
  if (!(await moduloLigado(admin, "financeiro"))) {
    return resultado("skipped", "modulo_financeiro_nao_instalado");
  }

  // A descrição do item vem do FUNIL, nunca do título do negócio (que costuma
  // ser nome/telefone do contato e fica fora da cascata de redact se copiado) …
  const vocabulario = linhaDoFunil?.vocabulary as Record<string, unknown> | null | undefined;
  const descricao = [texto(vocabulario?.deal) ?? "Deal", texto(linhaDoFunil?.name)]
    .filter(Boolean)
    .join(" · ");

  // `value_cents` não tem unidade escrita — a coluna é um inteiro e o rótulo é
  // de fora.
  const moedaDoNegocio = texto(negocio.currency);
  const moedaDeclarada = moedaDoNegocio && moedaDoNegocio !== MOEDA_PADRAO_DO_LEAD
    ? moedaDoNegocio
    : null;
  if (moedaDeclarada) {
    const moedaDaOrg = await moedaDaOrganizacao(admin, row.organization_id);
    if (moedaDeclarada !== moedaDaOrg) {
      return resultado("skipped", `moeda_divergente:${moedaDeclarada}!=${moedaDaOrg}`);
    }
  }

  const desfecho = await comandaDoGanho(admin, {
    organizationId: row.organization_id,
    leadId,
    contactId: texto(negocio.contact_id),
    // O valor SEMPRE do banco, nunca do payload: o payload é forjável (acima).
    valorCents: negocio.value_cents,
    descricao,
    // O `event_log` não tem ator (CR do mantenedor): o atendente é o dono do
    // negócio, que pode ser nulo — decisão do próprio CR, não aqui.
    userId: texto(negocio.owner_user_id),
  });

  switch (desfecho.estado) {
    case "criado":
      // O audit do item 1 da #2475: a comanda aberta SEM o rastro de quem
      // abriu é invisível no painel de auditoria, e é o único jeito do …
      await audit({
        action: "comanda.aberta",
        organizationId: row.organization_id,
        resourceType: "sale",
        resourceId: desfecho.comandaId,
        metadata: {
          origem: ORIGEM_DA_COMANDA_DO_GANHO,
          number: desfecho.numero,
          lead_id: leadId,
          value_cents: desfecho.valorCents,
        },
      });
      return resultado("ok", `criado:${desfecho.numero}`);
    case "ja_existia":
      return resultado("ok", "ja_existia");
    case "ignorado":
      return resultado("skipped", desfecho.motivo);
    default:
      return resultado("error", desfecho.erro);
  }
}

/** O consumidor de `lead.won`. */
export const comandaDoGanhoHandler: EventHandler = {
  key: COMANDA_DO_GANHO_KEY,
  naOrgParada: "roda",
  events: ["lead.won"],
  handle,
};
