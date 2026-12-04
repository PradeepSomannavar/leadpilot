import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { SITUACOES_QUE_OCUPAM } from "@/lib/agenda/ocupados";
import { SITUACOES_DO_AGENDAMENTO } from "@/lib/agenda/tipos";
import { evaluateConditions } from "@/lib/automation/conditions";
import { TAG_DE_CLIENTE } from "@/lib/contacts/cliente";
import { funilDeEntrada, garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 5,
});
const db = pgComoSupabase(pool);

const ORG = "c11e0000-0000-4000-8000-000000000001";
const ORG_B = "c11e0000-0000-4000-8000-000000000002";
const ORG_C = "c11e0000-0000-4000-8000-000000000003";
const ORG_D = "c11e0000-0000-4000-8000-000000000004";
const ORG_E = "c11e0000-0000-4000-8000-000000000005";

const ORG_F = "c11e0000-0000-4000-8000-000000000006";

const ORG_G = "c11e0000-0000-4000-8000-000000000007";

const ORG_H = "c11e0000-0000-4000-8000-000000000008";

const ORG_I = "c11e0000-0000-4000-8000-000000000009";

const ADMIN = "c11e1111-0000-4000-8000-000000000001";
const AGENT = "c11e1111-0000-4000-8000-000000000002";
const ADMIN_B = "c11e1111-0000-4000-8000-000000000003";
const ADMIN_C = "c11e1111-0000-4000-8000-000000000004";
const ADMIN_D = "c11e1111-0000-4000-8000-000000000005";
const MANAGER_D = "c11e1111-0000-4000-8000-000000000006";
const AGENT_D = "c11e1111-0000-4000-8000-000000000007";
const VIEWER_D = "c11e1111-0000-4000-8000-000000000008";
const ADMIN_E = "c11e1111-0000-4000-8000-000000000009";

const SUPPORT_D = "c11e1111-0000-4000-8000-00000000000a";
const ADMIN_F = "c11e1111-0000-4000-8000-00000000000b";
const MANAGER = "c11e1111-0000-4000-8000-00000000000c";
const ADMIN_G = "c11e1111-0000-4000-8000-00000000000d";
const MANAGER_G = "c11e1111-0000-4000-8000-00000000000e";
const ADMIN_H = "c11e1111-0000-4000-8000-00000000000f";

const VIEWER = "c11e1111-0000-4000-8000-000000000010";
const ADMIN_I = "c11e1111-0000-4000-8000-000000000011";

const CONVERSATION = "c11e0000-0000-4000-8000-00000000c001";

const RPC = "select fn_definir_cliente_pela_agenda($1, $2) as r";

interface Result {
  ligado: boolean;
  mudou: boolean;
  ganharam_etiqueta: number;
  perderam_etiqueta: number;
  clientes: number;

  com_agendamento_que_nao_conta: number;
}

interface Options {
  aal?: "aal1" | "aal2";
  sessao?: string;

  papel?: "authenticated" | "service_role";
  semClaims?: boolean;
}

async function user<T extends pg.QueryResultRow>(
  uid: string | null,
  sql: string,
  params: unknown[],
  options: Options = {},
): Promise<pg.QueryResult<T>> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${options.papel ?? "authenticated"}`);
    if (!options.semClaims) {
      const claims =
        options.papel === "service_role"
          ? { role: "service_role" }
          : {
              ...(uid ? { sub: uid } : {}),
              role: "authenticated",
              aal: options.aal ?? "aal1",
              ...(options.sessao ? { session_id: options.sessao } : {}),
            };
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    }
    const r = await c.query<T>(sql, params);
    await c.query("commit");
    return r;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

async function call(uid: string, org: string, enabled: boolean, options?: Options): Promise<Result> {
  const r = await user<{ r: Result }>(uid, RPC, [org, enabled], options);
  return r.rows[0]!.r;
}

async function createContact(org: string, name: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source) values ($1, $2, 'whatsapp') returning id`,
    [org, name],
  );
  return rows[0]!.id;
}

async function mark(
  org: string,
  contact: string | null,
  start: string,
  status: "pending" | "confirmed" | "cancelled" = "confirmed",
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into calendar_appointments
       (organization_id, title, starts_at, ends_at, contact_id, status, cancelled_at)
     values ($1, 'Atendimento', $2::timestamptz, $2::timestamptz + interval '1 hour', $3, $4,
             case when $4 = 'cancelled' then now() end)
     returning id`,
    [org, start, contact, status],
  );
  return rows[0]!.id;
}

async function cancel(appointment: string): Promise<void> {
  await pool.query(
    "update calendar_appointments set status = 'cancelled', cancelled_at = now() where id = $1",
    [appointment],
  );
}

async function removesLabelHand(contact: string): Promise<void> {
  await pool.query("update contacts set tags = array_remove(tags, $2) where id = $1", [contact, TAG_DE_CLIENTE]);
}

async function byLabelHand(contact: string): Promise<void> {
  await pool.query("update contacts set tags = array_append(tags, $2) where id = $1", [contact, TAG_DE_CLIENTE]);
}


async function ownerOfLabel(contact: string): Promise<string | null> {
  const { rows } = await pool.query<{ d: string | null }>(
    "select client_tag_by_system as d from contacts where id = $1",
    [contact],
  );
  return rows[0]!.d;
}


async function link(appointment: string, contact: string): Promise<void> {
  await pool.query("update calendar_appointments set contact_id = $2 where id = $1", [appointment, contact]);
}


async function tryUser(uid: string, sql: string, params: unknown[]): Promise<string> {
  try {
    await user(uid, sql, params);
    return "passou";
  } catch (e) {
    const error = e as { code?: string; message?: string };
    return `${error.code}:${error.message}`;
  }
}

const JOIN = "select fn_mesclar_contatos($1, $2, $3::uuid[]) as r";

interface Join {
  repontado: Record<string, number>;
}

interface Row {
  first_service_at: Date | null;
  tags: string[];
  updated_at: Date;
}

async function readContact(id: string): Promise<Row> {
  const { rows } = await pool.query<Row>(
    "select first_service_at, tags, updated_at from contacts where id = $1",
    [id],
  );
  return rows[0]!;
}


async function snapshot(org: string): Promise<unknown[]> {
  const { rows } = await pool.query(
    `select id, first_service_at, tags, updated_at from contacts
      where organization_id = $1 order by id`,
    [org],
  );
  return rows;
}

async function eventsOfLabel(filter: { contato?: string; org?: string }): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n from event_log
      where event_type = 'contact.tag_added'
        and ($1::uuid is null or entity_id = $1::uuid)
        and ($2::uuid is null or organization_id = $2::uuid)`,
    [filter.contato ?? null, filter.org ?? null],
  );
  return rows[0]!.n;
}

