import { describe, expect, it } from "vitest";

import { avancarEnrollmentAtivo, type AdminClient, type TickDeps } from "./engine";
import {
  horarioDaEsperaValido,
  janelaDaEspera,
  primeiroInstanteNoHorario,
  type HorarioDaEspera,
} from "./espera-no-horario";
import { flowGraphSchema, waitConfigSchema, type FlowEdge, type FlowGraph, type FlowNode } from "./graph-schema";
import { processNode, type EnrollmentRow, type LeadFacts } from "./node-handlers";
import { validateFlowForPublish } from "./validate-publish";

const SP = "America/Sao_Paulo";

const COMMERCIAL: HorarioDaEspera = { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] };
const H = 3_600_000;


function local(instant: Date, timeZoneLocal: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZoneLocal,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(instant);
}

describe("primeiroInstanteNoHorario — calendar calculation", () => {
  const window = janelaDaEspera(COMMERCIAL, SP);

  it("in-hours instants remain unchanged", () => {
    const tuesday15h = new Date("2026-10-27T18:00:00.000Z"); // ter 15:00 em SP
    expect(primeiroInstanteNoHorario(tuesday15h, window)).toEqual(tuesday15h);
  });

  it("evenings move to next day 9h", () => {
    const tuesday2230 = new Date("2026-10-28T01:30:00.000Z"); // ter 22:30 em SP
    expect(primeiroInstanteNoHorario(tuesday2230, window).toISOString()).toBe("2026-10-28T12:00:00.000Z"); // qua 09:00
  });

  it("early mornings move to same day 9h", () => {
    const wednesday0615 = new Date("2026-10-28T09:15:00.000Z"); // qua 06:15 em SP
    expect(primeiroInstanteNoHorario(wednesday0615, window).toISOString()).toBe("2026-10-28T12:00:00.000Z");
  });

  it("Friday evenings skip closed weekends to Monday 9h", () => {
    const friday21h = new Date("2026-10-31T00:00:00.000Z"); // sex 21:00 em SP
    expect(primeiroInstanteNoHorario(friday21h, window).toISOString()).toBe("2026-11-02T12:00:00.000Z");
  });

  it("closed Sundays move to Monday 9h", () => {
    const sunday10h = new Date("2026-11-01T13:00:00.000Z");
    expect(primeiroInstanteNoHorario(sunday10h, window).toISOString()).toBe("2026-11-02T12:00:00.000Z");
  });

  it("end is exclusive: exactly 18:00 is closed", () => {
    const wednesday18h = new Date("2026-10-28T21:00:00.000Z");
    expect(primeiroInstanteNoHorario(wednesday18h, window).toISOString()).toBe("2026-10-29T12:00:00.000Z");
  });

  it("absent hours preserve original instant", () => {
    const any = new Date("2026-11-01T05:00:00.000Z");
    expect(primeiroInstanteNoHorario(any, janelaDaEspera(undefined, SP))).toEqual(any);
  });

  it("unusable hours fail OPEN without changing instant", () => {
    const malformed = { start: "18:00", end: "09:00", weekdays: [1] };
    const withoutDay = { start: "09:00", end: "18:00", weekdays: [] };
    expect(janelaDaEspera(malformed, SP)).toBeNull();
    expect(janelaDaEspera(withoutDay, SP)).toBeNull();
    expect(horarioDaEsperaValido(malformed)).toBe(false);
    expect(horarioDaEsperaValido(withoutDay)).toBe(false);
    expect(horarioDaEsperaValido({ start: "9h", end: "18:00", weekdays: [1] })).toBe(false);
    expect(horarioDaEsperaValido(COMMERCIAL)).toBe(true);
  });

  it("invalid time zones use product default", () => {
    const friday21hLocal = new Date("2026-10-31T00:00:00.000Z");
    expect(primeiroInstanteNoHorario(friday21hLocal, janelaDaEspera(COMMERCIAL, "Marte/Olimpo"))).toEqual(
      primeiroInstanteNoHorario(friday21hLocal, janelaDaEspera(COMMERCIAL, SP)),
    );
  });

  it("Manaus Saturday 2h + 24h aligns to Monday 09:00 local", () => {
    const timeZoneLocal2 = "America/Manaus";

    const saturday2h = new Date("2026-10-31T06:00:00.000Z");
    expect(local(saturday2h, timeZoneLocal2)).toMatch(/^Sat,? 02:00$/);
    const endLocal = primeiroInstanteNoHorario(new Date(saturday2h.getTime() + 24 * H), janelaDaEspera(COMMERCIAL, timeZoneLocal2));
    expect(local(endLocal, timeZoneLocal2)).toMatch(/^Mon,? 09:00$/);
  });
});



