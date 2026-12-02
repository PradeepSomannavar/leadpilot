import { describe, expect, it } from "vitest";

import { decideRouting, type RoutingCandidate } from "@/lib/routing/decide";
import {
  lerEsperaPelaIA,
  lerQualificacaoDaIA,
  prazoDaEspera,
  qualificacaoEmCurso,
  silenciadoAgora,
  type ConversaParaQualificar,
} from "@/lib/routing/qualificacao-da-ia";
import {
  channelRoutingPatchSchema,
  ESPERA_PELA_IA_MAX_MINUTOS,
  ESPERA_PELA_IA_MIN_MINUTOS,
  routingConfigSchema,
} from "@/lib/schemas/routing";

const NOW = new Date("2026-11-07T12:00:00Z");
const config = routingConfigSchema.parse({ mode: "round_robin", max_retries: 5, backoff_seconds: 60 });
const ANA: RoutingCandidate = { userId: "ana", currentLoad: 0, lastAssignedAt: null };

const conversation = (over: Partial<ConversaParaQualificar> = {}): ConversaParaQualificar => ({
  channel_session_id: "sessao-1",
  active_ai_agent_id: null,
  bot_silenced_until: null,
  last_handoff_at: null,
  assigned_to_user_id: null,
  ...over,
});

const UNTIL = "2026-11-07T13:00:00.000Z";
const base = { alreadyAssigned: false, eligibles: [ANA], config, attempts: 0, now: NOW };

describe("decideRouting — waiting for the AI is an option, and does not defeat the destination of the number (#3966)", () => {
  it("ON: eligible rotation keeps the order until the deadline, without distributing", () => {
    expect(decideRouting({ ...base, mode: "round_robin", esperaPelaIAAte: UNTIL })).toEqual({
      kind: "wait_ai",
      nextAttemptAt: UNTIL,
    });
  });

  it("ON: lower load also waiting", () => {
    expect(decideRouting({ ...base, mode: "load", esperaPelaIAAte: UNTIL })).toEqual({
      kind: "wait_ai",
      nextAttemptAt: UNTIL,
    });
  });

  it("⭐ OFF (absent or null): the decision is as usual, mode by mode", () => {
    for (const mode of ["round_robin", "load", "manual", "telefone"]) {
      for (const defaultAssigneeUserId of [null, "bruno"]) {
        const ofAlways = decideRouting({ ...base, mode, defaultAssigneeUserId });
        expect(decideRouting({ ...base, mode, defaultAssigneeUserId, esperaPelaIAAte: null })).toEqual(ofAlways);
      }
    }
    expect(decideRouting({ ...base, mode: "round_robin" })).toEqual({ kind: "assign", userId: "ana" });
    expect(decideRouting({ ...base, mode: "round_robin", eligibles: [] }).kind).toBe("requeue");
  });

  it("⭐ NUMBER's default destination does not wait: with the option turned on, delivery as in main (#2331)", () => {
    for (const mode of ["manual", "round_robin", "load"]) {
      const withWait = decideRouting({ ...base, mode, defaultAssigneeUserId: "bruno", esperaPelaIAAte: UNTIL });
      expect(withWait).toEqual({ kind: "assign", userId: "bruno" });
      expect(withWait).toEqual(decideRouting({ ...base, mode, defaultAssigneeUserId: "bruno" }));
    }
  });

  it("manual mode does not wait: where there is no automatic distribution there is nothing to postpone", () => {
    expect(decideRouting({ ...base, mode: "manual", esperaPelaIAAte: UNTIL })).toEqual({
      kind: "skip",
      reason: "manual_mode",
    });
  });

  it("the case that doesn't ask for humans continues to win - his has the final say", () => {
    expect(
      decideRouting({ ...base, mode: "round_robin", motivoDoCaso: "caso_aguardando_cliente", esperaPelaIAAte: UNTIL }),
    ).toEqual({ kind: "skip", reason: "caso_aguardando_cliente" });
  });

  it("conversation that already has an owner does not wait or be reassigned", () => {
    expect(
      decideRouting({ ...base, mode: "round_robin", alreadyAssigned: true, esperaPelaIAAte: UNTIL }),
    ).toEqual({ kind: "skip", reason: "already_assigned" });
  });
});

