import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    idioma: "pt-BR",
  })),
}));

interface Member {
  org: string;
  user_id: string;
  full_name: string | null;
  revoked_at: string | null;
}

const admin = vi.hoisted(() => ({
  memberFixtures: [] as Member[],
  chamadas: [] as string[],
  falhar: false,
  comChave: true,
}));

vi.mock("@/lib/audit", async (original) => ({
  ...((await original()) as object),
  isServiceRoleConfigured: () => admin.comChave,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    rpc: async (fn: string, args: { p_org: string; p_ids: string[] }) => {
      admin.chamadas.push(`rpc:${fn}:${args.p_org}`);
      if (admin.falhar) return { data: null, error: { message: "boom" } };
      const rows = admin.memberFixtures
        .filter((m) => m.org === args.p_org && args.p_ids.includes(m.user_id))
        .map((m) => ({ user_id: m.user_id, full_name: m.full_name, email: `${m.user_id}@exemplo.com` }));
      return { data: rows, error: null };
    },
    from: (table: string) => {
      let org = "";
      const q = {
        select: () => q,
        eq: (col: string, value: string) => {
          if (col === "organization_id") org = value;
          return q;
        },
        in: async (_col: string, ids: string[]) => {
          admin.chamadas.push(`from:${table}:${org}`);
          if (admin.falhar) return { data: null, error: { message: "boom" } };
          return {
            data: admin.memberFixtures
              .filter((m) => m.org === org && ids.includes(m.user_id))
              .map((m) => ({ user_id: m.user_id, revoked_at: m.revoked_at })),
            error: null,
          };
        },
      };
      return q;
    },
  })),
}));

import { resolveLeadOwner } from "@/lib/kanban/owner";
import type { Lead } from "@/lib/types/leads";
import {
  ORG_ID,
  OUTRA_ORG,
  PIPE,
  etapa,
  funilRow,
  makeDb,
  negocio,
  type LeadRow,
  type Registro,
} from "@/tests/helpers/stages-db-double";

const STAGE = "e1";

/** An OPEN deal with a human owner (the board reads it with `.neq("status", "archived")`). */
function ownedDeal(id: string, userId: string, position: number): LeadRow {
  return negocio(id, STAGE, {
    status: "open",
    owner_kind: "user",
    owner_user_id: userId,
    position_in_stage: position,
  });
}

const memberFixture = (user_id: string, full_name: string | null, over: Partial<Member> = {}): Member => ({
  org: ORG_ID,
  user_id,
  full_name,
  revoked_at: null,
  ...over,
});

function boardDb(leads: LeadRow[]): Registro {
  return makeDb({
    pipelines: [funilRow({ id: PIPE, name: "Orders", settings: { fields: [], lost_reasons: [] } })],
    stages: [etapa({ id: STAGE, name: "New" })],
    leads,
  });
}

type LeadPayload = { id: string; owner_user_name?: string | null; owner_user_removed?: boolean };