async function crmOf(org: string): Promise<unknown> {
  const { rows } = await pool.query<{ crm: unknown }>(
    "select settings -> 'crm' as crm from organizations where id = $1",
    [org],
  );
  return rows[0]!.crm;
}

beforeAll(async () => {
  const users = [
    ADMIN, AGENT, ADMIN_B, ADMIN_C, ADMIN_D, MANAGER_D, AGENT_D, VIEWER_D, ADMIN_E, SUPPORT_D, ADMIN_F,
    MANAGER, ADMIN_G, MANAGER_G, ADMIN_H, VIEWER, ADMIN_I,
  ];
  for (const u of users) {
    await pool.query("insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing", [
      u,
      `${u}@cliente-pela-agenda.test`,
    ]);
  }
  for (const [org, slug] of [
    [ORG, "cliente-agenda-a"],
    [ORG_B, "cliente-agenda-b"],
    [ORG_C, "cliente-agenda-c"],
    [ORG_D, "cliente-agenda-d"],
    [ORG_E, "cliente-agenda-e"],
    [ORG_F, "cliente-agenda-f"],
    [ORG_G, "cliente-agenda-g"],
    [ORG_H, "cliente-agenda-h"],
    [ORG_I, "cliente-agenda-i"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Cliente LTDA', 'Cliente') on conflict (id) do nothing`,
      [org, slug],
    );
  }
  for (const [u, org, role] of [
    [ADMIN, ORG, "admin"],
    [AGENT, ORG, "agent"],
    [ADMIN_B, ORG_B, "admin"],
    [ADMIN_C, ORG_C, "admin"],
    [ADMIN_D, ORG_D, "admin"],
    [MANAGER_D, ORG_D, "manager"],
    [AGENT_D, ORG_D, "agent"],
    [VIEWER_D, ORG_D, "viewer"],
    [ADMIN_E, ORG_E, "admin"],
    [SUPPORT_D, ORG_D, "admin"],
    [ADMIN_F, ORG_F, "admin"],
    [MANAGER, ORG, "manager"],
    [ADMIN_G, ORG_G, "admin"],
    [MANAGER_G, ORG_G, "manager"],
    [ADMIN_H, ORG_H, "admin"],
    [VIEWER, ORG, "viewer"],
    [ADMIN_I, ORG_I, "admin"],
  ] as const) {
    await pool.query(
      `insert into user_organizations (user_id, organization_id, role, accepted_at)
       values ($1, $2, $3, now()) on conflict do nothing`,
      [u, org, role],
    );
  }



  await mark(ORG_B, await createContact(ORG_B, "Histórico da B"), "2024-01-10T10:00:00Z");
  await mark(ORG_D, await createContact(ORG_D, "Histórico da D 1"), "2024-02-10T10:00:00Z");
  await mark(ORG_D, await createContact(ORG_D, "Histórico da D 2"), "2024-03-10T10:00:00Z", "pending");

  const a = await call(ADMIN, ORG, true);
  expect(a.ligado, "a fixture da A precisa estar ligada").toBe(true);
});

afterAll(async () => {
  await pool.end();
});

describe("off — the default for every organization", () => {
  it("I1 · organization without the key: the marking does not change the date, label or issue", async () => {
    expect(await crmOf(ORG_B), "a B nasce sem settings.crm").toBeNull();
    const contact = await createContact(ORG_B, "Sem regra");
    const before = await readContact(contact);

    await mark(ORG_B, contact, "2026-03-12T14:00:00Z");

    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(after.updated_at.toISOString()).toBe(before.updated_at.toISOString());
    expect(await eventsOfLabel({ contato: contact })).toBe(0);
  });

  it("I13 · marking on B off while A is on: B remains untouched", async () => {


    expect(await crmOf(ORG)).toEqual({ cliente_pela_agenda: true });
    const contact = await createContact(ORG_B, "Vizinha da A");
    await mark(ORG_B, contact, "2026-04-01T10:00:00Z");
    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
  });
});

describe("on — the transition", () => {
  it("I2 · marking by an agent session: date, tag and ONE contact.tag_added that the automation sees", async () => {
    const contact = await createContact(ORG, "Joana");

    await user(
      AGENT,
      `insert into calendar_appointments (organization_id, title, starts_at, ends_at, contact_id)
       values ($1, 'Pela sessão', '2026-03-12T14:00:00Z', '2026-03-12T15:00:00Z', $2)`,
      [ORG, contact],
    );

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2026-03-12T14:00:00.000Z");
    expect(after.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);

    const { rows } = await pool.query<{
      entity_kind: string;
      payload: { added_tags: string[]; tags: string[]; service_origin?: { kind?: string } };
      metadata: Record<string, unknown>;
    }>(
      `select entity_kind, payload, metadata from event_log
        where event_type = 'contact.tag_added' and entity_id = $1`,
      [contact],
    );
    expect(rows, "exatamente um evento por virada").toHaveLength(1);
    const event = rows[0]!;
    expect(event.entity_kind).toBe(ENTIDADE_ESPERADA_POR_GATILHO["contact.tag_added"]);
    expect(event.payload.added_tags).toEqual([TAG_DE_CLIENTE]);
    expect(event.payload.tags).toContain(TAG_DE_CLIENTE);


    expect(event.payload.service_origin?.kind).toBe("command");
    expect(event.metadata.caused_by_rule, "o motor pula evento causado por regra").toBeUndefined();
    expect(
      evaluateConditions([{ field: "event.added_tags", op: "contains", value: TAG_DE_CLIENTE }], {
        event: event.payload,
      }),
      "a condição que o editor de regras monta para 'ganhou a tag cliente'",
    ).toBe(true);
  });

  it("I3 · later marking does not move or emit anything; previous moves the date backward without issuing", async () => {


    const contact = await createContact(ORG, "Marta");
    await mark(ORG, contact, "2025-03-12T14:00:00Z");
    const first = await readContact(contact);
    const events = await eventsOfLabel({ contato: contact });

    await mark(ORG, contact, "2025-09-01T10:00:00Z");
    const second = await readContact(contact);
    expect(second.first_service_at?.toISOString()).toBe("2025-03-12T14:00:00.000Z");
    expect(second.updated_at.toISOString()).toBe(first.updated_at.toISOString());
    expect(second.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);

    await mark(ORG, contact, "2021-01-05T09:00:00Z");
    const third = await readContact(contact);
    expect(third.first_service_at?.toISOString()).toBe("2021-01-05T09:00:00.000Z");
    expect(third.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);
    expect(await eventsOfLabel({ contato: contact })).toBe(events);
  });

  it("I3b · appointment for next month: 'Client since' is the day on which it was arranged, not the time", async () => {
    const contact = await createContact(ORG, "Marcou para o futuro");
    const { rows } = await pool.query<{ criado: Date; inicio: Date }>(
      `insert into calendar_appointments (organization_id, title, starts_at, ends_at, contact_id)
       values ($1, 'Futuro', now() + interval '30 days', now() + interval '30 days 1 hour', $2)
       returning created_at as criado, starts_at as inicio`,
      [ORG, contact],
    );
    const { criado: created, inicio: start } = rows[0]!;
    expect(start.getTime(), "controle: o horário é mesmo futuro").toBeGreaterThan(Date.now());

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe(created.toISOString());
    expect(after.first_service_at!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(after.tags).toContain(TAG_DE_CLIENTE);
  });

  it("I4 · contactless scheduling does not touch any contact", async () => {
    const contact = await createContact(ORG, "No one");
    await mark(ORG, null, "2026-05-01T12:00:00Z");
    expect((await readContact(contact)).first_service_at).toBeNull();
  });
});

describe("canceled and missing do not count", () => {
  it("I5 · the SQL ruler is the mirror of LIBERAM_O_HORARIO for all vocabulary status", async () => {
    for (const s of SITUACOES_DO_AGENDAMENTO) {
      const { rows } = await pool.query<{ conta: boolean }>(
        "select fn_situacao_conta_como_atendimento($1) as conta",
        [s],
      );
      expect(rows[0]!.conta, `status ${s}`).toBe(SITUACOES_QUE_OCUPAM.includes(s));
    }
  });

  it("I6 · appointments that are already canceled do not make customers", async () => {
    const contact = await createContact(ORG, "Desistiu antes");
    await mark(ORG, contact, "2026-06-01T10:00:00Z", "cancelled");
    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
  });

  it("I7 · canceling the only time returns the date to null and removes the label, with no new event", async () => {
    const contact = await createContact(ORG, "Cancelou");
    const ag = await mark(ORG, contact, "2026-06-02T10:00:00Z");
    expect((await readContact(contact)).tags).toContain(TAG_DE_CLIENTE);
    const events = await eventsOfLabel({ contato: contact });

    await cancel(ag);

    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact })).toBe(events);
  });

  it("I8 · marking ABSENCE at the only time (past, by the person answering) has the same effect", async () => {
    const contact = await createContact(ORG, "No-show");
    const ag = await mark(ORG, contact, "2025-01-10T10:00:00Z");
    expect((await readContact(contact)).first_service_at).not.toBeNull();


    await user(AGENT, "update calendar_appointments set status = 'no_show' where id = $1", [ag]);

    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
  });

  it("I9 · two times: canceling the first moves the date to the second and keeps the label", async () => {
    const contact = await createContact(ORG, "Remarcou");
    const first = await mark(ORG, contact, "2026-07-01T10:00:00Z");
    await mark(ORG, contact, "2026-08-01T10:00:00Z");

    await cancel(first);

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2026-08-01T10:00:00.000Z");
    expect(after.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);
  });

  it("I7b · delete time via an agent session: the previous one moves the date, the last one removes the label, no event", async () => {


    const contact = await createContact(ORG, "Apagaram os horários");
    const first = await mark(ORG, contact, "2025-04-01T10:00:00Z");
    const second = await mark(ORG, contact, "2025-05-01T10:00:00Z");
    const events = await eventsOfLabel({ contato: contact });
    expect(events, "controle: a primeira marcação emitiu").toBe(1);

    const clear = (id: string) =>
      user(AGENT, "delete from calendar_appointments where id = $1 and organization_id = $2", [id, ORG]);

    expect((await clear(first)).rowCount, "a policy deixa o agent apagar").toBe(1);
    const mid = await readContact(contact);
    expect(mid.first_service_at?.toISOString()).toBe("2025-05-01T10:00:00.000Z");
    expect(mid.tags).toContain(TAG_DE_CLIENTE);

    expect((await clear(second)).rowCount).toBe(1);
    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact })).toBe(events);
  });
});