function enrollmentLocal(over: Partial<EnrollmentRow> = {}): EnrollmentRow {
  return {
    id: "enr-1", organization_id: "org-1", pointer_id: "ptr-1", version_id: "ver-1", contact_id: "contact-1",
    conversation_id: null, current_node_id: "espera", status: "active", next_eval_at: "2026-10-31T05:00:00.000Z",
    claimed_until: null, attempts: 0, max_attempts: 5, last_error: null, steps_taken: 3, outcome: null,
    cancel_reason: null, started_at: "2026-10-31T05:00:00.000Z", completed_at: null, updated_at: "2026-10-31T05:00:00.000Z",
    ...over,
  };
}
const lead = (over: Partial<LeadFacts> = {}): LeadFacts => ({ lead_stage: null, tags: [], steps_taken: 3, last_outcome: null, fuso: SP, ...over });
const wait = (config: Record<string, unknown>) => ({ id: "espera", type: "wait", label: "Wait", position: { x: 0, y: 0 }, config }) as unknown as FlowNode;
const EDGES: FlowEdge[] = [{ id: "e", source: "espera", target: "envio", priority: 0, condition: { type: "always" } }];

describe("processNode — waits with business hours", () => {
  const saturday2hLocal = new Date("2026-10-31T05:00:00.000Z");

  it("ENTRY stores Sunday expiry as Monday 09:00", () => {
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: COMMERCIAL }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => saturday2hLocal, waitElapsed: false,
    });
    expect(r).toEqual({ kind: "wait", next_eval_at: new Date("2026-11-02T12:00:00.000Z") });
  });

  it("control: absent hours retain raw duration, Sunday 02:00", () => {
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => saturday2hLocal, waitElapsed: false,
    });
    expect(r).toEqual({ kind: "wait", next_eval_at: new Date(saturday2hLocal.getTime() + 24 * H) });
  });

  it("in-hours expiry remains unchanged", () => {
    const tuesday10h = new Date("2026-10-27T13:00:00.000Z");
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: COMMERCIAL }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => tuesday10h, waitElapsed: false,
    });
    expect(r).toEqual({ kind: "wait", next_eval_at: new Date(tuesday10h.getTime() + 24 * H) });
  });

  it("out-of-hours EXIT after resumption/deferral waits for opening", () => {
    const sunday10hLocal = new Date("2026-11-01T13:00:00.000Z");
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: COMMERCIAL }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => sunday10hLocal, waitElapsed: true,
    });
    expect(r).toEqual({ kind: "wait", next_eval_at: new Date("2026-11-02T12:00:00.000Z") });
  });

  it("in-hours exit advances", () => {
    const second9h = new Date("2026-11-02T12:00:30.000Z");
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: COMMERCIAL }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => second9h, waitElapsed: true,
    });
    expect(r).toEqual({ kind: "advance", next_node_id: "envio", next_eval_at: second9h });
  });

  it("customer replies interrupt even at night; hours constrain proactive touches, not replies", () => {
    const sunday10hLocal2 = new Date("2026-11-01T13:00:00.000Z");
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: COMMERCIAL }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => sunday10hLocal2, waitElapsed: false, wokeEarly: true,
    });
    expect(r).toEqual({ kind: "advance", next_node_id: "envio", next_eval_at: sunday10hLocal2 });
  });

  it("immune waits with hours stay asleep and aligned", () => {
    const r = processNode({
      node: wait({ mode: "fixed", duration_ms: 24 * H, immune_to_reply: true, ate_o_horario: COMMERCIAL }),
      edges: EDGES, enrollment: enrollmentLocal(), lead: lead(), clock: () => saturday2hLocal, waitElapsed: false,
    });
    expect(r).toEqual({ kind: "wait", next_eval_at: new Date("2026-11-02T12:00:00.000Z"), wake_status: "dormente" });
  });
});

