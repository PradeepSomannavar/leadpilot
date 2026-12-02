import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { aplicarPessoaNoComandoAoTurno } from "@/lib/followup/pessoa-no-comando-no-turno";
import { isLeadInHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { flowGraphSchema } from "@/lib/followup/graph-schema";

import { criarOrigemDeFollowup as createOrigemDeFollowup } from "./followup-service-origin";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

const ORG = "c0de0601-face-4000-8000-000000000001";
const PERSON = "c0de0601-face-4000-8000-0000000000a1";
const IN = "a1";

const GRAPH = flowGraphSchema.parse({
  nodes: [
    { id: "t1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: IN, type: "action", label: "AI", position: { x: 0, y: 0 }, config: { mode: "ai_message", prompt_hint: "retome" } },
    { id: "e1", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
  ],
  edges: [
    { id: "t1-a1", source: "t1", target: IN, priority: 0, condition: { type: "always" } },
    { id: "a1-e1", source: IN, target: "e1", priority: 0, condition: { type: "always" } },
  ],
});

beforeAll(async () => {
  await pool.query(`insert into auth.users (id, email) values ($1, 'pessoa-no-comando@invariant.test') on conflict (id) do nothing`, [PERSON]);
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name) values ($1, 'pessoa-no-comando', 'Pessoa no comando', 'Pessoa no comando') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into user_organizations (user_id, organization_id, role) values ($1, $2, 'agent') on conflict do nothing`,
    [PERSON, ORG],
  );
});

afterAll(async () => {
  await pool.end();
});

type command = "assumida" | "force_human" | "silencio_5min" | "rodizio" | "ninguem";

async function assign(conversation: string, to: string | null, reason: "claim" | "release" | "routing") {
  await pool.query(`select count(*) from public.fn_conversation_assign($1, $2, $3, $4, null, false)`, [
    ORG,
    conversation,
    to,
    reason,
  ]);
}

async function scenario(
  policy: "pause" | "cancel" | "allow",
  command: command,

  sendWithOwner = false,
) {
  const { rows: c } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, force_human) values ($1, 'Cliente', $2) returning id`,
    [ORG, command === "force_human"],
  );
  const contact = c[0]!.id;
  const origin = await createOrigemDeFollowup(pool, ORG, contact);
  if (command === "assumida") await assign(origin.conversation_id, PERSON, "claim");
  if (command === "rodizio") await assign(origin.conversation_id, PERSON, "routing");
  if (command === "silencio_5min") {

    await pool.query(
      `update conversations set bot_silenced_until = now() + interval '5 minutes' where organization_id = $1 and id = $2`,
      [ORG, origin.conversation_id],
    );
  }
  const { rows: v } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, $2) returning id`,
    [ORG, JSON.stringify(GRAPH)],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id, handoff_policy, send_when_assigned, trigger_config)
     values ($1, $2, 'active', $3, $4, $5, '{"kind":"manual"}'::jsonb) returning id`,
    [ORG, `Fluxo ${Math.random()}`, v[0]!.id, policy, sendWithOwner],
  );
  const { rows: e } = await pool.query<{ id: string }>(
    `insert into followup_enrollments
       (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, steps_taken, conversation_id, service_boundary)
     values ($1, $2, $3, $4, $5, 'active', now() + interval '1 hour', 3, $6, $7::jsonb) returning id`,
    [ORG, p[0]!.id, v[0]!.id, contact, IN, origin.conversation_id, JSON.stringify(origin)],
  );
  return { inscricao: e[0]!.id, conversa: origin.conversation_id, contato: contact };
}

async function enrollment(id: string) {
  const { rows } = await pool.query(
    `select status, outcome, cancel_reason, next_eval_at, completed_at from followup_enrollments where organization_id = $1 and id = $2`,
    [ORG, id],
  );
  return rows[0] as { status: string; outcome: string | null; cancel_reason: string | null; next_eval_at: Date | null; completed_at: Date | null };
}