async function readBoard(): Promise<{ status: number; leads: LeadPayload[] }> {
  const { GET } = await import("./route");
  const res = await GET(new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/board`), {
    params: Promise.resolve({ id: PIPE }),
  });
  const body = (await res.json()) as { data?: { leads: LeadPayload[] } };
  return { status: res.status, leads: body.data?.leads ?? [] };
}

const getCard = (leads: LeadPayload[], id: string) => leads.find((l) => l.id === id);

beforeEach(() => {
  admin.memberFixtures = [];
  admin.chamadas = [];
  admin.falhar = false;
  admin.comChave = true;
});

describe("GET /board — human owner's name (#3945, part 2)", () => {
  it("⭐ the human owner's card includes the NAME in its payload — resolved on the server", async () => {
    admin.memberFixtures = [memberFixture("u-ana", "Ana   Souza"), memberFixture("u-beto", "Beto Lima")];
    boardDb([ownedDeal("n-1", "u-ana", 10), ownedDeal("n-2", "u-beto", 20)]);

    const { status, leads } = await readBoard();

    expect(status).toBe(200);
    expect(getCard(leads, "n-1")?.owner_user_name).toBe("Ana Souza");
    expect(getCard(leads, "n-2")?.owner_user_name).toBe("Beto Lima");
    expect(getCard(leads, "n-1")?.owner_user_removed).toBeUndefined();
  });

  it("⭐ 2 and 12 deals cost the SAME number of reads (no N+1)", async () => {
    admin.memberFixtures = Array.from({ length: 12 }, (_, i) => memberFixture(`u-${i + 1}`, `Pessoa ${i + 1}`));
    const twoDeals = [ownedDeal("n-1", "u-1", 10), ownedDeal("n-2", "u-2", 20)];
    const doze = Array.from({ length: 12 }, (_, i) => ownedDeal(`n-${i + 1}`, `u-${i + 1}`, (i + 1) * 10));

    const smallDb = boardDb(twoDeals);
    await readBoard();
    const smallCalls = [...admin.chamadas];
    admin.chamadas = [];
    const largeDb = boardDb(doze);
    const { leads } = await readBoard();

    expect(getCard(leads, "n-12")?.owner_user_name).toBe("Pessoa 12");
    expect(largeDb.leituras.length).toBe(smallDb.leituras.length);
    expect(admin.chamadas).toEqual(smallCalls);
    expect(admin.chamadas).toHaveLength(2);
  });

  it("⭐ another organization's name does not appear, and email is never exposed", async () => {
    admin.memberFixtures = [
      // Only linked to the other organization.
      memberFixture("u-carla", "Carla Externa", { org: OUTRA_ORG }),
      // Control case.
      memberFixture("u-duda", "Duda Real"),
    ];
    boardDb([ownedDeal("n-carla", "u-carla", 10), ownedDeal("n-duda", "u-duda", 20)]);

    const { status, leads } = await readBoard();

    expect(status).toBe(200);
    expect(getCard(leads, "n-duda")?.owner_user_name).toBe("Duda Real");
    expect(getCard(leads, "n-carla")?.owner_user_name).toBeNull();
    // The requested organization is the pipeline's — never another one.
    expect(admin.chamadas.every((c) => c.endsWith(`:${ORG_ID}`))).toBe(true);
    expect(JSON.stringify(leads)).not.toContain("Carla Externa");
    expect(JSON.stringify(leads)).not.toContain("@exemplo.com");
  });

  it("⭐ former team member: keep the name and flag the card; no membership also flags it without a name", async () => {
    admin.memberFixtures = [memberFixture("u-bia", "Bia Antiga", { revoked_at: "2026-10-01T00:00:00Z" })];
    boardDb([ownedDeal("n-bia", "u-bia", 10), ownedDeal("n-sumiu", "u-sumiu", 20)]);

    const { status, leads } = await readBoard();

    expect(status).toBe(200);
    expect(getCard(leads, "n-bia")).toMatchObject({ owner_user_name: "Bia Antiga", owner_user_removed: true });
    expect(getCard(leads, "n-sumiu")).toMatchObject({ owner_user_name: null, owner_user_removed: true });
    const card = resolveLeadOwner(getCard(leads, "n-bia") as unknown as Lead, undefined);
    expect(card).toEqual({ kind: "user", name: "Bia Antiga", agentVersion: null, foraDaEquipe: true });
  });

  it("⭐ no usable name: `null` so the card falls back to its previous label — never undefined", async () => {
    admin.memberFixtures = [memberFixture("u-carla", null), memberFixture("u-eva", "eva@exemplo.com")];
    boardDb([ownedDeal("n-1", "u-carla", 10), ownedDeal("n-2", "u-eva", 20)]);

    const { leads } = await readBoard();

    expect(getCard(leads, "n-1")?.owner_user_name).toBeNull();
    expect(getCard(leads, "n-2")?.owner_user_name).toBeNull();
    expect(JSON.stringify(leads)).not.toContain("eva@exemplo.com");
    const unnamedLead = getCard(leads, "n-1") as unknown as Lead;
    expect(resolveLeadOwner(unnamedLead, new Map([["u-carla", "Carla Dias"]])).name).toBe("Carla Dias");
    expect(resolveLeadOwner(unnamedLead, undefined).name).toBeNull();
  });

  it("board without a human owner does not look up any names", async () => {
    makeDb({
      pipelines: [funilRow({ id: PIPE, name: "Orders", settings: { fields: [], lost_reasons: [] } })],
      stages: [etapa({ id: STAGE, name: "New" })],
      leads: [negocio("n-1", STAGE, { status: "open", position_in_stage: 10 })],
    });

    const { status } = await readBoard();

    expect(status).toBe(200);
    expect(admin.chamadas).toEqual([]);
  });

  it("without service role: no calls, the field is omitted, and the board loads", async () => {
    admin.comChave = false;
    admin.memberFixtures = [memberFixture("u-ana", "Ana Souza")];
    boardDb([ownedDeal("n-1", "u-ana", 10)]);

    const { status, leads } = await readBoard();

    expect(status).toBe(200);
    expect(admin.chamadas).toEqual([]);
    expect(getCard(leads, "n-1")?.owner_user_name).toBeUndefined();
  });

  it("read failures do not break the board or mark anyone as off the team", async () => {
    admin.falhar = true;
    admin.memberFixtures = [memberFixture("u-ana", "Ana Souza")];
    boardDb([ownedDeal("n-1", "u-ana", 10)]);

    const { status, leads } = await readBoard();

    expect(status).toBe(200);
    expect(getCard(leads, "n-1")?.owner_user_name).toBeNull();
    expect(getCard(leads, "n-1")?.owner_user_removed).toBeUndefined();
  });
});