describe("engine supplies organization time zone to scheduled waits", () => {
  const saturday2hLocal2 = new Date("2026-10-31T05:00:00.000Z");
  const graph = (withTime: boolean) =>
    ({
      nodes: [
        { id: "inicio", type: "trigger", config: {} },
        { id: "espera", type: "wait", config: { mode: "fixed", duration_ms: 24 * H, ...(withTime ? { ate_o_horario: COMMERCIAL } : {}) } },
        { id: "envio", type: "action", config: { mode: "text", body: "oi" } },
        { id: "fim", type: "end", config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e1", source: "inicio", target: "espera", priority: 0, condition: { type: "always" } },
        { id: "e2", source: "espera", target: "envio", priority: 0, condition: { type: "always" } },
        { id: "e3", source: "envio", target: "fim", priority: 0, condition: { type: "always" } },
      ],
    }) as unknown as FlowGraph;

  function build(withTimeLocal: boolean) {
    const patches: Record<string, unknown>[] = [];
    const timeZonesRequests: string[] = [];
    const db = {
      loadFlowGraph: async () => graph(withTimeLocal),
      loadLeadFacts: async () => ({ lead_stage: null, tags: [] }),
      loadFusoDaOrganizacao: async (org: string) => {
        timeZonesRequests.push(org);
        return SP;
      },
      loadEnrollmentEvents: async () => [],
      loadFlowPointerName: async () => "Flow",
      insertEnrollmentEvent: async () => ({ inserted: true }),
      updateEnrollment: async (_id: string, _org: string, patch: Record<string, unknown>) => {
        patches.push(patch);
      },
      insertDeadInboxItem: async () => {},
    } as unknown as AdminClient;
    return { db, patches, fusosPedidos: timeZonesRequests };
  }

  it("scheduled waits read organization time zone and store Monday 09:00 opening", async () => {
    const { db, patches, fusosPedidos: timeZonesRequestsLocal } = build(true);
    const deps: TickDeps = { db, clock: () => saturday2hLocal2, enqueueJob: async () => {} };
    await avancarEnrollmentAtivo(deps, enrollmentLocal());
    expect(timeZonesRequestsLocal).toEqual(["org-1"]);
    expect(patches.at(-1)?.next_eval_at).toBe("2026-11-02T12:00:00.000Z");
  });

  it("control: absent hours/date rules avoid time-zone reads", async () => {
    const { db, patches, fusosPedidos: timeZonesRequestsLocal2 } = build(false);
    const deps: TickDeps = { db, clock: () => saturday2hLocal2, enqueueJob: async () => {} };
    await avancarEnrollmentAtivo(deps, enrollmentLocal());
    expect(timeZonesRequestsLocal2).toEqual([]);
    expect(patches.at(-1)?.next_eval_at).toBe(new Date(saturday2hLocal2.getTime() + 24 * H).toISOString());
  });
});



describe("schema — drafts accept what publishing must validate", () => {
  it("fixed waits accept hours; adaptive waits reject the key", () => {
    expect(waitConfigSchema.safeParse({ mode: "fixed", duration_ms: 24 * H, ate_o_horario: COMMERCIAL }).success).toBe(true);
    expect(waitConfigSchema.safeParse({ mode: "smart", min_ms: H, max_ms: 2 * H, ate_o_horario: COMMERCIAL }).success).toBe(false);
  });

  it("drafts accept malformed hours during incremental editing", () => {
    expect(waitConfigSchema.safeParse({ mode: "fixed", duration_ms: H, ate_o_horario: { start: "18:00", end: "09:00", weekdays: [] } }).success).toBe(true);
  });

  const graphLocal = (time: HorarioDaEspera) =>
    flowGraphSchema.parse({
      nodes: [
        { id: "inicio", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
        { id: "espera", type: "wait", label: "Wait", position: { x: 1, y: 0 }, config: { mode: "fixed", duration_ms: 24 * H, ate_o_horario: time } },
        { id: "envio", type: "action", label: "Envio", position: { x: 2, y: 0 }, config: { mode: "text", body: "oi" } },
        { id: "fim", type: "end", label: "End", position: { x: 3, y: 0 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "e1", source: "inicio", target: "espera", priority: 0, condition: { type: "always" } },
        { id: "e2", source: "espera", target: "envio", priority: 0, condition: { type: "always" } },
        { id: "e3", source: "envio", target: "fim", priority: 0, condition: { type: "always" } },
      ],
    });
  const codes = (g: FlowGraph) => {
    const v = validateFlowForPublish(g);
    return v.ok ? [] : v.errors.map((e) => `${e.node_id}:${e.code}`);
  };

  it("usable hours publish", () => {
    expect(codes(graphLocal(COMMERCIAL))).toEqual([]);
  });

  it("reversed hours and empty weeks fail publishing with node references", () => {
    expect(codes(graphLocal({ start: "18:00", end: "09:00", weekdays: [1] }))).toEqual(["espera:horario_da_espera_invalido"]);
    expect(codes(graphLocal({ start: "09:00", end: "18:00", weekdays: [] }))).toEqual(["espera:horario_da_espera_invalido"]);
  });
});