describe("hand drawn etiquette is respected", () => {
  it("I10 · new marking (including PREVIOUS, which changes the date) does not return the label or issue", async () => {
    const contact = await createContact(ORG, "Não quer etiqueta");
    await mark(ORG, contact, "2026-03-12T14:00:00Z");
    await pool.query("update contacts set tags = array_remove(tags, $2) where id = $1", [
      contact,
      TAG_DE_CLIENTE,
    ]);
    const events = await eventsOfLabel({ contato: contact });

    await mark(ORG, contact, "2026-05-12T14:00:00Z");
    await mark(ORG, contact, "2025-12-01T14:00:00Z");

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2025-12-01T14:00:00.000Z");
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact })).toBe(events);
  });

  it("I10c · label placed by hand BEFORE marking: survives cancellation, and does not issue", async () => {


    const contact = await createContact(ORG, "Cliente de antes da regra");
    await pool.query("update contacts set tags = array['cliente','vip'] where id = $1", [contact]);

    const ag = await mark(ORG, contact, "2025-10-01T10:00:00Z");
    const booked = await readContact(contact);
    expect(booked.first_service_at?.toISOString()).toBe("2025-10-01T10:00:00.000Z");
    expect(booked.tags).toEqual(["cliente", "vip"]);

    await cancel(ag);

    const after = await readContact(contact);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).toEqual(["cliente", "vip"]);
    expect(await eventsOfLabel({ contato: contact })).toBe(0);
  });
  it("I34 · the label that the team REPLACES on hand: the system does not remove it on the next cancellation", async () => {
    const contact = await createContact(ORG, "Repôs à mão");
    const time = await mark(ORG, contact, "2026-06-01T10:00:00Z");
    expect((await readContact(contact)).tags).toContain(TAG_DE_CLIENTE);
    expect(await ownerOfLabel(contact)).toBe("added");

    await removesLabelHand(contact);
    expect(await ownerOfLabel(contact), "tirar à mão passa a etiqueta para a equipe NA HORA").toBeNull();
    await byLabelHand(contact);
    expect(await ownerOfLabel(contact), "repor à mão também é da equipe").toBeNull();

    await cancel(time);

    const after = await readContact(contact);
    expect(after.first_service_at, "a data é do sistema, e ela volta a null").toBeNull();
    expect(after.tags, "a etiqueta é da equipe: o sistema não a tira").toContain(TAG_DE_CLIENTE);
  });

  it("I34b · control: without the team in the middle, the system TAKES away the tag that belongs to them", async () => {


    const contact = await createContact(ORG, "Só o sistema");
    const time = await mark(ORG, contact, "2026-06-02T10:00:00Z");
    expect(await ownerOfLabel(contact)).toBe("added");
    await cancel(time);
    const after = await readContact(contact);
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(await ownerOfLabel(contact)).toBe("removed");
  });
});

