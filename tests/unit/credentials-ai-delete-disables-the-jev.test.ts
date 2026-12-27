import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DELETE } from "@/app/api/v1/ai/credentials/[id]/route";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "33333333-3333-4333-8333-333333333333";
const ID = "22222222-2222-4222-8222-222222222222";
const ACCEPT = { em: "2026-09-01T12:00:00.000Z", por: USER };

type Row = Record<string, unknown>;

interface State {
  provider: string;
  settings: Row;

  restantes: Row[];
  tabelasLidas: string[];
  escritasEmOrg: Array<{ eq: Array<[string, unknown]>; settings: Row }>;
}

let state: State;

function fakeAdmin() {
  return {
    from(table: string) {
      state.tabelasLidas.push(table);
      let op: "select" | "update" | "delete" = "select";
      let patch: Row | null = null;
      const eq: Array<[string, unknown]> = [];
      const list = () => {
        if (table === "ai_provider_credentials" && op === "select") {


          return {
            data: state.restantes.filter((l) => eq.every(([col, v]) => l[col] === v)),
            error: null,
          };
        }
        return { data: table === "ai_agent_versions" ? [] : null, error: null };
      };
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          eq.push([column, value]);
          return chain;
        },
        update: (p: Row) => {
          op = "update";
          patch = p;
          return chain;
        },
        delete: () => {
          op = "delete";
          return chain;
        },
        maybeSingle: async () => {
          if (table === "ai_provider_credentials") {
            return {
              data: { id: ID, organization_id: ORG, provider: state.provider, label: "Jev", api_key_last4: "wxyz" },
              error: null,
            };
          }
          expect(table).toBe("organizations");
          if (op === "update" && patch) {
            state.settings = patch.settings as Row;
            state.escritasEmOrg.push({ eq, settings: state.settings });
          }
          return { data: { settings: state.settings }, error: null };
        },
        then: (ok: (r: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve(list()).then(ok, error),
      };
      return chain;
    },
  };
}

function keyJev(over: Row = {}): Row {
  return {
    organization_id: ORG,
    provider: "typesafe",
    is_active: true,
    validated_at: "2026-09-20T12:00:00.000Z",
    created_at: "2026-09-20T12:00:00.000Z",
    ...over,
  };
}

async function deleteValue() {
  const response = await DELETE(
    new NextRequest(`http://localhost/api/v1/ai/credentials/${ID}`, { method: "DELETE" }),
    { params: Promise.resolve({ id: ID }) },
  );
  return { status: response.status, corpo: await response.json() };
}

const actionsAuditadas = () => vi.mocked(audit).mock.calls.map(([a]) => a.action);

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    provider: "typesafe",
    settings: {
      branding: { app_name: "Store" },
      jev: { ligado: true, modo: "decide", aceite: ACCEPT },
    },
    restantes: [],
    tabelasLidas: [],
    escritasEmOrg: [],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "admin", name: "Org" },
    user: { id: USER, idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue(
    fakeAdmin() as unknown as ReturnType<typeof createAdminClient>,
  );
});

describe("DELETE /api/v1/ai/credentials/:id — Jev's key", () => {
  it("the last fit key shuts down Jev, in the session organization, and audits the shutdown", async () => {
    const { status, corpo: body } = await deleteValue();

    expect(status).toBe(200);
    expect(body.data).toMatchObject({ id: ID, deleted: true, jev_desligado: true });

    expect(state.escritasEmOrg).toHaveLength(1);
    expect(state.escritasEmOrg[0]?.eq).toContainEqual(["id", ORG]);
    expect(state.settings.jev).toMatchObject({ ligado: false, modo: "decide", aceite: ACCEPT });

    expect(state.settings.branding).toEqual({ app_name: "Store" });

    expect(actionsAuditadas()).toEqual(["ai.credential_deleted", "ai.jev.desligado"]);
    expect(audit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "ai.jev.desligado",
        organizationId: ORG,
        actorUserId: USER,
        metadata: expect.objectContaining({ motivo: "chave_excluida" }),
      }),
    );
  });

  it("All that's left is an UNvalidated key: it doesn't go out to the network, so Jev turns it off the same way", async () => {
    state.restantes = [keyJev({ validated_at: null })];
    const { corpo: body } = await deleteValue();
    expect(body.data.jev_desligado).toBe(true);
    expect(state.settings.jev).toMatchObject({ ligado: false });
  });

  it("there is another validated key left: Jev is still connected, without writing and without auditing him", async () => {
    state.restantes = [keyJev()];
    const { status, corpo: body } = await deleteValue();
    expect(status).toBe(200);
    expect(body.data.jev_desligado).toBe(false);
    expect(state.escritasEmOrg).toEqual([]);
    expect(actionsAuditadas()).toEqual(["ai.credential_deleted"]);
  });

  it("the validated key from ANOTHER organization does not secure Jev from this connection", async () => {


    state.restantes = [keyJev({ organization_id: "99999999-9999-4999-8999-999999999999" })];
    const { corpo: body } = await deleteValue();
    expect(body.data.jev_desligado).toBe(true);
    expect(state.settings.jev).toMatchObject({ ligado: false });
  });

  it("Jev already disconnected: nothing to disconnect", async () => {
    state.settings = { jev: { ligado: false, modo: "observacao", aceite: ACCEPT } };
    const { corpo: body } = await deleteValue();
    expect(body.data.jev_desligado).toBe(false);
    expect(state.escritasEmOrg).toEqual([]);
    expect(actionsAuditadas()).toEqual(["ai.credential_deleted"]);
  });

  it("control: key whoever talks doesn't even look at Jev's switch", async () => {
    state.provider = "anthropic";
    const { corpo: body } = await deleteValue();
    expect(body.data.jev_desligado).toBe(false);
    expect(state.tabelasLidas).not.toContain("organizations");
    expect(actionsAuditadas()).toEqual(["ai.credential_deleted"]);
  });
});

describe("DELETE — with Jev responding via OpenRouter (#2964)", () => {
  beforeEach(() => {
    state.settings = { jev: { ligado: true, modo: "decide", aceite: ACCEPT, origem: "openrouter" } };
  });

  it("deleting the old TypeSafe key does NOT turn off Jev that responds to the OpenRouter credential", async () => {
    state.provider = "typesafe";
    state.restantes = [keyJev({ provider: "openrouter" })];
    const { corpo: body } = await deleteValue();
    expect(body.data.jev_desligado).toBe(false);
    expect(state.settings.jev).toMatchObject({ ligado: true });
  });

  it("deleting the LAST OpenRouter credential shuts down the Jev that responded to it", async () => {
    state.provider = "openrouter";
    state.restantes = [];
    const { corpo: body } = await deleteValue();
    expect(body.data.jev_desligado).toBe(true);
    expect(state.settings.jev).toMatchObject({ ligado: false });
  });
});