describe("WaitingTerm — the maximum period, counting from when the wait started", () => {
  it("first time: start now and expire in N minutes", () => {
    expect(prazoDaEspera(null, NOW, 60)).toEqual({
      desde: "2026-11-07T12:00:00.000Z",
      ate: "2026-11-07T13:00:00.000Z",
      vencida: false,
      avisada: false,
    });
  });

  it("does not restart: the old brand rules, and the deadline expires at the exact minute", () => {
    const brand = { desde: "2026-11-07T11:00:00.000Z" };
    expect(prazoDaEspera(brand, new Date("2026-11-07T11:59:59Z"), 60).vencida).toBe(false);
    expect(prazoDaEspera(brand, NOW, 60)).toMatchObject({ ate: "2026-11-07T12:00:00.000Z", vencida: true, avisada: false });
  });

  it("the warning already given is remembered — it is not repeated with each new attempt", () => {
    expect(prazoDaEspera({ desde: "2026-11-07T10:00:00.000Z", avisada: true }, NOW, 60)).toMatchObject({
      vencida: true,
      avisada: true,
    });
  });

  it("readWaitForAI does not trust the shape of the metadata", () => {
    expect(lerEsperaPelaIA(null)).toBeNull();
    expect(lerEsperaPelaIA({})).toBeNull();
    expect(lerEsperaPelaIA({ espera_pela_ia: null })).toBeNull();
    expect(lerEsperaPelaIA({ espera_pela_ia: { desde: "não-é-data" } })).toBeNull();
    expect(lerEsperaPelaIA({ espera_pela_ia: { desde: "2026-11-07T11:00:00.000Z", avisada: "sim" } })).toEqual({
      desde: "2026-11-07T11:00:00.000Z",
      avisada: false,
    });
    expect(lerEsperaPelaIA({ espera_pela_ia: { desde: "2026-11-07T11:00:00.000Z", avisada: true } })).toEqual({
      desde: "2026-11-07T11:00:00.000Z",
      avisada: true,
    });
  });
});

describe("the edge: the waiting period in the body of the number rule", () => {
  const body = { channel_session_id: "20000000-0000-4000-8000-000000000002", user_ids: [] };

  it("omitted stays omitted — an old customer does not turn off wait by default", () => {
    expect(channelRoutingPatchSchema.parse(body).ai_wait_minutes).toBeUndefined();
  });

  it("null turns off; within the league range; out of range is refused", () => {
    expect(channelRoutingPatchSchema.parse({ ...body, ai_wait_minutes: null }).ai_wait_minutes).toBeNull();
    for (const ok of [ESPERA_PELA_IA_MIN_MINUTOS, 1440, ESPERA_PELA_IA_MAX_MINUTOS]) {
      expect(channelRoutingPatchSchema.parse({ ...body, ai_wait_minutes: ok }).ai_wait_minutes).toBe(ok);
    }
    for (const bad of [0, ESPERA_PELA_IA_MIN_MINUTOS - 1, ESPERA_PELA_IA_MAX_MINUTOS + 1, 60.5, "60"]) {
      expect(channelRoutingPatchSchema.safeParse({ ...body, ai_wait_minutes: bad }).success).toBe(false);
    }
  });
});

describe("qualificationEmCurso — the four conditions", () => {
  const facts = { iaAtendeOCanal: true, passouParaHumano: false, agenteCalado: false, comHumano: false };

  it("agent on air, no handoff, no silence ⇒ qualifying", () => {
    expect(qualificacaoEmCurso(facts)).toBe(true);
  });

  it("without an agent answering the number ⇒ distributes (those who have never had an AI don't wait)", () => {
    expect(qualificacaoEmCurso({ ...facts, iaAtendeOCanal: false })).toBe(false);
  });

  it("recorded handoff ⇒ qualification has ended and the conversation is queued", () => {
    expect(qualificacaoEmCurso({ ...facts, passouParaHumano: true })).toBe(false);
  });

  it("silent agent (manual pause) is not an ongoing qualification", () => {
    expect(qualificacaoEmCurso({ ...facts, agenteCalado: true })).toBe(false);
  });

  it("conversation with a human is not an AI concern", () => {
    expect(qualificacaoEmCurso({ ...facts, comHumano: true })).toBe(false);
  });

  it("silencedNow: past is not silent, future is silent, trash is not silent", () => {
    expect(silenciadoAgora(null, NOW)).toBe(false);
    expect(silenciadoAgora("2026-11-07T11:59:59Z", NOW)).toBe(false);
    expect(silenciadoAgora("2026-11-07T12:00:01Z", NOW)).toBe(true);
    expect(silenciadoAgora("infinity", NOW)).toBe(false);
    expect(silenciadoAgora("não-é-data", NOW)).toBe(false);
  });
});


