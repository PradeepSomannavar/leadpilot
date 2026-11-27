import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { devolverAtendimentoAoAgente } from "@/lib/escalacao/retomada";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { createClient } from "@/lib/supabase/server";

import { POST, TETO_DO_LOTE } from "./route";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";
const RECIPIENT = "aaaaaaaa-4444-4000-8000-000000000004";
const CONV_A = "aaaaaaaa-1111-4000-8000-000000000001";
const CONV_A2 = "aaaaaaaa-1111-4000-8000-000000000005";
const CONV_B = "bbbbbbbb-1111-4000-8000-000000000002";
const GHOST_CONV = "cccccccc-1111-4000-8000-000000000003";
const OTHER_CONTACT = "aaaaaaaa-5555-4000-8000-000000000010";
const LEAD_OF_CONV_A = "aaaaaaaa-7777-4000-8000-000000000001";
const LEAD_OF_CONV_A2 = "aaaaaaaa-7777-4000-8000-000000000002";
const THIRD_PARTY_LEAD = "aaaaaaaa-7777-4000-8000-000000000003";

type Row = Record<string, unknown>;

/** Mutable state of the double, recreated for every test. */
interface State {
  conversations: Row[];
  members: Row[];
  leads: Row[];
  /** The patches that reached `crm_leads` — the exact count from #3177. */
  leadWrites: Row[];
  rpcs: Array<{ nome: string; params: Row }>;
  /** Id whose write to the database BLOWS UP — simulates the handler that dies without responding. */
  explodeOn: string | null;
}

function conversation(id: string, organizationId: string, extra: Row = {}): Row {
  return {
    id,
    organization_id: organizationId,
    contact_id: "aaaaaaaa-5555-4000-8000-000000000009",
    status: "open",
    service_revision: 3,
    assigned_to_user_id: USER,
    assigned_to_user_name: "Ana",
    assignee_kind: "user",
    bot_silenced_until: null,
    unread_count_for_assignee: 2,
    tags: [],
    ...extra,
  };
}

function pipelineDeal(id: string, contactId: string, owner: string | null): Row {
  return {
    id,
    organization_id: ORG_A,
    contact_id: contactId,
    status: "open",
    owner_user_id: owner,
    owner_agent_id: null,
    owner_kind: owner ? "user" : null,
    assigned_at: null,
  };
}

function fakeClient(state: State) {
  function builder(table: string) {
    const filters: Array<[string, unknown]> = [];
    let patch: Row | null = null;
    const rows = () =>
      table === "conversations"
        ? state.conversations
        : table === "user_organizations"
          ? state.members
          : table === "crm_leads"
            ? state.leads
            : [];
    const matches = (l: Row) => filters.every(([c, v]) => l[c] === v);
    const q = {
      select: () => q,
      update: (v: Row) => {
        patch = v;
        return q;
      },
      insert: (v: Row) => {
        rows().push(v);
        return q;
      },
      eq: (c: string, v: unknown) => {
        filters.push([c, v]);
        return q;
      },
      is: () => q,
      in: () => q,
      limit: () => q,
      maybeSingle: async () => {
        if (patch) {
          const targets = rows().filter(matches);
          if (targets.length > 0) state.leadWrites.push({ ...patch });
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
      const conversationId = (params.p_conversation ?? params.p_conversation_id) as
        | string
        | undefined;
      if (state.explodeOn !== null && conversationId === state.explodeOn) {
        throw new Error("banco caiu no meio da escrita");
      }
      if (name === "fn_service_status") {
        const conversation = state.conversations.find((c) => c.id === conversationId);
        if (!conversation) return { data: null, error: { code: "P0002", message: "not found" } };
        conversation.status = params.p_status as string;
        conversation.service_revision = (conversation.service_revision as number) + 1;
        return { data: conversation, error: null };
      }
      if (name === "fn_conversation_assign") {
        const conv = state.conversations.find((c) => c.id === conversationId);
        if (!conv) return { data: [], error: null };
        conv.assigned_to_user_id = params.p_to_user_id as string;
        conv.assignee_kind = "user";
        return { data: [conv], error: null };
      }
      return { data: null, error: null };
    },
  };
}

/** Mutable per test, read from inside the mock (hoisted: created before the imports). */
const auth = vi.hoisted(() => ({ deny: false }));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(() =>
    auth.negar
      ? {
          ok: false,
          response: NextResponse.json(
            { error: { code: "forbidden_role", message: "Sem permissão." } },
            { status: 403 },
          ),
        }
      : {
          ok: true,
          user: { id: "aaaaaaaa-3333-4000-8000-000000000003", idioma: "pt-BR" },
          org: { orgId: "aaaaaaaa-0000-4000-8000-000000000001", role: "agent" },
        },
  ),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => {}),
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: vi.fn(async () => {}),
}));
vi.mock("@/lib/escalacao/retomada", () => ({ devolverAtendimentoAoAgente: vi.fn() }));

