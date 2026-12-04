import { beforeEach, describe, expect, it, vi } from "vitest";

const CONV = "44444444-4444-4444-8444-444444444444";
const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const OWNER = "33333333-3333-4333-8333-333333333333";

const updates: Array<Record<string, unknown>> = [];
let row: Record<string, unknown> = {};

vi.mock("@/lib/ai/handoff/aviso-ao-lead", () => ({ avisarLeadDoCrm: vi.fn(async () => ({ avisado: true })) }));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decidirElegibilidadeDaConversaViaSupabase: vi.fn(async () => ({
    permite: true,
    motivo: "gate_aberto",
    bloqueioPorAllowlist: false,
  })),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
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
      maybeSingle: () => Promise.resolve({ data: row, error: null }),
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
  row = {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    last_handoff_at: null,
    last_handoff_reason: null,
    last_outbound_at: null,
    assigned_to_user_id: null,
    metadata: {},
  };
});

const trigger = () =>
  triggerHandoff({ conversationId: CONV, organizationId: ORG, reason: "requested_human", origem: "legado_pedido" });


const updateOfConversation = () => {
  const u = updates[0];
  if (!u) throw new Error("o handoff não escreveu na conversa");
  return u;
};

describe("triggerHandoff · 'AI with owner' mode", () => {
  it("mode on + owner: the conversation does NOT go to `pending` and the owner is not written", async () => {
    row.assigned_to_user_id = OWNER;
    row.metadata = { ai_com_dono: true };

    const r = await trigger();

    expect(r.triggered).toBe(true);
    const upd = updateOfConversation();
    expect(upd).toBeDefined();
    expect(upd).not.toHaveProperty("status");
    expect(upd).not.toHaveProperty("status_changed_at");
    expect(upd).not.toHaveProperty("assigned_to_user_id");
    expect(upd).not.toHaveProperty("assignee_kind");

    expect(upd.bot_silenced_until).toBe("infinity");
    expect(upd.last_handoff_reason).toBe("requested_human");
  });

  it("OPPOSITE SIDE: without the mode, the same conversation with the owner goes to `pending` (today)", async () => {
    row.assigned_to_user_id = OWNER;
    row.metadata = { handoff_tecnico: { chamado: "T-1" } };

    await trigger();

    const upd = updateOfConversation();
    expect(upd.status).toBe("pending");
    expect(upd.status_changed_at).toBeTruthy();
    expect(upd.assigned_to_user_id).toBeUndefined();
  });

  it("OPPOSITE SIDE: mode on WITHOUT owner does not hold the conversation (there is no owner to preserve)", async () => {
    row.assigned_to_user_id = null;
    row.metadata = { ai_com_dono: true };

    await trigger();

    expect(updateOfConversation().status).toBe("pending");
  });

  it("OPPOSITE SIDE: `ai_com_dono` with garbage in jsonb does not count as connected", async () => {
    row.assigned_to_user_id = OWNER;
    row.metadata = { ai_com_dono: "true" };

    await trigger();

    expect(updateOfConversation().status).toBe("pending");
  });
});