function fakeClient(
  tables: Record<string, Array<Record<string, unknown>> | Error>,
  read: string[] = [],
) {
  const from = (table: string) => {
    read.push(table);
    const result = tables[table] ?? [];
    const filters: Array<[string, unknown]> = [];
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => {
        filters.push([k, v]);
        return q;
      },
      is: (k: string, v: unknown) => {
        filters.push([k, v]);
        return q;
      },
      then: (resolve: (r: { data: unknown; error: unknown }) => unknown, reject?: (e: unknown) => unknown) => {
        if (result instanceof Error) {
          return Promise.resolve({ data: null, error: { message: result.message } }).then(resolve, reject);
        }
        const rows = result.filter((row) =>
          filters.every(([k, v]) => (v === null ? row[k] === null : row[k] === v)),
        );
        return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
      },
    };
    return q;
  };
  return { from } as never;
}

const AGENT = {
  id: "agente-1",
  organization_id: "org-1",
  kind: "rag_bot",
  is_active: true,
  paused_at: null,
  published_version_id: "versao-1",
  archived_at: null,
  priority: 0,
  created_at: "2026-01-01T00:00:00Z",
};
const VERSION = { id: "versao-1", organization_id: "org-1", channel_session_id: "sessao-1" };

describe("readQualificacaoDaIA — the reading that feeds the decision", () => {
  it("agent published in the number, conversation without handoff ⇒ qualifying", async () => {
    const client = fakeClient({ ai_agents: [AGENT], ai_agent_versions: [VERSION] });
    await expect(lerQualificacaoDaIA(client, "org-1", conversation(), NOW)).resolves.toBe(true);
  });

  it("⭐ no agent in the organization ⇒ distributes at birth", async () => {
    const client = fakeClient({ ai_agents: [], ai_agent_versions: [] });
    await expect(lerQualificacaoDaIA(client, "org-1", conversation(), NOW)).resolves.toBe(false);
  });

  it("paused agent does not count as AI answering", async () => {
    const client = fakeClient({
      ai_agents: [{ ...AGENT, paused_at: "2026-11-01T00:00:00Z" }],
      ai_agent_versions: [VERSION],
    });
    await expect(lerQualificacaoDaIA(client, "org-1", conversation(), NOW)).resolves.toBe(false);
  });

  it("the conversation that has already passed to humans does not wait again", async () => {
    const client = fakeClient({ ai_agents: [AGENT], ai_agent_versions: [VERSION] });
    const c = conversation({ last_handoff_at: "2026-11-07T11:00:00Z" });
    await expect(lerQualificacaoDaIA(client, "org-1", c, NOW)).resolves.toBe(false);
  });

  it("the muted conversation (AI pause) goes to the queue", async () => {
    const client = fakeClient({ ai_agents: [AGENT], ai_agent_versions: [VERSION] });
    const c = conversation({ bot_silenced_until: "2026-11-08T00:00:00Z" });
    await expect(lerQualificacaoDaIA(client, "org-1", c, NOW)).resolves.toBe(false);
  });

  it("read failure distributes (OPEN failure) instead of stopping the queue at all", async () => {
    const client = fakeClient({ ai_agents: new Error("banco fora") });
    await expect(lerQualificacaoDaIA(client, "org-1", conversation(), NOW)).resolves.toBe(false);
  });

  it("the engine ruler is the only one: two agents with no link to the number ⇒ undefined ⇒ distribute", async () => {
    const client = fakeClient({
      ai_agents: [AGENT, { ...AGENT, id: "agente-2", published_version_id: "versao-2" }],
      ai_agent_versions: [],
    });
    await expect(lerQualificacaoDaIA(client, "org-1", conversation(), NOW)).resolves.toBe(false);
  });
});