let state: State;

beforeEach(() => {
  vi.clearAllMocks();
  auth.negar = false;
  state = {
    conversations: [
      conversation(CONV_A, ORG_A),
      conversation(CONV_A2, ORG_A),
      conversation(CONV_B, ORG_B),
    ],
    members: [
      {
        organization_id: ORG_A,
        user_id: RECIPIENT,
        role: "agent",
        revoked_at: null,
      },
    ],
    leads: [],
    leadWrites: [],
    rpcs: [],
    explodeOn: null,
  };
  vi.mocked(createClient).mockResolvedValue(
    fakeClient(state) as unknown as SupabaseClient,
  );
  vi.mocked(createAdminClient).mockReturnValue(
    fakeClient(state) as unknown as SupabaseClient,
  );
  vi.mocked(requireSupportWrite).mockResolvedValue(
    null as unknown as Awaited<ReturnType<typeof requireSupportWrite>>,
  );
  vi.mocked(devolverAtendimentoAoAgente).mockResolvedValue({
    ok: true,
    continuidade: {
      houveAtendimentoHumano: false,
      resumo: "",
      decisoes: [],
      notas: [],
    },
  } as unknown as Awaited<ReturnType<typeof devolverAtendimentoAoAgente>>);
});

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/conversations/bulk", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function bodyOf(res: Response): Promise<{
  status: number;
  data: {
    acao?: string;
    teto?: number;
    total?: number;
    feitos?: number;
    recusados?: number;
    resultados?: Array<{
      id: string;
      feito: boolean;
      codigo?: string;
      motivo?: string;
      request_id?: string;
    }>;
  };
  error?: { code: string; message: string };
}> {
  const parsed = (await res.json()) as {
    data?: {
      acao?: string;
      teto?: number;
      total?: number;
      feitos?: number;
      recusados?: number;
      resultados?: Array<{
        id: string;
        feito: boolean;
        codigo?: string;
        motivo?: string;
        request_id?: string;
      }>;
    };
    error?: { code: string; message: string };
  };
  return { status: res.status, data: parsed.data ?? {}, error: parsed.error };
}