describe("the event comes out ONCE per contact", () => {
  it("I29 · pending order that expires and is redone: the tag returns, and the event continues to be a", async () => {
    const contact = await createContact(ORG, "Pediu duas vezes");
    const request = await mark(ORG, contact, "2025-06-10T10:00:00Z", "pending");
    expect((await readContact(contact)).tags).toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact }), "controle: a primeira virada emite").toBe(1);

    await pool.query(
      `update calendar_appointments
          set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Pedido expirado'
        where id = $1`,
      [request],
    );
    const expired = await readContact(contact);
    expect(expired.first_service_at).toBeNull();
    expect(expired.tags, "a etiqueta que o sistema pôs sai").not.toContain(TAG_DE_CLIENTE);

    await mark(ORG, contact, "2025-06-20T10:00:00Z", "pending");

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2025-06-20T10:00:00.000Z");
    expect(after.tags, "voltou a ser cliente: a etiqueta volta").toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact }), "cancelar e marcar de novo = 1 evento no total").toBe(1);
  });

  it("I30 · the team removed the tag; the schedule was canceled and redone: the label does not return, and nothing is output", async () => {
    const contact = await createContact(ORG, "Não quer etiqueta nunca");
    const request = await mark(ORG, contact, "2025-07-10T10:00:00Z", "pending");
    expect(await eventsOfLabel({ contato: contact })).toBe(1);
    await removesLabelHand(contact);

    await cancel(request);
    await mark(ORG, contact, "2025-07-20T10:00:00Z");

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2025-07-20T10:00:00.000Z");
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact })).toBe(1);
  });

  it("I31 · join the new duplicate with the 2023 client: the winner becomes a client, and no one wins the event", async () => {
    const old = await createContact(ORG, "Lúcia de 2023");
    await mark(ORG, old, "2023-05-01T10:00:00Z");
    expect((await readContact(old)).tags).toContain(TAG_DE_CLIENTE);
    const newValue = await createContact(ORG, "Lúcia duplicada");
    const eventsOfOrg = await eventsOfLabel({ org: ORG });

    const { rows } = await user<{ r: Join }>(MANAGER, JOIN, [ORG, newValue, [old]]);

    expect(rows[0]!.r.repontado["calendar_appointments.contact_id"], "controle: o horário foi repontado").toBe(1);
    const vencedora = await readContact(newValue);
    expect(vencedora.first_service_at?.toISOString()).toBe("2023-05-01T10:00:00.000Z");
    expect(vencedora.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);
    expect(await eventsOfLabel({ contato: newValue })).toBe(0);
    expect(await eventsOfLabel({ org: ORG })).toBe(eventsOfOrg);
  });
  it("I35 · time that is born WITHOUT contact and is linked later: the first link issues", async () => {
    const contact = await createContact(ORG, "Vinculado depois");
    const time = await mark(ORG, null, "2026-06-05T10:00:00Z");
    expect(await eventsOfLabel({ contato: contact })).toBe(0);
    expect((await readContact(contact)).first_service_at, "sem contato, nada acontece").toBeNull();

    await link(time, contact);

    const after = await readContact(contact);
    expect(after.first_service_at).not.toBeNull();
    expect(after.tags).toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ contato: contact }), "o primeiro vínculo emite").toBe(1);


    await cancel(time);
    await mark(ORG, contact, "2026-06-06T10:00:00Z");
    expect(await eventsOfLabel({ contato: contact })).toBe(1);
  });
});

describe("LGPD e tenancy", () => {
  it("I11 · anonymized contact is not re-tagged or issued, and the date survives", async () => {
    const contact = await createContact(ORG, "Apagada");
    await mark(ORG, contact, "2026-03-12T14:00:00Z");
    await pool.query(
      "update contacts set is_anonymized = true, anonymized_at = now(), tags = '{}'::text[] where id = $1",
      [contact],
    );
    const events = await eventsOfLabel({ contato: contact });

    await mark(ORG, contact, "2020-07-01T09:00:00Z");

    const after = await readContact(contact);
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
    expect(after.first_service_at?.toISOString()).toBe("2026-03-12T14:00:00.000Z");
    expect(await eventsOfLabel({ contato: contact })).toBe(events);
  });

  it("I12 · A's scheduling with B's contact does not touch B's contact", async () => {
    const inOther = await createContact(ORG_B, "Alheia");


    await mark(ORG, inOther, "2026-06-01T12:00:00Z").catch(() => undefined);
    const after = await readContact(inOther);
    expect(after.first_service_at).toBeNull();
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
  });

  it("I39 · RECALCULO refuses contact from another organization — and it is not the constraint that does so", async () => {
    const ofB = await createContact(ORG_B, "Contato da B, alvo da A");
    const before = await readContact(ofB);

    const { rows } = await pool.query<{ r: string }>(
      "select fn_recalcular_cliente_do_contato($1, $2, true) as r",
      [ORG, ofB],
    );

    expect(rows[0]!.r, "a A pedindo o recálculo de um contato da B").toBe("ignorado");
    const after = await readContact(ofB);
    expect(after.first_service_at).toBeNull();
    expect(after.updated_at.toISOString(), "nem `updated_at` se move").toBe(
      before.updated_at.toISOString(),
    );



    await mark(ORG_B, ofB, "2026-09-01T10:00:00Z");
    expect((await readContact(ofB)).first_service_at, "a B está desligada: o trigger não faz nada").toBeNull();
    const right = await pool.query<{ r: string }>(
      "select fn_recalcular_cliente_do_contato($1, $2, false) as r",
      [ORG_B, ofB],
    );
    expect(right.rows[0]!.r).toBe("etiquetado");
    expect((await readContact(ofB)).tags).toContain(TAG_DE_CLIENTE);
  });
});

