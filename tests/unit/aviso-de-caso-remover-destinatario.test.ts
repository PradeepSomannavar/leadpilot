import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isMfaOutstanding } from "@/lib/auth/server";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { readNoticeScreenStatus } from "@/lib/escalation/tela-do-aviso";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstanding: vi.fn(async () => false) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/escalation/tela-do-aviso", () => ({ readNoticeScreenStatus: vi.fn() }));

const { DELETE } = await import("@/app/api/v1/ai/cases/alerta/route");
const { isInternalNoticeNumber: isNumberInternalOfNotice, clearInternalNumberCache: cleanCacheOfNumberInternal } =
  await import("@/lib/escalation/numero-interno-de-aviso");

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_NEIGHBOR = "99999999-9999-4999-8999-999999999999";
const USER = "22222222-2222-4222-8222-222222222222";
const CHANNEL = "33333333-3333-4333-8333-333333333333";

const PHONE = "+5511900000000";
const JID = "5511900000000@s.whatsapp.net";
const PHONE_NEIGHBOR = "+5511900000009";
const JID_NEIGHBOR = "5511900000009@s.whatsapp.net";

const STATE_WITHOUT_CONFIG = {
  config: null,
  conexoes: [],
  avisos: [],
  pode_ligar: false,
  entregas: [],
  laco: {
    comAviso: { casos: 0, respondidos: 0, medianaMinutos: null },
    semAviso: { casos: 0, respondidos: 0, medianaMinutos: null },
    medianaAteOAvisoMinutos: null,
  },
};

interface RowOfConfig {
  organization_id: string;
  channel_session_id: string | null;
  telefone_destino: string;
  destino_jid: string | null;
  ligado: boolean;
  resposta_whatsapp_habilitada: boolean;
}

function row(patch: Partial<RowOfConfig> = {}): RowOfConfig {
  return {
    organization_id: ORG,
    channel_session_id: CHANNEL,
    telefone_destino: PHONE,
    destino_jid: JID,
    ligado: true,
    resposta_whatsapp_habilitada: false,
    ...patch,
  };
}


const operations: string[] = [];
let rows: RowOfConfig[] = [];

type Current = {
  select: () => Current;
  eq: (column: string, value: unknown) => Current;
  delete: () => Current;
  update: () => Current;
  maybeSingle: () => Promise<{ data: RowOfConfig | null; error: null }>;
  then: (resolves: (value: unknown) => unknown) => Promise<unknown>;
};


function rowsOf(table: string): RowOfConfig[] | null {
  return table === "config_aviso_de_caso" ? rows : null;
}

function databaseFalse() {
  return {
    from(table: string): Current {
      const filters: Record<string, unknown> = {};
      let removing = false;
      const current: Current = {
        select: () => current,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          operations.push(`eq:${column}=${String(value)}`);
          return current;
        },
        delete: () => {
          removing = true;
          operations.push(`delete:${table}`);
          return current;
        },
        update: () => {
          operations.push(`update:${table}`);
          return current;
        },
        maybeSingle: async () => {
          operations.push(`maybeSingle:${table}`);
          const target = rowsOf(table);
          const found = target?.find((l) => l.organization_id === filters.organization_id) ?? null;
          return { data: found, error: null };
        },
        then: (resolves: (value: unknown) => unknown) => {
          const target = rowsOf(table);
          if (!target) return Promise.resolve({ data: null, error: null }).then(resolves);
          const match = (l: RowOfConfig) =>
            Object.entries(filters).every(
              ([column, value]) => (l as unknown as Record<string, unknown>)[column] === value,
            );
          const matched = target.filter(match);
          if (removing) {

            rows = rows.filter((l) => !matched.includes(l));
            return Promise.resolve({ data: matched, error: null }).then(resolves);
          }
          return Promise.resolve({ data: matched, error: null }).then(resolves);
        },
      };
      return current;
    },
  };
}

function session(role: Role = "admin") {
  const user: AuthUser = {
    id: USER,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) => {
    if (ROLE_RANK[role] >= ROLE_RANK[min]) {
      return { ok: true, user, org: { orgId: ORG, name: "Org", role } };
    }
    return { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) };
  });
}

const order = () =>
  new NextRequest("http://localhost/api/v1/ai/cases/alerta", { method: "DELETE" });


const chatOfTeam = { kind: "phone", phone: PHONE, lid: null };


const ofNeighbor = () => rows.filter((l) => l.organization_id === ORG_NEIGHBOR);