describe("POST /api/v1/conversations/bulk", () => {
  it("MIXED ids: the one from another organization is refused AT THE ITEM and does not take the others down", async () => {
    const res = await POST(
      request({ action: "close", ids: [CONV_A, CONV_B, GHOST_CONV] }),
    );

    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(1);
    expect(body.data.recusados).toBe(2);
    expect(body.data.resultados).toEqual([
      { id: CONV_A, feito: true, request_id: expect.any(String) },
      {
        id: CONV_B,
        feito: false,
        codigo: "not_found",
        motivo: "Conversation not found.",
        request_id: expect.any(String),
      },
      {
        id: GHOST_CONV,
        feito: false,
        codigo: "not_found",
        motivo: "Conversation not found.",
        request_id: expect.any(String),
      },
    ]);
    // The good item was really closed; the one from the other organization stays intact.
    expect(state.conversations.find((c) => c.id === CONV_A)?.status).toBe("closed");
    expect(state.conversations.find((c) => c.id === CONV_B)?.status).toBe("open");
    // One audit entry only — the one for the conversation that existed for this session.
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.closed",
        resourceId: CONV_A,
        organizationId: ORG_A,
        actorUserId: USER,
      }),
    );
  });

  it("the organization in the BODY is ignored: the conversation from the other org stays refused", async () => {
    const res = await POST(
      request({
        action: "close",
        ids: [CONV_B],
        organization_id: ORG_B,
      }),
    );

    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(0);
    expect(body.data.resultados?.[0]).toMatchObject({
      id: CONV_B,
      feito: false,
      codigo: "not_found",
    });
    expect(state.conversations.find((c) => c.id === CONV_B)?.status).toBe("open");
    expect(audit).not.toHaveBeenCalled();
  });

  it("audit PER ITEM: one entry per conversation, never one for the batch", async () => {
    const res = await POST(request({ action: "close", ids: [CONV_A, CONV_A2] }));

    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(2);
    // Two entries, each with its own conversation's resourceId.
    expect(audit).toHaveBeenCalledTimes(2);
    const resources = vi
      .mocked(audit)
      .mock.calls.map((c) => (c[0] as { resourceId: string }).resourceId);
    expect(resources).toEqual([CONV_A, CONV_A2]);
    // No aggregated entry (resourceId null) comes through here.
    expect(resources).not.toContain(null);
    // Every item carries its own sub-call's request_id, for correlation.
    expect(body.data.resultados?.[0]?.request_id).toBeTruthy();
    expect(body.data.resultados?.[1]?.request_id).toBeTruthy();
  });

  it("above the ceiling: 422 bulk_too_large, and no sub-call is made", async () => {
    const ids = Array.from(
      { length: TETO_DO_LOTE + 1 },
      (_, i) => `aaaaaaaa-1111-4000-8000-${String(i).padStart(12, "0")}`,
    );

    const res = await POST(request({ action: "close", ids }));

    expect(res.status).toBe(422);
    const body = await bodyOf(res);
    expect(body.error?.code).toBe("bulk_too_large");
    expect(body.error?.message).toContain(String(TETO_DO_LOTE));
    expect(createClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("the report returns the ceiling, the totals and the action", async () => {
    const res = await POST(request({ action: "mark-read", ids: [CONV_A, CONV_B] }));
    const body = await bodyOf(res);
    expect(body.data).toMatchObject({
      acao: "mark-read",
      teto: TETO_DO_LOTE,
      total: 2,
      feitos: 1,
      recusados: 1,
    });
  });

  it("viewer: 403 on the CALL, with zero sub-calls", async () => {
    auth.negar = true;

    const res = await POST(request({ action: "close", ids: [CONV_A] }));

    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("transfer carries to_user_id and reason to the conversation handler, per item", async () => {
    const res = await POST(
      request({
        action: "transfer",
        ids: [CONV_A, CONV_A2],
        to_user_id: RECIPIENT,
        reason: "plantão da noite",
      }),
    );

    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(2);
    const assigns = state.rpcs.filter((r) => r.nome === "fn_conversation_assign");
    expect(assigns).toHaveLength(2);
    expect(
      assigns.map((r) => r.params.p_conversation_id ?? r.params.p_conversation),
    ).toEqual([CONV_A, CONV_A2]);
    expect(assigns.every((r) => r.params.p_to_user_id === RECIPIENT)).toBe(true);
    // Audit per item, with the destination in the metadata.
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "conversation.transferred",
        resourceId: CONV_A,
        metadata: expect.objectContaining({ to_user_id: RECIPIENT, note: "plantão da noite" }),
      }),
    );
  });

  it("batch transfer: the open deal belongs to the database — the batch does not write to the pipeline (#4019)", async () => {
    state.conversations = [conversation(CONV_A, ORG_A), conversation(CONV_A2, ORG_A, { contact_id: OTHER_CONTACT })];
    state.leads = [
      pipelineDeal(LEAD_OF_CONV_A, "aaaaaaaa-5555-4000-8000-000000000009", USER),
      pipelineDeal(LEAD_OF_CONV_A2, OTHER_CONTACT, USER),
      pipelineDeal(THIRD_PARTY_LEAD, "aaaaaaaa-5555-4000-8000-000000000011", null),
    ];

    const res = await POST(
      request({ action: "transfer", ids: [CONV_A, CONV_A2], to_user_id: RECIPIENT }),
    );

    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(2);
    const assigns = state.rpcs.filter((r) => r.nome === "fn_conversation_assign");
    expect(assigns).toHaveLength(2);
    expect(assigns.every((r) => r.params.p_reason === "transfer")).toBe(true);
    expect(state.leadWrites).toHaveLength(0);
    expect(state.leads.map((l) => l.owner_user_id)).toEqual([USER, USER, null]);
  });

  it("archive goes through the status PATCH (#923) and audits conversation.archived", async () => {
    const res = await POST(request({ action: "archive", ids: [CONV_A, GHOST_CONV] }));

    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(1);
    expect(body.data.resultados?.[0]?.feito).toBe(true);
    expect(body.data.resultados?.[1]).toMatchObject({ feito: false, codigo: "not_found" });
    expect(state.conversations.find((c) => c.id === CONV_A)?.status).toBe("archived");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.archived", resourceId: CONV_A }),
    );
  });

  it("mark-read clears the unread count only for the session's own", async () => {
    const res = await POST(request({ action: "mark-read", ids: [CONV_A, CONV_B] }));

    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(1);
    expect(state.conversations.find((c) => c.id === CONV_A)?.unread_count_for_assignee).toBe(0);
    expect(state.conversations.find((c) => c.id === CONV_B)?.unread_count_for_assignee).toBe(2);
  });

  it("pause-ai audits conversation.ai_paused per conversation", async () => {
    const res = await POST(request({ action: "pause-ai", ids: [CONV_A] }));

    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(1);
    expect(state.conversations.find((c) => c.id === CONV_A)?.bot_silenced_until).toBe("infinity");
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "conversation.ai_paused", resourceId: CONV_A }),
    );
  });

  it("reactivate-bot calls the hand-back rule by id", async () => {
    const res = await POST(request({ action: "reactivate-bot", ids: [CONV_A, CONV_A2] }));

    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(2);
    expect(devolverAtendimentoAoAgente).toHaveBeenCalledTimes(2);
    expect(devolverAtendimentoAoAgente).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG_A }),
      { conversationId: CONV_A, expectedAssignee: USER },
    );
    expect(devolverAtendimentoAoAgente).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG_A }),
      { conversationId: CONV_A2, expectedAssignee: USER },
    );
  });

  it("reactivate-bot: a missing conversation is refused at the item by the handler itself", async () => {
    vi.mocked(devolverAtendimentoAoAgente).mockResolvedValue({
      ok: false,
      erro: "conversation_not_found",
    } as unknown as Awaited<ReturnType<typeof devolverAtendimentoAoAgente>>);

    const res = await POST(request({ action: "reactivate-bot", ids: [GHOST_CONV] }));

    const body = await bodyOf(res);
    expect(body.data.feitos).toBe(0);
    expect(body.data.resultados?.[0]).toMatchObject({
      feito: false,
      codigo: "not_found",
      motivo: "Conversation not found.",
    });
  });

  it("an item whose handler BLOWS UP refuses only that item — the batch goes on", async () => {
    state.explodeOn = CONV_A2;

    const res = await POST(request({ action: "close", ids: [CONV_A, CONV_A2, CONV_B] }));

    expect(res.status).toBe(200);
    const body = await bodyOf(res);
    expect(body.data.resultados?.[0]).toMatchObject({ id: CONV_A, feito: true });
    expect(body.data.resultados?.[1]).toMatchObject({
      id: CONV_A2,
      feito: false,
      codigo: "internal_error",
      motivo: "banco caiu no meio da escrita",
    });
    expect(body.data.resultados?.[2]).toMatchObject({ id: CONV_B, feito: false });
    expect(body.data.feitos).toBe(1);
  });

  it("unknown action and empty ids: 422 before any sub-call", async () => {
    const res = await POST(request({ action: "destruir-tudo", ids: [CONV_A] }));
    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();

    const emptyResponse = await POST(request({ action: "close", ids: [] }));
    expect(emptyResponse.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("requireRole is called with agent and resource conversations — the usual permission", async () => {
    await POST(request({ action: "close", ids: [CONV_A] }));
    expect(requireRole).toHaveBeenCalledWith(
      "agent",
      expect.objectContaining({ resource: "conversations" }),
    );
  });
});