describe("calling sorts the history of ONLY the calling organization", () => {

  const c: Record<string, string> = {};

  it("I14 · to C league: 3 with time that counts wins; canceled and left without a schedule; B and D untouched; zero event", async () => {
    c.confirmado = await createContact(ORG_C, "C confirmado");
    c.pendente = await createContact(ORG_C, "C pendente");
    c.dois = await createContact(ORG_C, "C dois horários");
    c.soCancelado = await createContact(ORG_C, "C só cancelado");
    c.semHorario = await createContact(ORG_C, "C sem horário");
    await mark(ORG_C, c.confirmado, "2023-05-01T10:00:00Z");
    await mark(ORG_C, c.pendente, "2023-06-01T10:00:00Z", "pending");
    await mark(ORG_C, c.dois, "2023-07-01T10:00:00Z", "cancelled");
    await mark(ORG_C, c.dois, "2023-08-01T10:00:00Z");
    await mark(ORG_C, c.soCancelado, "2023-09-01T10:00:00Z", "cancelled");

    const bBefore = await snapshot(ORG_B);
    const dBefore = await snapshot(ORG_D);
    const eventsC = await eventsOfLabel({ org: ORG_C });

    const r = await call(ADMIN_C, ORG_C, true);

    expect(r).toEqual({
      ligado: true,
      mudou: true,
      ganharam_etiqueta: 3,
      perderam_etiqueta: 0,
      clientes: 3,
      com_agendamento_que_nao_conta: 1,
    });
    expect(await crmOf(ORG_C)).toEqual({ cliente_pela_agenda: true });
    for (const [id, date] of [
      [c.confirmado, "2023-05-01T10:00:00.000Z"],
      [c.pendente, "2023-06-01T10:00:00.000Z"],
      [c.dois, "2023-08-01T10:00:00.000Z"],
    ] as const) {
      const row = await readContact(id);
      expect(row.first_service_at?.toISOString()).toBe(date);
      expect(row.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);
    }
    for (const id of [c.soCancelado, c.semHorario]) {
      const row = await readContact(id);
      expect(row.first_service_at).toBeNull();
      expect(row.tags).not.toContain(TAG_DE_CLIENTE);
    }
    expect(await snapshot(ORG_B), "a B não liga nada").toEqual(bBefore);
    expect(await snapshot(ORG_D), "a D não liga nada").toEqual(dBefore);


    expect(await eventsOfLabel({ org: ORG_C })).toBe(eventsC);
  });

  it("I15 · call again: changed=false, no one wins, no updated_at moves", async () => {
    const before = await snapshot(ORG_C);
    const r = await call(ADMIN_C, ORG_C, true);
    expect(r).toMatchObject({ ligado: true, mudou: false, ganharam_etiqueta: 0, perderam_etiqueta: 0 });
    expect(await snapshot(ORG_C)).toEqual(before);
  });

  it("I16 · switching off does not change contact; what happens offline does not apply; reconnect recalculates", async () => {
    const before = await snapshot(ORG_C);
    const turnedoff = await call(ADMIN_C, ORG_C, false);
    expect(turnedoff).toMatchObject({ ligado: false, mudou: true, ganharam_etiqueta: 0, perderam_etiqueta: 0 });
    expect(await crmOf(ORG_C)).toEqual({ cliente_pela_agenda: false });
    expect(await snapshot(ORG_C), "desligar não toca contato").toEqual(before);


    const { rows } = await pool.query<{ id: string }>(
      "select id from calendar_appointments where contact_id = $1",
      [c.confirmado],
    );
    for (const { id } of rows) await cancel(id);
    const newValueLocal = await createContact(ORG_C, "C marcou desligada");
    await mark(ORG_C, newValueLocal, "2026-01-15T10:00:00Z");

    const confirmedDisabled = await readContact(c.confirmado!);
    expect(confirmedDisabled.first_service_at?.toISOString(), "desligada, a data fica congelada").toBe(
      "2023-05-01T10:00:00.000Z",
    );
    expect(confirmedDisabled.tags).toContain(TAG_DE_CLIENTE);
    expect((await readContact(newValueLocal)).first_service_at).toBeNull();

    const reconnected = await call(ADMIN_C, ORG_C, true);
    expect(reconnected).toMatchObject({ ligado: true, mudou: true, ganharam_etiqueta: 1, perderam_etiqueta: 1 });

    const lost = await readContact(c.confirmado!);
    expect(lost.first_service_at).toBeNull();
    expect(lost.tags).not.toContain(TAG_DE_CLIENTE);
    const won = await readContact(newValueLocal);
    expect(won.first_service_at?.toISOString()).toBe("2026-01-15T10:00:00.000Z");
    expect(won.tags).toContain(TAG_DE_CLIENTE);
  });

  it("I38 · schedule that only has cancellation: the three numbers are reset, and the FOURTH is 1", async () => {
    const contact = await createContact(ORG_I, "Só cancelou");
    await mark(ORG_I, contact, "2026-08-01T10:00:00Z", "cancelled");

    const r = await call(ADMIN_I, ORG_I, true);

    expect(r).toEqual({
      ligado: true,
      mudou: true,
      ganharam_etiqueta: 0,
      perderam_etiqueta: 0,
      clientes: 0,
      com_agendamento_que_nao_conta: 1,
    });

    const row = await readContact(contact);
    expect(row.first_service_at).toBeNull();
    expect(row.tags).not.toContain(TAG_DE_CLIENTE);



    await mark(ORG_I, contact, "2026-08-02T10:00:00Z");
    const reconnected = await call(ADMIN_I, ORG_I, false);
    expect(reconnected.com_agendamento_que_nao_conta, "desligar não recalcula, mas conta o AGORA").toBe(0);
  });

  it("I10b · on C: labeled, removed by hand, disconnected and reconnected — label does not return", async () => {
    const contact = await createContact(ORG_C, "C tirou a etiqueta");
    await mark(ORG_C, contact, "2026-02-01T10:00:00Z");
    expect((await readContact(contact)).tags).toContain(TAG_DE_CLIENTE);
    await pool.query("update contacts set tags = array_remove(tags, $2) where id = $1", [
      contact,
      TAG_DE_CLIENTE,
    ]);

    await call(ADMIN_C, ORG_C, false);
    await call(ADMIN_C, ORG_C, true);

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2026-02-01T10:00:00.000Z");
    expect(after.tags).not.toContain(TAG_DE_CLIENTE);
  });
});

