import { beforeEach, describe, expect, it, vi } from "vitest";

const CONV = "44444444-4444-4444-8444-444444444444";
const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "66666666-6666-4666-8666-666666666666";

const warnLeadCrm = vi.fn(async (..._a: unknown[]) => ({ avisado: true }));
const decide = vi.fn();

vi.mock("@/lib/ai/handoff/aviso-ao-lead", () => ({ avisarLeadDoCrm: (...a: unknown[]) => warnLeadCrm(...a) }));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decidirElegibilidadeDaConversaViaSupabase: (...a: unknown[]) => decide(...a),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const updates: Array<Record<string, unknown>> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      update: (p: Record<string, unknown>) => {
        updates.push(p);
        return chain;
      },
      insert: () => chain,
      eq: () => chain,
      maybeSingle: () =>
        Promise.resolve({
          data: { id: CONV, organization_id: ORG, contact_id: CONTACT, last_handoff_at: null, last_handoff_reason: null },
          error: null,
        }),
      then: (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r),
    };
    return {
      from: () => chain,
      rpc: () => Promise.resolve({ error: null }),
      channel: () => ({ send: () => Promise.resolve(), subscribe: () => ({}) }),
    };
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(), isServiceRoleConfigured: () => false }));

import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";

beforeEach(() => {
  vi.clearAllMocks();
  updates.length = 0;
});

describe("triggerHandoff · eligibility gate", () => {
  it("gate 'allowlist' + unauthorized (lockByAllowlist) → DOES NOT trigger, DOES NOT warn, DOES NOT interfere with the conversation", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "sem_autorizacao", bloqueioPorAllowlist: true });
    const r = await triggerHandoff({ conversationId: CONV, organizationId: ORG, reason: "low_sentiment", origem: "sentimento" });
    expect(r.triggered).toBe(false);
    expect(r.reason).toContain("nao_elegivel");
    expect(warnLeadCrm).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("already permanently silenced (silenced_conversation) → DOES NOT re-trigger or re-warn", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
    const r = await triggerHandoff({ conversationId: CONV, organizationId: ORG, reason: "low_confidence", origem: "legado_confianca" });
    expect(r.triggered).toBe(false);
    expect(warnLeadCrm).not.toHaveBeenCalled();
  });

  it("error reading eligibility → DOES NOT fire (fail-closed, the event re-tries)", async () => {
    decide.mockRejectedValue(new Error("db down"));
    const r = await triggerHandoff({ conversationId: CONV, organizationId: ORG, reason: "low_sentiment", origem: "sentimento" });
    expect(r.triggered).toBe(false);
    expect(r.reason).toBe("elegibilidade_indeterminada");
    expect(warnLeadCrm).not.toHaveBeenCalled();
  });

  it("eligible conversation (allows) → follows: notifies the lead", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado", bloqueioPorAllowlist: false });
    const r = await triggerHandoff({ conversationId: CONV, organizationId: ORG, reason: "requested_human", origem: "legado_pedido" });
    expect(warnLeadCrm).toHaveBeenCalledOnce();
    expect(r.triggered).toBe(true);
  });
});
