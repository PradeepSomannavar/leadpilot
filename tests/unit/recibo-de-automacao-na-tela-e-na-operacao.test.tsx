import { render } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { ActivityTab } from "@/app/app/webhooks/_components/ActivityTab";
import type { AutomationRuleRunRow } from "@/hooks/webhooks/useAutomationRules";
import {
  falhaDeExecucaoParaRecibo,
  resultadoParaRecibo,
} from "@/lib/automation/resultado-para-recibo";
import { execucoesDasRegras } from "@/lib/operacao/regras-automaticas";

const state = vi.hoisted(() => ({ runs: [] as AutomationRuleRunRow[] }));
vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useAutomationRuns: () => ({ data: { data: state.runs }, isLoading: false, refetch: vi.fn() }),
  useResendAutomationRun: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({
  useLocaleDeData: () => undefined,
  useTagDeIdioma: () => "pt-BR",
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const PERSONAL = "Pessoa Sintética pessoa.sintetica@example.test +5511999990000";

async function readInTwoSides(action: AutomationRuleRunRow["actions_result"][number]) {
  const run: AutomationRuleRunRow = {
    id: "recibo-sintetico",
    organization_id: "empresa-sintetica",
    rule_id: "regra-sintetica",
    event_id: null,
    status: "failed",
    actions_result: [action],
    error: null,
    created_at: "2026-10-26T12:00:00Z",
    automation_rules: { name: "Regra sintética" },
  };
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [run], error: null }),
  };
  const supabase = { from: vi.fn().mockReturnValue(query) } as unknown as SupabaseClient;
  const operation = await execucoesDasRegras(
    {
      supabase,
      organizationId: run.organization_id,
      actor: { type: "user", id: "operador-sintetico" },
      requestId: "pedido-sintetico",
    },
    { limite: 10 },
  );
  expect(query.eq).toHaveBeenCalledWith("organization_id", run.organization_id);
  state.runs = [run];
  const screen = render(<ActivityTab />);
  return { operacao: operation, texto: screen.container.textContent ?? "" };
}

describe("protected receipt preserves a useful cause for MCP screen and operation", () => {
  it("the exception maintains class and technical code in both readers, without the personal phrase", async () => {
    const error = Object.assign(new TypeError(PERSONAL), { code: "ECONNRESET" });
    const { texto: text, operacao: operation } = await readInTwoSides(
      falhaDeExecucaoParaRecibo("call_webhook", error),
    );
    expect(text).toContain("We couldn't complete the action.");
    expect(text).toContain("Technical detail: TypeError · ECONNRESET");
    expect(operation[0]?.falhas).toEqual([{ acao: "call_webhook", erro: "ECONNRESET" }]);
    expect(text).not.toContain(PERSONAL);
    expect(JSON.stringify(operation)).not.toContain(PERSONAL);
  });

  it("failure with known reason maintains the explanation of the action, without the transport text", async () => {
    const { texto: text, operacao: operation } = await readInTwoSides(
      resultadoParaRecibo({
        type: "notify_team",
        status: "failed",
        detail: { reason: "whatsapp_falhou", error: PERSONAL },
      }),
    );
    expect(text).toContain("Technical detail: whatsapp_falhou");
    expect(text).not.toContain("Não foi possível concluir a ação");
    expect(operation[0]?.falhas).toEqual([{ acao: "notify_team", erro: "whatsapp_falhou" }]);
    expect(text).not.toContain(PERSONAL);
    expect(JSON.stringify(operation)).not.toContain(PERSONAL);
  });
});
