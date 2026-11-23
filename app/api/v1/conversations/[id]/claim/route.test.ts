import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";
const CONV_A = "aaaaaaaa-1111-4000-8000-000000000001";
const CONTACT_A = "aaaaaaaa-5555-4000-8000-000000000009";
const OPEN_LEAD = "aaaaaaaa-7777-4000-8000-000000000001";
/** The ALREADY closed deal in the control case must not be changed or assigned. */
const LOST_LEAD = "aaaaaaaa-7777-4000-8000-000000000002";
/** The colleague who owns the card in the claim control case (decision B of #3216). */
const COLLEAGUE = "aaaaaaaa-3333-4000-8000-000000000004";

type Row = Record<string, unknown>;

function findRow(rows: Row[], id: string): Row {
  const found = rows.find((l) => l.id === id);
  if (!found) throw new Error(`dublê sem a linha ${id}`);
  return found;
}


interface State {
  leads: Row[];
  rpcs: Array<{ nome: string; params: Row }>;
  escritasDeLead: Row[];
  /** Tables accessed by the SESSION client. */
  tabelasDaSessao: string[];
  /** The lead UPDATE returns 42501 from WITH CHECK, how RLS rejects it. */
  rlsRecusa: boolean;
}

function lead(id: string, status: string, owner: string | null): Row {
  return {
    id,
    organization_id: ORG_A,
    contact_id: CONTACT_A,
    status,
    owner_user_id: owner,
    owner_agent_id: null,
    owner_kind: owner ? "user" : null,
    assigned_at: "2026-01-01T00:00:00.000Z",
  };
}

function fakeClient(state: State) {
  function builder(table: string) {
    state.tabelasDaSessao.push(table);
    const filters: Array<[string, unknown]> = [];
    let patch: Row | null = null;
    const rows = () => (table === "crm_leads" ? state.leads : []);
    const matches = (l: Row) => filters.every(([c, v]) => l[c] === v);
    const q = {
      select: () => q,
      update: (v: Row) => {
        patch = v;
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      is: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      limit: () => q,
      maybeSingle: async () => {
        if (patch) {
          if (table === "crm_leads" && state.rlsRecusa) {
            return {
              data: null,
              error: {
                code: "42501",
                message: 'new row violates row-level security policy for table "crm_leads"',
              },
            };
          }
          const targets = rows().filter(matches);
          if (targets.length > 0) state.escritasDeLead.push({ ...patch });
          for (const l of targets) Object.assign(l, patch);
          patch = null;
          return { data: targets[0] ?? null, error: null };
        }
        return { data: rows().find(matches) ?? null, error: null };
      },
      then: (onSuccess: (v: unknown) => unknown, onError: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows().filter(matches), error: null }).then(onSuccess, onError),
    };
    return q;
  }
  return {
    from: builder,
    rpc: async (name: string, params: Row) => {
      state.rpcs.push({ nome: name, params });
      if (name === "fn_conversation_assign") {
        return {
          data: [
            {
              id: CONV_A,
              organization_id: ORG_A,
              contact_id: CONTACT_A,
              status: "open",
              assigned_to_user_id: params.p_to_user_id,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };
}

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(() => ({
    ok: true,
    user: { id: "aaaaaaaa-3333-4000-8000-000000000003", idioma: "pt-BR" },
    org: { orgId: "aaaaaaaa-0000-4000-8000-000000000001", role: "agent" },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: vi.fn(async () => {}),
}));

let state: State;

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    leads: [lead(OPEN_LEAD, "open", null)],
    rpcs: [],
    escritasDeLead: [],
    tabelasDaSessao: [],
    rlsRecusa: false,
  };
  vi.mocked(createClient).mockResolvedValue(fakeClient(state) as unknown as SupabaseClient);
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
});

function req(): NextRequest {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONV_A}/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
}

const params = { params: Promise.resolve({ id: CONV_A }) };

describe("POST /api/v1/conversations/[id]/claim — the database handles the open deal (#4019)", () => {
  it("requests the usual claim without touching the pipeline", async () => {
    // A colleague's card is in the pipeline; the route would read it if it still synced.
    state.leads = [lead(OPEN_LEAD, "open", COLLEAGUE), lead(LOST_LEAD, "lost", null)];

    const res = await POST(req(), params);

    expect(res.status).toBe(200);
    expect(state.rpcs.find((r) => r.nome === "fn_conversation_assign")?.params).toMatchObject({
      p_organization_id: ORG_A,
      p_conversation_id: CONV_A,
      p_to_user_id: USER,
      p_reason: "claim",
      p_enforce_expected: true,
    });
    // Omit the 8th argument: for `claim`, the database already fills only unowned cards.
    expect(state.rpcs.find((r) => r.nome === "fn_conversation_assign")?.params).not.toHaveProperty(
      "p_negocio_so_sem_dono",
    );
    expect(state.tabelasDaSessao).not.toContain("crm_leads");
    expect(state.escritasDeLead).toHaveLength(0);
    expect(findRow(state.leads, OPEN_LEAD).owner_user_id).toBe(COLLEAGUE);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "conversation.claimed" }));
    expect(vi.mocked(audit).mock.calls[0]?.[0].metadata ?? {}).not.toHaveProperty("negocio_aberto");
  });

  it("does not create a new automation event", async () => {
    await POST(req(), params);

    const events = state.rpcs
      .filter((r) => r.nome === "emit_event")
      .map((r) => r.params.p_event_type);
    expect(events).toEqual(["conversation.claimed"]);
    expect(events).not.toContain("conversation.assigned");
    expect(registrarTrocaDeComando).toHaveBeenCalledTimes(1);
  });
});
