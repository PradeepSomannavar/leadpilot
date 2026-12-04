import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/runtime/agent", () => ({ chaveDePlataforma: () => true }));

import { audit } from "@/lib/audit";
import { AUDIT_ACTIONS } from "@/lib/audit/actions";
import { audarMudancaDeChaveJuridica, publishAgentVersion } from "@/lib/ai/agents/publish";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";

interface Scenario {

  alvo: boolean;

  anterior: boolean | null;

  soRegistrador?: boolean;
}

function adminDouble({ alvo: target, anterior: previous, soRegistrador: onlyRegistrador = false }: Scenario) {
  let readings = 0;
  return {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => {
          expect(table).toBe("ai_agent_versions");
          readings += 1;

          const date = onlyRegistrador || readings > 1
            ? previous === null
              ? null
              : { handoff_legal_enabled: previous }
            : { provider: "anthropic", credential_id: "cred-1", handoff_legal_enabled: target };
          return { data: date, error: null };
        },
      };
      return chain;
    },
    rpc: async () => ({
      data: {
        agent_id: AGENT,
        version_id: "v2",
        previous_version_id: previous === null ? null : "v1",
        published_at: "2026-10-08T00:00:00Z",
      },
      error: null,
    }),
  };
}

async function publish(c: Scenario) {
  const admin = adminDouble(c);
  if (c.soRegistrador) {
    await audarMudancaDeChaveJuridica(admin as never, {
      orgId: ORG,
      agentId: AGENT,
      versionId: "v2",
      previousVersionId: c.anterior === null ? null : "v1",
      enabled: c.alvo,

    });
    return { ok: true } as const;
  }
  return publishAgentVersion(admin as never, {
    orgId: ORG,
    agentId: AGENT,
    versionId: "v2",
    quemPublicou: { actorUserId: "user-1", requestId: "req-1" },
  });
}

function rows() {
  return vi.mocked(audit).mock.calls.map((c) => c[0] as unknown as Record<string, unknown>);
}

function ofKey() {
  return rows().filter((l) => l.action === "ai_agent.legal_handoff_changed");
}

beforeEach(() => vi.clearAllMocks());

describe("ai_agent.legal_handoff_changed", () => {
  it("it is in the audit vocabulary (without this the action does not even compile)", () => {
    expect(AUDIT_ACTIONS).toContain("ai_agent.legal_handoff_changed");
  });

  it("case 1 — first publication already offline audit with previous_version_id: null", async () => {
    const r = await publish({ alvo: false, anterior: null });
    expect(r.ok).toBe(true);
    const rowsOfKey = ofKey();
    expect(rowsOfKey).toHaveLength(1);
    expect(rowsOfKey[0]).toMatchObject({
      action: "ai_agent.legal_handoff_changed",
      organizationId: ORG,
      resourceType: "ai_agent",
      resourceId: AGENT,
      actorUserId: "user-1",
      requestId: "req-1",
      metadata: { version_id: "v2", previous_version_id: null, enabled: false },
    });
  });

  it("case 2 — first publication ON does not audit (nothing changed)", async () => {
    const r = await publish({ alvo: true, anterior: null });
    expect(r.ok).toBe(true);
    expect(ofKey()).toEqual([]);


    expect(rows()).toEqual([]);
  });

  it("case 3 — on → off audits pointing to the previous version", async () => {
    await publish({ alvo: false, anterior: true });
    expect(ofKey()).toHaveLength(1);
    expect(ofKey()[0]?.metadata).toMatchObject({
      version_id: "v2",
      previous_version_id: "v1",
      enabled: false,
    });
  });

  it("case 4 — off → off: silence", async () => {
    await publish({ alvo: false, anterior: false });
    expect(ofKey()).toEqual([]);
  });

  it("case 5 — off → on audit with enabled: true", async () => {
    await publish({ alvo: true, anterior: false });
    expect(ofKey()).toHaveLength(1);
    expect(ofKey()[0]?.metadata).toMatchObject({
      previous_version_id: "v1",
      enabled: true,
    });
  });

  it("without published path before, the reference is the column's DEFAULT (on)", async () => {


    await publish({ alvo: false, anterior: null, soRegistrador: true });
    expect(ofKey()).toHaveLength(1);
    expect(ofKey()[0]).toMatchObject({
      actorUserId: null,
      metadata: { previous_version_id: null, enabled: false },
    });
  });
});