async function events(id: string) {
  const { rows } = await pool.query<{ event_type: string; idempotency_key: string; payload: Record<string, unknown> }>(
    `select event_type, idempotency_key, payload from followup_enrollment_events where enrollment_id = $1 order by created_at`,
    [id],
  );
  return rows;
}

const ONEHOUR = 60 * 60 * 1000;

const apply = (s: { inscricao: string; contato: string }, now = new Date(), inValue = IN, stepOfText = true) =>
  aplicarPessoaNoComandoAoTurno(
    pool,
    { organizationId: ORG, enrollmentId: s.inscricao, nodeId: inValue, contactId: s.contato, passoDeTexto: stepOfText },
    now,
  );

async function withoutTrace(s: { inscricao: string }) {
  expect((await enrollment(s.inscricao)).status).toBe("active");
  expect(await events(s.inscricao)).toEqual([]);
}

describe("the flow handoff policy at shift time, with one person in charge", () => {
  it("⭐ assumed + pause: the step is postponed and the registration does NOT pause (nothing to resume later)", async () => {
    const s = await scenario("pause", "assumida");
    const now = new Date();
    expect(await apply(s, now)).toEqual({ kind: "adiada", ate: new Date(now.getTime() + ONEHOUR) });
    await withoutTrace(s);
  });

  it("⭐ assumed → Release: the person returned, the step continues", async () => {
    const s = await scenario("pause", "assumida");
    expect((await apply(s))?.kind).toBe("adiada");
    await assign(s.conversa, null, "release");
    expect(await apply(s), "Liberar devolve o comando à IA e o passo continuou barrado").toBeNull();
    await withoutTrace(s);
  });

  it("⭐ 5 min silence (screen response): delay until the end of the silence, and then continue", async () => {
    const s = await scenario("pause", "silencio_5min");
    const now = new Date();
    const r = await apply(s, now);
    expect(r?.kind).toBe("adiada");
    const until = (r as { ate: Date }).ate.getTime();
    expect(until).toBeGreaterThan(now.getTime());
    expect(until, "o adiamento passou do fim do silêncio").toBeLessThanOrEqual(now.getTime() + 5 * 60 * 1000 + 1000);
    await pool.query(`update conversations set bot_silenced_until = now() - interval '1 second' where id = $1`, [s.conversa]);
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
  });

  it("force_human: postpone by 1h ceiling", async () => {
    const s = await scenario("pause", "force_human");
    const now = new Date();
    expect(await apply(s, now)).toEqual({ kind: "adiada", ate: new Date(now.getTime() + ONEHOUR) });
    await withoutTrace(s);
  });

  it("assumed + cancel: registration ends as handoff, idempotent due to node occupancy", async () => {
    const s = await scenario("cancel", "assumida");
    expect(await apply(s)).toEqual({ kind: "cancelada" });
    expect(await apply(s)).toBeNull();
    const e = await enrollment(s.inscricao);
    expect(e).toMatchObject({ status: "cancelled", outcome: "handoff", cancel_reason: "pessoa_no_comando" });
    expect(e.completed_at).not.toBeNull();
    const ev = await events(s.inscricao);
    expect(ev.map((x) => x.event_type)).toEqual(["reactivity_handoff_cancel"]);
    expect(ev[0]!.idempotency_key).toBe(`pessoa_no_comando:${IN}:3`);
  });

  it("rotation assigns without shutting up the AI: the step follows, as the AI follows", async () => {
    const s = await scenario("pause", "rodizio");
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
  });

  it("allow policy: the flow continues, nothing changes", async () => {
    const s = await scenario("allow", "assumida");
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
  });

  it("control: no one in charge, nothing changes", async () => {
    const s = await scenario("cancel", "ninguem");
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
  });

  it("another node's shift does not affect the registration", async () => {
    const s = await scenario("cancel", "assumida");
    expect(await apply(s, new Date(), "outro-no")).toBeNull();
    await withoutTrace(s);
  });
});

