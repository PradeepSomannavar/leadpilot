import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createSupabaseFollowupGateDb,
  decidirAgenteDoEnrollmentAutomatico,
  resolveAgentForAutomaticTrigger,
  type EnabledFollowupAgent,
  type FollowupGateDb,
} from "./agent-followup-gate";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_NEIGHBOR = "22222222-2222-4222-8222-222222222222";
const POINTER = "33333333-3333-4333-8333-333333333333";

const CHANNEL_ROUTER = "aaaa1111-0000-4000-8000-00000000000a";
const CHANNEL_OWN = "bbbb2222-0000-4000-8000-00000000000b";
const CHANNEL_NEIGHBOR = "cccc3333-0000-4000-8000-00000000000c";

const SPECIALIST = "e0000000-0000-4000-8000-0000000000e1";
const OTHER_AGENT = "a0000000-0000-4000-8000-0000000000a2";
const ROUTER = "r0000000-0000-4000-8000-0000000000r1";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

interface Query {
  tabela: string;
  colunas: string;
  filtros: Array<[string, unknown]>;
}

function adminOfFake(tables: Tables): { admin: SupabaseClient; consultas: Query[] } {
  const queries: Query[] = [];

  function builder(table: string, columns: string, filters: Array<[string, unknown]>, recorded?: Query) {


    const query = recorded ?? { tabela: table, colunas: columns, filtros: filters };
    const rows = (): Row[] =>
      (tables[table] ?? []).filter((row) =>
        query.filtros.every(([column, value]) =>
          Array.isArray(value) ? value.includes(row[column]) : row[column] === value,
        ),
      );
    const reply = () => Promise.resolve({ data: rows(), error: null });
    const filtersLocal = (columnLocal: string, valueLocal: unknown) => {
      query.filtros.push([columnLocal, valueLocal]);
      return builder(table, columns, query.filtros, query);
    };
    return {
      eq: (columnLocal2: string, valueLocal2: unknown) => filtersLocal(columnLocal2, valueLocal2),
      in: (columnLocal3: string, valueLocal3: unknown[]) => filtersLocal(columnLocal3, valueLocal3),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (ok: (r: { data: Row[]; error: null }) => unknown, failure?: (e: unknown) => unknown) =>
        reply().then(ok, failure),
    };
  }

  const admin = {
    from(tableLocal: string) {
      return {
        select(columnsLocal: string) {
          const queryLocal: Query = { tabela: tableLocal, colunas: columnsLocal, filtros: [] };
          queries.push(queryLocal);
          return builder(tableLocal, columnsLocal, queryLocal.filtros, queryLocal);
        },
      };
    },
  } as unknown as SupabaseClient;

  return { admin, consultas: queries };
}


function database(options: {
  versoes: Row[];
  roteadores?: Row[];
  membros?: Row[];
}): Tables {
  return {
    ai_agent_versions: options.versoes,
    ai_routers: options.roteadores ?? [],
    ai_router_members: options.membros ?? [],
  };
}

const versionOfSpecialist = (channel: string | null, pointer = POINTER): Row => ({
  organization_id: ORG,
  agent_id: SPECIALIST,
  channel_session_id: channel,
  status: "published",
  followup: { enabled: true, flow_pointer_ids: [pointer] },
});

const routerActiveIn = (channelLocal: string, fallback: string | null = null): Row => ({
  id: ROUTER,
  organization_id: ORG,
  channel_session_id: channelLocal,
  is_active: true,
  fallback_agent_id: fallback,
});

const memberOfRouter = (agent: string): Row => ({
  router_id: ROUTER,
  organization_id: ORG,
  agent_id: agent,
});

function gateOf(tablesLocal: Tables): FollowupGateDb {
  return createSupabaseFollowupGateDb(adminOfFake(tablesLocal).admin);
}

describe("#3928 — router specialists published WITHOUT their own number", () => {
  it("serves through ACTIVE router membership number", async () => {
    const db = gateOf(
      database({
        versoes: [versionOfSpecialist(null)],
        roteadores: [routerActiveIn(CHANNEL_ROUTER)],
        membros: [memberOfRouter(SPECIALIST)],
      }),
    );


    await expect(decidirAgenteDoEnrollmentAutomatico(db, ORG, POINTER, true)).resolves.toEqual({
      agentId: SPECIALIST,
      barrado: false,
    });



    await expect(decidirAgenteDoEnrollmentAutomatico(db, ORG, POINTER, true, CHANNEL_ROUTER)).resolves.toEqual({
      agentId: SPECIALIST,
      barrado: false,
    });
  });

  it("active-router FALLBACK also serves", async () => {
    const db = gateOf(
      database({
        versoes: [versionOfSpecialist(null)],
        roteadores: [routerActiveIn(CHANNEL_ROUTER, SPECIALIST)],
        membros: [],
      }),
    );

    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_ROUTER)).resolves.toBe(SPECIALIST);
  });

  it("combines own number and router membership numbers", async () => {
    const db = gateOf(
      database({
        versoes: [versionOfSpecialist(CHANNEL_OWN)],
        roteadores: [routerActiveIn(CHANNEL_ROUTER)],
        membros: [memberOfRouter(SPECIALIST)],
      }),
    );

    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_OWN)).resolves.toBe(SPECIALIST);
    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_ROUTER)).resolves.toBe(SPECIALIST);
  });

  it("active routers WITHOUT numbers add no empty channel", async () => {
    const db = gateOf(
      database({
        versoes: [versionOfSpecialist(null)],
        roteadores: [{ ...routerActiveIn(CHANNEL_ROUTER), channel_session_id: null }],
        membros: [memberOfRouter(SPECIALIST)],
      }),
    );

    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_ROUTER)).resolves.toBeNull();
  });
});

