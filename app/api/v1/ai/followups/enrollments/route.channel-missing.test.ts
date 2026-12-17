const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.auth }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { flowGraphSchema } from "@/lib/followup/graph-schema";

import { POST } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const CONVERSATION = "c0000000-0000-4000-8000-0000000000c1";
const FLOW = "f0000000-0000-4000-8000-0000000000aa";
const VERSION = "f0000000-0000-4000-8000-0000000000vv";
const ATTENDANT = "33333333-3333-4333-8333-333333333333";

const GRAPH = flowGraphSchema.parse({
  nodes: [
    { id: "t1", type: "trigger", label: "t1", position: { x: 0, y: 0 }, config: {} },
    { id: "e1", type: "end", label: "e1", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
  ],
  edges: [{ id: "edge1", source: "t1", target: "e1", priority: 0, condition: { type: "always" } }],
});

type Row = Record<string, unknown>;
type ApiResponse = { data: unknown; error: unknown };

function database(rpcError: { code: string; message: string } | null) {
  const tables: Record<string, Row[]> = {
    contacts: [{ id: CONTACT, organization_id: ORG, carteira_user_id: null }],
    conversations: [{ id: CONVERSATION, organization_id: ORG, contact_id: CONTACT, assigned_to_user_id: ATTENDANT }],
    followup_flow_pointers: [
      {
        id: FLOW,
        organization_id: ORG,
        status: "active",
        active_version_id: VERSION,
        surface: "relogio",
      },
    ],
    followup_flow_versions: [{ id: VERSION, organization_id: ORG, graph: GRAPH }],
    ai_agent_versions: [],
    followup_enrollments: [],
  };

  return {
    rpc: async () =>
      rpcError
        ? { data: null, error: rpcError }
        : {
            data: {
              organization_id: ORG,
              contact_id: CONTACT,
              conversation_id: CONVERSATION,
              service_revision: 1,
              demanda_id: null,
              demanda_revision: null,
              status: "open",
              demanda_fechada_em: null,
            },
            error: null,
          },
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let mode: "select" | "insert" = "select";
      let payload: Row | undefined;
      const rows = () => (tables[table] ?? []).filter((l) => filters.every(([k, v]) => l[k] === v));

      const chain = {
        select: () => chain,
        insert: (obj: Row) => {
          mode = "insert";
          payload = obj;
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        maybeSingle: async (): Promise<ApiResponse> => ({ data: rows()[0] ?? null, error: null }),
        single: async (): Promise<ApiResponse> => {
          if (mode === "insert") {
            const created = { id: "e-1", ...payload };
            (tables[table] ??= []).push(created);
            return { data: created, error: null };
          }
          return { data: rows()[0] ?? null, error: null };
        },
        // `ai_agent_versions` is read as a LIST (the follow-up gate aggregates
        // published agents), so the chain must be `await`-able.
        then: (ok: (v: ApiResponse) => unknown, failure: (e: unknown) => unknown) =>
          Promise.resolve({ data: rows(), error: null }).then(ok, failure),
      };
      return chain;
    },
  };
}

let rpcError: { code: string; message: string } | null = null;

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => database(rpcError) }));

function enrollment() {
  return new NextRequest("http://localhost/api/v1/ai/followups/enrollments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pointer_id: FLOW, contact_id: CONTACT, conversation_id: CONVERSATION }),
  });
}

beforeEach(() => {
  rpcError = null;
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: ATTENDANT, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "manager" },
  });
});

describe("#3923 — installation without a connected number", () => {
  it("⭐ the RPC refuses for lack of a channel: the response is 4xx with the envelope, never an empty 500", async () => {
    rpcError = { code: "P0002", message: "service_channel_not_found" };

    const response = await POST(enrollment());
    const body = await response.text();

    // The body is what the issue measured: a Next 500 without a handler comes out EMPTY.
    expect(body).not.toBe("");
    expect(response.status).toBe(409);

    const { error } = JSON.parse(body) as { error: { code: string; message: string } };
    expect(error.code).toBe("service_channel_not_found");
    expect(error.message).toMatch(/Connect a WhatsApp number before starting the follow-up\./i);
  });

  it("POSITIVE CONTROL: with a connected channel the enrollment is still born (201)", async () => {
    // `rpcError` null = the RPC returned the boundary, as in an installation with
    // a paired number. The fix can't touch this path.
    const response = await POST(enrollment());

    expect(response.status).toBe(201);
    const { data } = (await response.json()) as { data: { id: string } };
    expect(data.id).toBe("e-1");
  });
});