describe("#3974 — the 'send even with assigned conversation' per-flow option", () => {
  it("RED literal: flow WITHOUT the option + conversation with owner → canceled by person_in_command", async () => {
    const s = await scenario("cancel", "assumida", false);
    expect(await apply(s)).toEqual({ kind: "cancelada" });
    expect(await enrollment(s.inscricao)).toMatchObject({
      status: "cancelled",
      outcome: "handoff",
      cancel_reason: "pessoa_no_comando",
    });
    expect((await events(s.inscricao)).map((x) => x.event_type)).toEqual(["reactivity_handoff_cancel"]);
  });

  it("GREEN: flow WITH the option + conversation with owner → the step FOLLOWS and nothing is recorded as canceled", async () => {
    const s = await scenario("cancel", "assumida", true);
    expect(await apply(s)).toBeNull();
    const e = await enrollment(s.inscricao);
    expect(e.status).toBe("active");
    expect(e.cancel_reason).toBeNull();
    expect(e.outcome).toBeNull();
    expect(e.completed_at).toBeNull();
    expect(await events(s.inscricao)).toEqual([]);

    expect(await isLeadInHandoff(pool, ORG, s.contato)).toBe(true);
  });

  it("option on + pause: the step FOLLOWS (does not postpone) — it is the same outcome as allow, without changing the policy", async () => {
    const s = await scenario("pause", "assumida", true);
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
    expect(await isLeadInHandoff(pool, ORG, s.contato)).toBe(true);
  });

  it("option on + force_human: CONTACT handoff continues to expire — policy still cancels", async () => {
    const s = await scenario("cancel", "force_human", true);
    expect(await apply(s)).toEqual({ kind: "cancelada" });
    expect(await enrollment(s.inscricao)).toMatchObject({
      status: "cancelled",
      cancel_reason: "pessoa_no_comando",
    });
    expect((await events(s.inscricao)).map((x) => x.event_type)).toEqual(["reactivity_handoff_cancel"]);
  });

  it("option on + 5 min silence WITHOUT owner: someone is typing now — postpones, does not release", async () => {
    const s = await scenario("pause", "silencio_5min", true);
    const now = new Date();
    const r = await apply(s, now);
    expect(r?.kind).toBe("adiada");
    expect((r as { ate: Date }).ate.getTime()).toBeLessThanOrEqual(now.getTime() + 5 * 60 * 1000 + 1000);
    await withoutTrace(s);
  });

  it("option on + conversation assigned by the rotation (without silence): continue, as already followed", async () => {
    const s = await scenario("cancel", "rodizio", true);
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
  });

  it("option on + no one in control: nothing changes", async () => {
    const s = await scenario("cancel", "ninguem", true);
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
  });

  it("option on + shift from another node: does not affect the registration", async () => {
    const s = await scenario("cancel", "assumida", true);
    expect(await apply(s, new Date(), "outro-no")).toBeNull();
    await withoutTrace(s);
  });

  it("option on + AI step + pause: postpones, as without the option — does not skip the step", async () => {
    const s = await scenario("pause", "assumida", true);
    const now = new Date();
    expect(await apply(s, now, IN, false)).toEqual({ kind: "adiada", ate: new Date(now.getTime() + ONEHOUR) });
    await withoutTrace(s);
  });

  it("option on + AI step + cancel: cancels by person_in_command, as without the option", async () => {
    const s = await scenario("cancel", "assumida", true);
    expect(await apply(s, new Date(), IN, false)).toEqual({ kind: "cancelada" });
    expect(await enrollment(s.inscricao)).toMatchObject({ status: "cancelled", cancel_reason: "pessoa_no_comando" });
  });

  it("option on + the person returned it (Release): continues, without needing the option", async () => {
    const s = await scenario("cancel", "assumida", true);
    await assign(s.conversa, null, "release");
    expect(await apply(s)).toBeNull();
    await withoutTrace(s);
    expect(await isLeadInHandoff(pool, ORG, s.contato)).toBe(false);
  });
});