describe("#3928 — opposite cases remain blocked", () => {
  it("another-number specialist without router cannot serve this channel", async () => {
    const db = gateOf(database({ versoes: [versionOfSpecialist(CHANNEL_OWN)] }));

    await expect(decidirAgenteDoEnrollmentAutomatico(db, ORG, POINTER, true, CHANNEL_ROUTER)).resolves.toEqual({
      agentId: null,
      barrado: true,
    });

    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_OWN)).resolves.toBe(SPECIALIST);
  });

  it("INACTIVE routers do not lend numbers", async () => {
    const db = gateOf(
      database({
        versoes: [versionOfSpecialist(null)],
        roteadores: [{ ...routerActiveIn(CHANNEL_ROUTER), is_active: false }],
        membros: [memberOfRouter(SPECIALIST)],
      }),
    );

    await expect(decidirAgenteDoEnrollmentAutomatico(db, ORG, POINTER, true, CHANNEL_ROUTER)).resolves.toEqual({
      agentId: null,
      barrado: true,
    });
  });

  it("absent channel parameter preserves lowest-UUID selection", async () => {
    const db = gateOf(
      database({
        versoes: [
          { ...versionOfSpecialist(CHANNEL_OWN), agent_id: OTHER_AGENT },
          versionOfSpecialist(null),
        ],
        roteadores: [routerActiveIn(CHANNEL_ROUTER)],
        membros: [memberOfRouter(SPECIALIST)],
      }),
    );

    const withoutChannel = await decidirAgenteDoEnrollmentAutomatico(db, ORG, POINTER, true);
    expect(withoutChannel).toEqual({
      agentId: SPECIALIST < OTHER_AGENT ? SPECIALIST : OTHER_AGENT,
      barrado: false,
    });
  });
});

describe("#3928 — neighboring organizations never enter selection", () => {
  it("another organization's router on SAME number lends no channel", async () => {
    const db = gateOf({
      ai_agent_versions: [versionOfSpecialist(null)],
      ai_routers: [{ ...routerActiveIn(CHANNEL_NEIGHBOR), organization_id: ORG_NEIGHBOR }],
      ai_router_members: [{ ...memberOfRouter(SPECIALIST), organization_id: ORG_NEIGHBOR }],
    });

    await expect(decidirAgenteDoEnrollmentAutomatico(db, ORG, POINTER, true, CHANNEL_NEIGHBOR)).resolves.toEqual({
      agentId: null,
      barrado: true,
    });
  });

  it("every new version/router/member read includes organization_id", async () => {
    const { admin, consultas: queriesLocal } = adminOfFake(
      database({
        versoes: [versionOfSpecialist(null)],
        roteadores: [routerActiveIn(CHANNEL_ROUTER)],
        membros: [memberOfRouter(SPECIALIST)],
      }),
    );
    await createSupabaseFollowupGateDb(admin).loadEnabledPublishedFollowupAgents(ORG);

    const byTable = new Map(queriesLocal.map((c) => [c.tabela, c]));
    expect([...byTable.keys()].sort()).toEqual(["ai_agent_versions", "ai_router_members", "ai_routers"]);
    for (const tableLocal2 of ["ai_agent_versions", "ai_routers", "ai_router_members"] as const) {
      const filtersLocal2 = new Map(byTable.get(tableLocal2)?.filtros ?? []);
      expect(filtersLocal2.get("organization_id"), `${tableLocal2} sem organization_id`).toBe(ORG);
    }

    expect(byTable.get("ai_routers")?.colunas).toContain("channel_session_id");
    expect(byTable.get("ai_routers")?.colunas).toContain("fallback_agent_id");
    expect(new Map(byTable.get("ai_routers")?.filtros ?? []).get("is_active")).toBe(true);
    expect(byTable.get("ai_router_members")?.colunas).toContain("agent_id");
  });
});

describe("#3928 — pure-gate list doubles", () => {
  const fakeDb = (agents: EnabledFollowupAgent[]): FollowupGateDb => ({
    async loadEnabledPublishedFollowupAgents(orgId) {
      return orgId === ORG ? agents : [];
    },
  });

  it("agents serving two numbers compete on both", async () => {
    const db = fakeDb([{ agentId: SPECIALIST, pointerIds: [POINTER], channelSessionIds: [CHANNEL_OWN, CHANNEL_ROUTER] }]);

    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_OWN)).resolves.toBe(SPECIALIST);
    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_ROUTER)).resolves.toBe(SPECIALIST);
    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_NEIGHBOR)).resolves.toBeNull();
  });

  it("EMPTY lists cannot serve concrete channels but still compete without channels", async () => {
    const db = fakeDb([{ agentId: SPECIALIST, pointerIds: [POINTER], channelSessionIds: [] }]);

    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER, CHANNEL_OWN)).resolves.toBeNull();
    await expect(resolveAgentForAutomaticTrigger(db, ORG, POINTER)).resolves.toBe(SPECIALIST);
  });
});
