import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { PATCH } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

interface Item {
  id: string;
  organization_id: string;
  kind: string;
  status: string;
  severity?: string;
  title?: string;
  body: string | null;
  ref_kind?: string;
  ref_id?: string | null;
}

interface State {
  metadata: Record<string, unknown>;
  itens: Item[];
  rpc: ReturnType<typeof vi.fn>;
  insercoes: number;
}

let state: State;

/** The fake client: same contract as Supabase (PromiseLike builder). */
function fakeClient() {
  let next = 1;

  const ofItems = () => {
    let action: "select" | "insert" | "update" = "select";
    let payload: Record<string, unknown> = {};
    const filters: Array<[string, unknown]> = [];
    const casando = () =>
      state.itens.filter((row) =>
        filters.every(([c, v]) => (row as unknown as Record<string, unknown>)[c] === v),
      );
    const executar = async () => {
      if (action === "select") return { data: casando()[0] ?? null, error: null };
      if (action === "insert") {
        state.insercoes += 1;
        state.itens.push({ id: `aviso-${next++}`, status: "open", body: null, ...payload } as Item);
        return { data: null, error: null };
      }
      const alvos = casando();
      for (const row of alvos) Object.assign(row, payload);
      return { data: alvos[0] ? { id: alvos[0].id } : null, error: null };
    };
    const c: Record<string, unknown> = {
      select: () => c,
      insert: (p: Record<string, unknown>) => {
        action = "insert";
        payload = p;
        return c;
      },
      update: (p: Record<string, unknown>) => {
        action = "update";
        payload = p;
        return c;
      },
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        return c;
      },
      limit: () => c,
      maybeSingle: () => executar(),
      then: (ok?: unknown, falhou?: unknown) => executar().then(ok as never, falhou as never),
    };
    return c;
  };

  return {
    rpc: state.rpc,
    from(table: string) {
      if (table === "agent_inbox_items") return ofItems();
      const c: Record<string, unknown> = {
        select: () => c,
        eq: () => c,
        maybeSingle: async () => ({
          data: {
            id: CHANNEL,
            organization_id: ORG,
            display_name: "Loja Centro",
            phone_number: "+5511999990000",
            archived_at: null,
            metadata: state.metadata,
          },
          error: null,
        }),
      };
      return c;
    },
  };
}

const req = (disabled: boolean) =>
  new NextRequest("http://localhost/api/v1/channel-sessions/" + CHANNEL + "/disabled", {
    method: "PATCH",
    body: JSON.stringify({ disabled }),
  });

const body = () => (state.itens[0]?.body ?? "").trim();

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    metadata: { disabled: false },
    itens: [],
    insercoes: 0,
    rpc: vi.fn(async (_name: string, args: { p_desativado: boolean }) => {
      state.metadata = { ...state.metadata, disabled: args.p_desativado };
      return { data: 1, error: null };
    }),
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: "99999999-9999-4999-8999-999999999999",
      full_name: "Ana Silva",
      email: "ana@exemplo.com",
      idioma: "en",
    },
    org: { orgId: ORG, role: "admin" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockImplementation(() => fakeClient() as never);
});

describe("PATCH …/channel-sessions/[id]/disabled and the inbox", () => {
  it("pausing OPENS the item with the channel, author, and timestamp", async () => {
    state.metadata = { disabled: false };
    const r = await PATCH(req(true), { params: Promise.resolve({ id: CHANNEL }) });

    expect(r.status).toBe(200);
    expect(state.itens).toHaveLength(1);
    expect(state.itens[0]).toMatchObject({
      organization_id: ORG,
      kind: "canal_pausado",
      severity: "warn",
      status: "open",
      ref_kind: "channel_session",
      ref_id: CHANNEL,
    });
    expect(body()).toContain("Loja Centro");
    expect(body()).toContain("Ana Silva");
    // The timestamp comes from the request clock; the format matches the interface.
    expect(body()).toMatch(/\d{2}\/\d{2}\/\d{2}/);
  });

  it("pausing again (item already open) does NOT open a second item", async () => {
    state.metadata = { disabled: false };
    await PATCH(req(true), { params: Promise.resolve({ id: CHANNEL }) });
    expect(state.itens).toHaveLength(1);
    // The RPC is idempotent, but the loop must still hold:
    // the item remains open and the second pass UPDATES it.
    state.metadata = { disabled: true };
    await PATCH(req(true), { params: Promise.resolve({ id: CHANNEL }) });

    expect(state.insercoes).toBe(1);
    expect(state.itens).toHaveLength(1);
    expect(state.itens[0]!.status).toBe("open");
  });

  it("resuming RESOLVES the item without a click, with reason `reactivated` in the body", async () => {
    state.metadata = { disabled: false };
    await PATCH(req(true), { params: Promise.resolve({ id: CHANNEL }) });
    expect(state.itens[0]!.status).toBe("open");

    state.metadata = { disabled: true };
    const r = await PATCH(req(false), { params: Promise.resolve({ id: CHANNEL }) });

    expect(r.status).toBe(200);
    expect(state.itens).toHaveLength(1);
    expect(state.itens[0]!.status).toBe("resolved");
    expect(body()).toContain("Resolved by the system: the channel was reactivated.");
    expect(body()).toContain("Ana Silva");
  });

  it("resuming with no open item neither opens nor closes anything", async () => {
    state.metadata = { disabled: true };
    const r = await PATCH(req(false), { params: Promise.resolve({ id: CHANNEL }) });

    expect(r.status).toBe(200);
    expect(state.itens).toHaveLength(0);
  });
});