describe("who can call", () => {
  it("I17 · manager, agent and viewer of D: 42501, settings.crm missing and contacts the same", async () => {
    const before = await snapshot(ORG_D);
    for (const who of [MANAGER_D, AGENT_D, VIEWER_D]) {
      await expect(call(who, ORG_D, true), `papel ${who}`).rejects.toMatchObject({ code: "42501" });
    }
    expect(await crmOf(ORG_D)).toBeNull();
    expect(await snapshot(ORG_D)).toEqual(before);
  });

  it("I18 · admin from ANOTHER organization (B) calling D: 42501 and nothing changes", async () => {
    const before = { crm: await crmOf(ORG_D), contatos: await snapshot(ORG_D) };
    await expect(call(ADMIN_B, ORG_D, true)).rejects.toMatchObject({ code: "42501" });
    expect({ crm: await crmOf(ORG_D), contatos: await snapshot(ORG_D) }).toEqual(before);
  });

  it("I19 · no session: authenticated without sub and service_role — 42501", async () => {
    const before = await crmOf(ORG_D);
    await expect(
      user(null, RPC, [ORG_D, true], { semClaims: true }),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(user(null, RPC, [ORG_D, true])).rejects.toMatchObject({ code: "42501" });
    await expect(
      user(null, RPC, [ORG_D, true], { papel: "service_role" }),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await crmOf(ORG_D)).toEqual(before);
  });

  it("I20 · admin with verified TOTP factor: aal1 declines for MFA, aal2 calls", async () => {
    const factor = randomUUID();
    await pool.query(
      "insert into auth.mfa_factors (id, user_id, status, factor_type) values ($1, $2, 'verified', 'totp')",
      [factor, ADMIN_E],
    );
    try {
      await expect(call(ADMIN_E, ORG_E, true, { aal: "aal1" })).rejects.toMatchObject({
        code: "42501",
        message: "cliente_pela_agenda_mfa_required",
      });
      expect(await crmOf(ORG_E)).toBeNull();
      const r = await call(ADMIN_E, ORG_E, true, { aal: "aal2" });
      expect(r).toMatchObject({ ligado: true, mudou: true });
    } finally {
      await pool.query("delete from auth.mfa_factors where id = $1", [factor]);
    }
  });

  it("I21 · support at D: read-only refuses, and session expired refuses even though you are an admin at D", async () => {
    const session = randomUUID();
    const support = randomUUID();
    await pool.query("insert into auth.sessions (id, user_id, aal) values ($1, $2, 'aal1')", [
      session,
      SUPPORT_D,
    ]);
    await pool.query(
      `insert into platform_admins (user_id, granted_by, scope, mfa_required, reason)
       values ($1, $1, 'full', false, 'Invariante cliente pela agenda')`,
      [SUPPORT_D],
    );
    await pool.query(
      `insert into platform_support_sessions
         (id, organization_id, actor_user_id, auth_session_id, access_mode, expires_at)
       values ($1, $2, $3, $4, 'support_readonly', now() + interval '30 minutes')`,
      [support, ORG_D, SUPPORT_D, session],
    );
    const before = { crm: await crmOf(ORG_D), contatos: await snapshot(ORG_D) };
    try {
      await expect(call(SUPPORT_D, ORG_D, true, { sessao: session })).rejects.toMatchObject({ code: "42501" });



      await pool.query(
        "update platform_support_sessions set access_mode = 'full', expires_at = now() - interval '1 second' where id = $1",
        [support],
      );
      await expect(call(SUPPORT_D, ORG_D, true, { sessao: session })).rejects.toMatchObject({ code: "42501" });

      expect({ crm: await crmOf(ORG_D), contatos: await snapshot(ORG_D) }).toEqual(before);
    } finally {
      await pool.query("delete from platform_support_sessions where id = $1", [support]);
      await pool.query("delete from platform_admins where user_id = $1", [SUPPORT_D]);
      await pool.query("delete from auth.sessions where id = $1", [session]);
    }
  });

  it("I21b · peer control: D admin, unsupported, calls", async () => {
    const r = await call(ADMIN_D, ORG_D, true);
    expect(r).toMatchObject({ ligado: true, mudou: true, ganharam_etiqueta: 2 });
  });
});

describe("the three columns are from the system", () => {
  const THREE = [
    ["first_service_at", "update contacts set first_service_at = $2::timestamptz where id = $1", "2019-01-01T00:00:00Z"],
    ["client_recognized_at", "update contacts set client_recognized_at = $2::timestamptz where id = $1", "2019-01-01T00:00:00Z"],
    ["client_tag_by_system", "update contacts set client_tag_by_system = $2 where id = $1", "removed"],
  ] as const;

  it("I36 · viewer, agent and admin of OWN organization: 42501 in all three, and the value does not change", async () => {
    const contact = await createContact(ORG, "Não me forje a data");
    await mark(ORG, contact, "2026-07-01T10:00:00Z");
    const before = await readContact(contact);
    const owner = await ownerOfLabel(contact);
    expect(owner, "a fixture precisa ter a etiqueta do SISTEMA").toBe("added");

    for (const [column, sql, forged] of THREE) {
      for (const [who, uid] of [
        ["viewer", VIEWER],
        ["agent", AGENT],
        ["admin", ADMIN],
      ] as const) {
        const r = await tryUser(uid, sql, [contact, forged]);
        expect(r, `${who} gravou ${column}`).toBe("42501:colunas_de_cliente_sao_do_sistema");
      }
    }

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe(before.first_service_at?.toISOString());
    expect(await ownerOfLabel(contact)).toBe(owner);

    expect(
      await tryUser(VIEWER, "update contacts set display_name = $2 where id = $1", [
        contact,
        "renomeado pelo viewer",
      ]),
    ).toBe("passou");
    expect((await readContact(contact)).tags, "e a etiqueta segue lá").toContain(TAG_DE_CLIENTE);
  });

  it("I37 · the trigger and the service role continue recording the three", async () => {
    const contact = await createContact(ORG, "O sistema grava");
    const r = await tryUser(
      AGENT,
      `insert into calendar_appointments (organization_id, title, starts_at, ends_at, contact_id, status)
       values ($1, 'Pela sessão', $2::timestamptz, $2::timestamptz + interval '1 hour', $3, 'confirmed')`,
      [ORG, "2026-07-05T10:00:00Z", contact],
    );
    expect(r, "marcar horário pela SESSÃO não pode esbarrar na guarda").toBe("passou");
    const row = await readContact(contact);
    expect(row.first_service_at, "e o trigger gravou a coluna").not.toBeNull();
    expect(await ownerOfLabel(contact)).toBe("added");



    await pool.query("update contacts set client_recognized_at = now() where id = $1", [contact]);
  });
});

describe("the customer funnel", () => {
  it("I22 · the brand is exclusive per organization, and independent between organizations", async () => {
    const markPipeline = (org: string, slug: string) =>
      pool.query(
        `insert into crm_pipelines (organization_id, name, slug, position, is_client_pipeline)
         values ($1, 'Clientes', $2, 9000, true)`,
        [org, slug],
      );

    await markPipeline(ORG, "clientes-a");
    await expect(markPipeline(ORG, "clientes-a2")).rejects.toMatchObject({ code: "23505" });
    await expect(markPipeline(ORG_B, "clientes-b")).resolves.toBeDefined();
  });

  it("I23 · The connection: the lead from someone who is already a customer is born in the customer funnel", async () => {
    const { rows } = await pool.query<{ id: string }>(
      "select id from crm_pipelines where organization_id = $1 and is_client_pipeline",
      [ORG],
    );
    const pipelineOfCustomers = rows[0]!.id;
    await pool.query(
      `insert into crm_stages (organization_id, pipeline_id, name, slug, position)
       values ($1, $2, 'Voltou a falar', 'voltou-a-falar', 1000)`,
      [ORG, pipelineOfCustomers],
    );

    const contact = await createContact(ORG, "Antiga");
    await mark(ORG, contact, "2024-02-02T10:00:00Z");

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Antiga",
    });

    expect(r.criado, `esperava criar, veio ${JSON.stringify(r)}`).toBe(true);
    if (!r.criado) return;
    expect(r.pipelineId).toBe(pipelineOfCustomers);
  });

  it("I24 · B off: contact WITH frozen date and marked customer funnel is born in the default", async () => {


    const { rows } = await pool.query<{ id: string }>(
      "select id from crm_pipelines where organization_id = $1 and is_client_pipeline",
      [ORG_B],
    );
    const pipelineOfCustomers = rows[0]!.id;
    await pool.query(
      `insert into crm_stages (organization_id, pipeline_id, name, slug, position)
       values ($1, $2, 'Voltou', 'voltou-b', 1000)`,
      [ORG_B, pipelineOfCustomers],
    );
    const contact = await createContact(ORG_B, "Congelada");
    await pool.query("update contacts set first_service_at = '2022-01-01T10:00:00Z' where id = $1", [contact]);

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_B,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Congelada",
    });

    expect(r.criado, `esperava criar, veio ${JSON.stringify(r)}`).toBe(true);
    if (!r.criado) return;
    const defaultValue = await funilDeEntrada(db, ORG_B);
    if ("erro" in defaultValue) throw new Error(`a B precisa de funil padrão: ${defaultValue.erro}`);
    expect(r.pipelineId).toBe(defaultValue.pipelineId);
    expect(r.pipelineId).not.toBe(pipelineOfCustomers);
  });

  it("I25 · anyone who is NOT a customer remains in the entry funnel, even though there is a customer funnel", async () => {
    const contact = await createContact(ORG, "New");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "New",
    });

    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const defaultValue = await funilDeEntrada(db, ORG);
    expect("erro" in defaultValue).toBe(false);
    if ("erro" in defaultValue) return;
    expect(r.pipelineId).toBe(defaultValue.pipelineId);
  });

  it("I26 · customer funnel WITHOUT a usable step falls into the standard — the lead is born anyway", async () => {
    const withoutStageOpen = randomUUID();
    await pool.query("update crm_pipelines set is_client_pipeline = false where organization_id = $1", [ORG]);
    await pool.query(
      `insert into crm_pipelines (id, organization_id, name, slug, position, is_client_pipeline)
       values ($1, $2, 'Clientes sem etapa', 'clientes-sem-etapa', 9100, true)`,
      [withoutStageOpen, ORG],
    );
    await pool.query(
      `insert into crm_stages (organization_id, pipeline_id, name, slug, position, is_won)
       values ($1, $2, 'Ganho', 'ganho-clientes-a', 1000, true)`,
      [ORG, withoutStageOpen],
    );

    const destination = await funilDeEntrada(db, ORG, true);
    expect("erro" in destination, `esperava destino, veio ${JSON.stringify(destination)}`).toBe(false);
    if ("erro" in destination) return;
    expect(destination.pipelineId).not.toBe(withoutStageOpen);
  });
});

