
import { z } from "zod";

import type { McpToolDefinition } from "../types";

const MODULE_NOT_INSTALLED_HINT =
  "the fees module isn't installed on this installation (ask the administrator to install it in Installation settings › Modules) — this capability shouldn't be turned on in any agent in the meantime";

function isTableNonexistent(error: { code?: string } | null): boolean {
  return error?.code === "42P01";
}



const contractInputShape = {
  lead_id: z.string().uuid().describe("The case (lead) whose fee contract you want to see."),
};

export const crmGetProfessionalFeeContract: McpToolDefinition<typeof contractInputShape> = {
  name: "crm_get_honorarios_contrato",
  description:
    "Brings a case's fee contract: model (fixed, success-based or mixed), fixed amount and/or success percentage. Use it before talking about amounts with the customer — never estimate or remember a number. If there's no contract for this case, it returns `contrato: null`: say the team will confirm, don't make up an amount. In a support conversation, only the contract of this conversation's contact's case.",
  inputSchema: contractInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {

    if (ctx.contatoDoTurno) {
      const { data: caseItem, error: caseErr } = await ctx.supabase
        .from("crm_leads")
        .select("id, contact_id")
        .eq("organization_id", ctx.organizationId)
        .eq("id", input.lead_id)
        .maybeSingle();

      if (caseErr) {
        if (isTableNonexistent(caseErr)) {
          throw new Error(`honorarios_contrato_falhou: ${MODULE_NOT_INSTALLED_HINT}`);
        }
        throw new Error(`honorarios_contrato_falhou: ${caseErr.message}`);
      }

      if (!caseItem || caseItem.contact_id !== ctx.contatoDoTurno) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the fee contract of a case that isn't this customer's isn't yours to see; carry on the conversation with whoever is talking.",
        };
      }
    }

    const { data, error } = await ctx.supabase
      .from("honorarios_contratos")
      .select("id, modelo, valor_fixo_cents, percentual_exito, repasse_advogado_pct")
      .eq("organization_id", ctx.organizationId)
      .eq("lead_id", input.lead_id)
      .maybeSingle();

    if (error) {
      if (isTableNonexistent(error)) {
        throw new Error(`honorarios_contrato_falhou: ${MODULE_NOT_INSTALLED_HINT}`);
      }
      throw new Error(`honorarios_contrato_falhou: ${error.message}`);
    }

    return { contrato: data ?? null };
  },
};



const installmentsInputShape = {
  contrato_id: z.string().uuid().describe("The contract whose installments you want to see."),
};

export const crmListProfessionalFeeInstallments: McpToolDefinition<typeof installmentsInputShape> = {
  name: "crm_list_honorarios_parcelas",
  description:
    "Lists a fee contract's installments, in order, with due date, amount and status (pending, paid or overdue). Use it to answer about an open installment, a due date or to confirm a payment was already recorded. In a support conversation, only the installments of the contract of this conversation's contact's case.",
  inputSchema: installmentsInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {


    if (ctx.contatoDoTurno) {
      const { data: contract, error: contractErr } = await ctx.supabase
        .from("honorarios_contratos")
        .select("id, lead_id")
        .eq("organization_id", ctx.organizationId)
        .eq("id", input.contrato_id)
        .maybeSingle();

      if (contractErr) {
        if (isTableNonexistent(contractErr)) {
          throw new Error(`honorarios_parcelas_falhou: ${MODULE_NOT_INSTALLED_HINT}`);
        }
        throw new Error(`honorarios_parcelas_falhou: ${contractErr.message}`);
      }

      const { data: caseItem, error: caseErr } = contract?.lead_id
        ? await ctx.supabase
            .from("crm_leads")
            .select("id, contact_id")
            .eq("organization_id", ctx.organizationId)
            .eq("id", contract.lead_id)
            .maybeSingle()
        : { data: null, error: null };

      if (caseErr) {
        if (isTableNonexistent(caseErr)) {
          throw new Error(`honorarios_parcelas_falhou: ${MODULE_NOT_INSTALLED_HINT}`);
        }
        throw new Error(`honorarios_parcelas_falhou: ${caseErr.message}`);
      }

      if (!contract || !caseItem || caseItem.contact_id !== ctx.contatoDoTurno) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the installments of a contract that isn't this customer's aren't yours to see; carry on the conversation with whoever is talking.",
        };
      }
    }

    const { data, error } = await ctx.supabase
      .from("honorarios_parcelas")



      .select("id, numero, vencimento, valor_cents, currency, status")
      .eq("organization_id", ctx.organizationId)
      .eq("contrato_id", input.contrato_id)
      .order("numero", { ascending: true });

    if (error) {
      if (isTableNonexistent(error)) {
        throw new Error(`honorarios_parcelas_falhou: ${MODULE_NOT_INSTALLED_HINT}`);
      }
      throw new Error(`honorarios_parcelas_falhou: ${error.message}`);
    }

    return { parcelas: data ?? [] };
  },
};