beforeEach(() => {
  vi.clearAllMocks();


  cleanCacheOfNumberInternal();
  operations.length = 0;
  rows = [
    row(),
    row({
      organization_id: ORG_NEIGHBOR,
      telefone_destino: PHONE_NEIGHBOR,
      destino_jid: JID_NEIGHBOR,
    }),
  ];
  session();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(isMfaOutstanding).mockResolvedValue(false);
  vi.mocked(readNoticeScreenStatus).mockResolvedValue(STATE_WITHOUT_CONFIG as never);
  vi.mocked(createClient).mockResolvedValue(databaseFalse() as never);
  vi.mocked(createAdminClient).mockReturnValue(databaseFalse() as never);
});

describe("DELETE — the guards before the effect", () => {
  it("requires admin: those who don't administer it don't remove anyone's configuration", async () => {
    session("manager");
    const r = await DELETE(order());
    expect(r.status).toBe(403);
    expect(rows).toHaveLength(2);
    expect(operations.some((o) => o.startsWith("delete:"))).toBe(false);
  });

  it("support guard comes FIRST: read-only tracking does not remove", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(
      fail("support_read_only", "Somente leitura.", 403, {}),
    );
    const r = await DELETE(order());
    expect(r.status).toBe(403);
    expect(rows).toHaveLength(2);
    expect(operations.some((o) => o.startsWith("delete:"))).toBe(false);
  });

  it("charges the MFA according to the SAME rule as the RPC — and without proof there is no removal", async () => {
    vi.mocked(isMfaOutstanding).mockResolvedValue(true);
    const r = await DELETE(order());
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("mfa_required");
    expect(rows).toHaveLength(2);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("DELETE — the effect: the configuration leaves and the number returns", () => {
  it("deletes the organization's configuration, and only hers: neither phone nor ghost JID", async () => {
    const r = await DELETE(order());
    expect(r.status).toBe(200);

    expect(rows.filter((l) => l.organization_id === ORG)).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain(PHONE);
    expect(JSON.stringify(rows)).not.toContain(JID);

    expect(ofNeighbor()).toHaveLength(1);
    expect(ofNeighbor()[0]?.telefone_destino).toBe(PHONE_NEIGHBOR);
  });

  it("number remover returns to normal intake: rule stops cutting message", async () => {
    const db = databaseFalse() as never;
    expect(await isNumberInternalOfNotice(db, ORG, chatOfTeam)).toBe(true);

    expect((await DELETE(order())).status).toBe(200);

    expect(await isNumberInternalOfNotice(db, ORG, chatOfTeam)).toBe(false);

    expect(
      await isNumberInternalOfNotice(db, ORG_NEIGHBOR, {
        kind: "phone",
        phone: PHONE_NEIGHBOR,
        lid: null,
      }),
    ).toBe(true);
  });

  it("remove is NOT pause: the pause decision remains the one the user chose", async () => {

    rows = [row({ ligado: false })];
    const db = databaseFalse() as never;



    expect(await isNumberInternalOfNotice(db, ORG, chatOfTeam)).toBe(true);

    expect((await DELETE(order())).status).toBe(200);



    expect(operations.filter((o) => o.startsWith("update:"))).toEqual([]);
    expect(rows).toEqual([]);

    const entry = vi.mocked(audit).mock.calls[0]?.[0] as { metadata: Record<string, unknown> };
    expect(entry.metadata.antes_ligado).toBe(false);


    rows = [row({ ligado: false, destino_jid: null })];
    cleanCacheOfNumberInternal();
    expect(await isNumberInternalOfNotice(db, ORG, chatOfTeam)).toBe(true);
  });

  it("without configuration, removing is not mutation: the state returns, without auditing", async () => {
    rows = [];
    const r = await DELETE(order());
    expect(r.status).toBe(200);
    expect((await r.json()) as unknown).toEqual({ data: STATE_WITHOUT_CONFIG });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("DELETE — the trail and the answer", () => {
  it("the audit takes the MASKED number, never the entire phone", async () => {
    await DELETE(order());
    const entry = vi.mocked(audit).mock.calls[0]?.[0] as {
      action: string;
      organizationId: string;
      actorUserId: string;
      metadata: Record<string, unknown>;
    };
    expect(entry.action).toBe("ai.case_alert_settings_removed");
    expect(entry.organizationId).toBe(ORG);
    expect(entry.actorUserId).toBe(USER);
    expect(entry.metadata.destino_mascarado).toBe("••••0000");

    expect(JSON.stringify(entry.metadata)).not.toContain("11900000000");
  });

  it("returns the recalculated state — the screen doesn't need to guess or requery", async () => {
    const r = await DELETE(order());
    expect((await r.json()) as unknown).toEqual({ data: STATE_WITHOUT_CONFIG });
    expect(readNoticeScreenStatus).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG }),
    );
  });
});