describe("as corridas", () => {

  async function waitLock(pid: number, owner: number, finished: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !finished(); i++) {
      const { rows } = await pool.query<{ bloqueada: boolean }>(
        "select $2::int = any(pg_blocking_pids($1::int)) as bloqueada",
        [pid, owner],
      );
      if (rows[0]!.bloqueada) return;
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  it("I27 · two times of the same contact changing at the same time: the EARLIEST date remains, not the last one to record", async () => {
    const contact = await createContact(ORG, "Corrida de remarcação");
    const early = await mark(ORG, contact, "2025-01-01T15:00:00Z");
    const tarde = await mark(ORG, contact, "2025-01-01T16:00:00Z");
    expect((await readContact(contact)).first_service_at?.toISOString()).toBe("2025-01-01T15:00:00.000Z");

    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query("begin");

      await a.query(
        "update calendar_appointments set starts_at = '2025-01-01T09:00:00Z', ends_at = '2025-01-01T10:00:00Z' where id = $1",
        [tarde],
      );
      const pidLocal = (await a.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
      const pidB = (await b.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;

      await b.query("begin");
      let finished = false;

      const secondLocal = b
        .query(
          "update calendar_appointments set starts_at = '2025-01-01T17:00:00Z', ends_at = '2025-01-01T18:00:00Z' where id = $1",
          [early],
        )
        .finally(() => {
          finished = true;
        });
      await waitLock(pidB, pidLocal, () => finished);

      await a.query("commit");
      await secondLocal;
      await b.query("commit");
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
    }

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2025-01-01T09:00:00.000Z");
    expect(after.tags.filter((t) => t === TAG_DE_CLIENTE)).toHaveLength(1);
  });

  it("I28 · turn on the rule while an appointment is being scheduled: the contact is not left out", async () => {
    const contact = await createContact(ORG_F, "Marcou enquanto ligavam");
    const a = await pool.connect();
    const b = await pool.connect();
    let result: Result | null = null;
    try {
      await a.query("begin");
      await a.query(
        `insert into calendar_appointments (organization_id, title, starts_at, ends_at, contact_id)
         values ($1, 'Em voo', '2025-11-01T09:00:00Z', '2025-11-01T10:00:00Z', $2)`,
        [ORG_F, contact],
      );
      const pidLocal = (await a.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
      const pidB = (await b.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;

      await b.query("begin");
      await b.query("set local role authenticated");
      await b.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: ADMIN_F, role: "authenticated", aal: "aal1" }),
      ]);
      let finished = false;
      const callLocal = b.query<{ r: Result }>(RPC, [ORG_F, true]).finally(() => {
        finished = true;
      });
      await waitLock(pidB, pidLocal, () => finished);

      await a.query("commit");
      result = (await callLocal).rows[0]!.r;
      await b.query("commit");
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
    }

    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2025-11-01T09:00:00.000Z");
    expect(after.tags).toContain(TAG_DE_CLIENTE);
    expect(result).toMatchObject({ ligado: true, mudou: true, ganharam_etiqueta: 1 });
  });


  async function sessionOpen(uid: string): Promise<{ conexao: pg.PoolClient; pid: number }> {
    const connection = await pool.connect();
    await connection.query("begin");
    await connection.query("set local role authenticated");
    await connection.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: uid, role: "authenticated", aal: "aal1" }),
    ]);
    const pid = (await connection.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
    return { conexao: connection, pid };
  }

  const LOCK_OF_ORGANIZATION = "select pg_advisory_xact_lock(hashtextextended($1::text, 262))";

  function inVoo<T>(query: Promise<T>): { desfecho: () => Promise<T>; terminou: () => boolean } {
    let end = false;
    const capturado = query.then(
      (value) => ({ ok: true as const, valor: value }),
      (error: unknown) => ({ ok: false as const, erro: error }),
    );
    capturado.finally(() => {
      end = true;
    });
    return {


      desfecho: async () => {
        const d = await capturado;
        if (!d.ok) throw d.erro;
        return d.valor;
      },
      terminou: () => end,
    };
  }

  it("I32 · turn on the rule while a contact junction is in flight: both end, and the winner becomes a customer", async () => {
    const old = await createContact(ORG_G, "G antiga");
    await mark(ORG_G, old, "2023-03-01T10:00:00Z");
    const newValue = await createContact(ORG_G, "G duplicada");

    const r = await sessionOpen(ADMIN_G);
    const m = await sessionOpen(MANAGER_G);
    let result: Result | null = null;
    let join: Join | null = null;
    try {
      await r.conexao.query(LOCK_OF_ORGANIZATION, [ORG_G]);
      const joining = inVoo(m.conexao.query<{ r: Join }>(JOIN, [ORG_G, newValue, [old]]));
      await waitLock(m.pid, r.pid, joining.terminou);

      result = (await r.conexao.query<{ r: Result }>(RPC, [ORG_G, true])).rows[0]!.r;
      await r.conexao.query("commit");
      join = (await joining.desfecho()).rows[0]!.r;
      await m.conexao.query("commit");
    } finally {
      for (const s of [r, m]) {
        await s.conexao.query("rollback").catch(() => undefined);
        s.conexao.release();
      }
    }

    expect(result).toMatchObject({ ligado: true, mudou: true, ganharam_etiqueta: 1 });
    expect(join?.repontado["calendar_appointments.contact_id"]).toBe(1);
    const vencedora = await readContact(newValue);
    expect(vencedora.first_service_at?.toISOString()).toBe("2023-03-01T10:00:00.000Z");
    expect(vencedora.tags).toContain(TAG_DE_CLIENTE);
    expect(await eventsOfLabel({ org: ORG_G })).toBe(0);
  });

  it("I33 · turn on the rule while a new time is waiting for it: the call reaches the contact that the FK has already blocked", async () => {
    const contact = await createContact(ORG_H, "H já tinha horário");
    await mark(ORG_H, contact, "2024-01-10T10:00:00Z");

    const r = await sessionOpen(ADMIN_H);
    const i = await pool.connect();
    let result: Result | null = null;
    try {
      await r.conexao.query(LOCK_OF_ORGANIZATION, [ORG_H]);
      await i.query("begin");
      const pidI = (await i.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
      const inserindo = inVoo(
        i.query(
          `insert into calendar_appointments (organization_id, title, starts_at, ends_at, contact_id)
           values ($1, 'Segundo horário', '2024-06-10T10:00:00Z', '2024-06-10T11:00:00Z', $2)`,
          [ORG_H, contact],
        ),
      );
      await waitLock(pidI, r.pid, inserindo.terminou);

      result = (await r.conexao.query<{ r: Result }>(RPC, [ORG_H, true])).rows[0]!.r;
      await r.conexao.query("commit");
      await inserindo.desfecho();
      await i.query("commit");
    } finally {
      await r.conexao.query("rollback").catch(() => undefined);
      r.conexao.release();
      await i.query("rollback").catch(() => undefined);
      i.release();
    }

    expect(result).toMatchObject({ ligado: true, mudou: true, ganharam_etiqueta: 1 });
    const after = await readContact(contact);
    expect(after.first_service_at?.toISOString()).toBe("2024-01-10T10:00:00.000Z");
    expect(after.tags).toContain(TAG_DE_CLIENTE);

    expect(await eventsOfLabel({ contato: contact })).toBe(0);
  });
});
