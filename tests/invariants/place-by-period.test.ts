import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const day = new Date();
day.setUTCHours(0, 0, 0, 0);
day.setUTCDate(day.getUTCDate() + ((2 - day.getUTCDay() + 7) % 7 || 7));
function inValue(hour: string, days = 0): string {
  const target = new Date(day);
  target.setUTCDate(target.getUTCDate() + days);
  return `${target.toISOString().slice(0, 10)}T${hour}`;
}

const at = inValue("17:00:00Z");
const after = inValue("18:00:00Z");
const now = new Date();

const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL ?? `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres` });
const tenant = () => ({ org: randomUUID(), manager: randomUUID(), viewer: randomUUID() });
const tenants = [tenant(), tenant()] as const;

beforeAll(async () => {
  for (const t of tenants) {
    await pool.query("insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Espaços fictícios','Espaços fictícios')", [t.org]);
    for (const role of ["manager", "viewer"] as const) {
      await pool.query("insert into auth.users(id,email) values($1,$2)", [t[role], `${t[role]}@example.test`]);
      await pool.query("insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,$3,now())", [t.org, t[role], role]);
    }
  }
});
afterAll(() => pool.end());


async function service(org: string, capacity = 40, ...minutes: number[]): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into calendar_event_types(id,organization_id,name,slug,duration_minutes,minimum_notice_minutes,service_enabled,booking_mode,service_capacity) values($1::uuid,$2,'Reserva de espaço',$1::text,60,0,true,'collective_limited',$3)", [id, org, capacity]);
  for (const minute of minutes.length ? minutes : [840])
    await pool.query("insert into calendar_service_schedule(organization_id,event_type_id,weekday,timing_kind,start_minute) values($1,$2,2,'fixed',$3)", [org, id, minute]);
  return id;
}


async function place(org: string, name: string, capacity: number, setor = "Salão"): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into calendar_resources(id,organization_id,name,capacity,kind,sector) values($1,$2,$3,$4,'space',$5)", [id, org, name, capacity, setor]);
  return id;
}
async function offer(org: string, type: string, ...resources: string[]) {
  for (const resource of resources)
    await pool.query("insert into calendar_service_resources(organization_id,event_type_id,resource_id,units) values($1,$2,$3,1)", [org, type, resource]);
}
async function contact(org: string): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into contacts(id,organization_id,display_name) values($1,$2,'Pessoa fictícia')", [id, org]);
  return id;
}
async function reserve(org: string, type: string, person: string, fields: Record<string, unknown> = {}) {
  const manager = org === tenants[0].org ? tenants[0].manager : tenants[1].manager;
  const { rows } = await pool.query("select fn_calendar_service_book($1,$2,$3) r", [org, { type: "user", id: manager },
    { event_type_id: type, starts_at: at, contact_id: person, operation_key: randomUUID(), ...fields }]);
  return rows[0].r;
}
async function occupancyOfPlace(org: string, placeId: string) {
  const { rows } = await pool.query("select count(*)::int reservas, coalesce(sum(service_party_size),0)::int pessoas from calendar_appointments where organization_id=$1 and service_space_id=$2 and status in ('pending','confirmed')", [org, placeId]);
  return rows[0];
}

describe("reservation of seats with capacity per period", () => {
  it("Today's RED: the reservation does not hold space or people, and a group of six fits at the table of four", async () => {

    const columns = await pool.query(`select table_name||'.'||column_name nome from information_schema.columns
      where table_schema='public' and ((table_name='calendar_resources' and column_name in ('kind','sector'))
        or (table_name='calendar_appointments' and column_name in ('service_space_id','service_party_size'))) order by 1`);
    expect(columns.rows.map((r) => r.nome)).toEqual([
      "calendar_appointments.service_party_size",
      "calendar_appointments.service_space_id",
      "calendar_resources.kind",
      "calendar_resources.sector",
    ]);

    const org = tenants[0].org, type = await service(org);
    const reservation = await reserve(org, type, await contact(org), { party_size: 6 });
    expect(reservation.service_party_size).toBe(6);
  });

  it("records place and people, and the table of four refuses the group of six", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const table = await place(org, "Mesa 1", 4);
    await offer(org, type, table);

    await expect(reserve(org, type, await contact(org), { party_size: 1 })).rejects.toMatchObject({ message: "space_required" });
    await expect(reserve(org, type, await contact(org), { space_id: table, party_size: 5 })).rejects.toMatchObject({ message: "party_exceeds_space_capacity" });

    const reservation = await reserve(org, type, await contact(org), { space_id: table, party_size: 2 });
    expect(reservation).toMatchObject({ service_space_id: table, service_party_size: 2 });
    expect(reservation.service_facts).toMatchObject({ space_id: table, space_name: "Mesa 1", space_capacity: 4, space_occupied: 0, party_size: 2 });
    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 1, pessoas: 2 });
  });

  it("above seat capacity: nominated refusal with the ceiling measured on the seat", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const table = await place(org, "Mesa 2", 4);
    await offer(org, type, table);
    await reserve(org, type, await contact(org), { space_id: table, party_size: 4 });

    await expect(reserve(org, type, await contact(org), { space_id: table, party_size: 1 })).rejects.toMatchObject({ message: "space_capacity_reached" });

    const { rows } = await pool.query("select fn_calendar_service_check($1,$2,$3,null,null,$4,$5,$6) r", [org, type, at, now, table, 1]);
    expect(rows[0].r).toMatchObject({ available: false, reason: "space_capacity_reached", occupied: 4, capacity_limit: 4 });
    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 1, pessoas: 4 });
  });

  it("two simultaneous reservations for last place: only ONE enters", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const table = await place(org, "Mesa 3", 4);
    await offer(org, type, table);
    await reserve(org, type, await contact(org), { space_id: table, party_size: 3 });

    const [a, b] = await Promise.allSettled([
      reserve(org, type, await contact(org), { space_id: table, party_size: 1 }),
      reserve(org, type, await contact(org), { space_id: table, party_size: 1 }),
    ]);
    const entries = [a, b].filter((r) => r.status === "fulfilled");
    const refusals = [a, b].filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(entries).toHaveLength(1);
    expect(refusals).toHaveLength(1);
    expect(String(refusals[0]!.reason.message)).toBe("space_capacity_reached");

    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 2, pessoas: 4 });
  });

  it("canceling frees up the place", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const table = await place(org, "Mesa 4", 4);
    await offer(org, type, table);
    const first = await reserve(org, type, await contact(org), { space_id: table, party_size: 4 });
    await expect(reserve(org, type, await contact(org), { space_id: table, party_size: 1 })).rejects.toMatchObject({ message: "space_capacity_reached" });

    await pool.query("select fn_appointment_change($1,$2,$3,$4)", [org, first.id, first.revision, { status: "cancelled", cancellation_reason: "Desistiu" }]);
    const other = await reserve(org, type, await contact(org), { space_id: table, party_size: 4 });
    expect(other).toMatchObject({ service_space_id: table, service_party_size: 4 });
    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 1, pessoas: 4 });
  });

  it("the same place in another period coexists", async () => {

    const org = tenants[0].org, type = await service(org, 40, 840, 900);
    const table = await place(org, "Mesa 5", 4);
    await offer(org, type, table);
    await reserve(org, type, await contact(org), { space_id: table, party_size: 4 });
    const tarde = await reserve(org, type, await contact(org), { starts_at: after, space_id: table, party_size: 4 });
    expect(tarde).toMatchObject({ service_space_id: table, service_party_size: 4 });
    const { rows } = await pool.query("select count(*)::int n from calendar_appointments where organization_id=$1 and service_space_id=$2 and starts_at=$3", [org, table, after]);
    expect(rows[0].n).toBe(1);
  });

  it("other organization remains intact: someone else's place is not reserved and the occupation does not cross", async () => {
    const [a, b] = tenants;
    const typeLocal = await service(a.org, 40), typeB = await service(b.org, 40);
    const tableLocal = await place(a.org, "Mesa 1", 4), tableB = await place(b.org, "Mesa 1", 4);
    await offer(a.org, typeLocal, tableLocal);
    await offer(b.org, typeB, tableB);

    await reserve(a.org, typeLocal, await contact(a.org), { space_id: tableLocal, party_size: 4 });
    await expect(reserve(a.org, typeLocal, await contact(a.org), { space_id: tableB, party_size: 1 })).rejects.toMatchObject({ message: "space_not_eligible" });

    await reserve(b.org, typeB, await contact(b.org), { space_id: tableB, party_size: 4 });
    expect(await occupancyOfPlace(a.org, tableLocal)).toMatchObject({ reservas: 1, pessoas: 4 });
    const { rows } = await pool.query("select count(*)::int n from calendar_appointments where organization_id=$1 and service_space_id is not null", [b.org]);
    expect(rows[0].n).toBe(1);

    const query = await pool.query("select fn_calendar_service_check($1,$2,$3,null,null,$4,$5,$6) r", [a.org, typeLocal, at, now, tableB, 1]);
    expect(query.rows[0].r).toMatchObject({ available: false, reason: "space_not_eligible" });
  });

  it("group in the same place: each participant is a person, and the group does not enter halfway", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const court = await place(org, "Quadra 1", 2, "Área externa");
    await offer(org, type, court);
    const group = async (...people: string[]) => {
      const { rows } = await pool.query("select fn_calendar_service_book_group($1,$2,$3) r", [org, { type: "user", id: tenants[0].manager },
        { event_type_id: type, starts_at: at, contact_id: await contact(org), operation_key: randomUUID(), space_id: court, party_size: 5, participants: people }]);
      return rows[0].r;
    };
    const double = await group("Ana Fictícia", "Bia Fictícia");
    expect(double).toHaveLength(2);
    expect(double.every((r: { service_space_id: string; service_party_size: number }) => r.service_space_id === court && r.service_party_size === 1)).toBe(true);
    expect(await occupancyOfPlace(org, court)).toMatchObject({ reservas: 2, pessoas: 2 });

    await expect(group("Ana Fictícia", "Bia Fictícia", "Caio Fictício")).rejects.toMatchObject({ message: "space_capacity_reached" });
    expect(await occupancyOfPlace(org, court)).toMatchObject({ reservas: 2, pessoas: 2 });
  });

  it("the place is created by the service configuration, and editing the name does not downgrade the type", async () => {
    const org = tenants[0].org;
    const configure = async (config: Record<string, unknown>) => {
      const { rows } = await pool.query("select fn_calendar_service_resource($1,$2,$3) r", [org, { type: "user", id: tenants[0].manager }, config]);
      return rows[0].r;
    };
    const table = await configure({ name: "Camarote 7", capacity: 6, kind: "space", sector: "Mezanino" });
    expect(table).toMatchObject({ name: "Camarote 7", capacity: 6, kind: "space", sector: "Mezanino" });
    const renomeada = await configure({ id: table.id, expected_revision: table.revision, name: "Camarote 7A", capacity: 6 });
    expect(renomeada).toMatchObject({ id: table.id, name: "Camarote 7A", kind: "space", sector: "Mezanino" });

    await expect(configure({ id: table.id, expected_revision: renomeada.revision, name: "Camarote 7A", capacity: 6, kind: "mesa" }))
      .rejects.toMatchObject({ message: "service_resource_invalid" });
  });

  it("paper without permission receives appointed refusal", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const table = await place(org, "Camarote 1", 4);
    await offer(org, type, table);
    await expect(pool.query("select fn_calendar_service_book($1,$2,$3)", [org, { type: "user", id: tenants[0].viewer },
      { event_type_id: type, starts_at: at, contact_id: await contact(org), operation_key: randomUUID(), space_id: table, party_size: 2 }]))
      .rejects.toMatchObject({ code: "42501", message: "service_actor_forbidden" });
    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 0, pessoas: 0 });
  });

  it("the occupancy of the place is the MAXIMUM simultaneous: reservations at opposite ends of the period do not add up", async () => {

    const org = tenants[0].org, type = await service(org, 40, 840, 900, 960);
    await pool.query("update calendar_event_types set duration_minutes=120 where organization_id=$1 and id=$2", [org, type]);
    const table = await place(org, "Mesa 6", 4);
    await offer(org, type, table);
    await reserve(org, type, await contact(org), { space_id: table, party_size: 2 });
    await reserve(org, type, await contact(org), { starts_at: inValue("19:00:00Z"), space_id: table, party_size: 2 });


    const mid = await reserve(org, type, await contact(org), { starts_at: after, space_id: table, party_size: 2 });
    expect(mid.service_facts).toMatchObject({ space_occupied: 2, space_capacity: 4 });

    await expect(reserve(org, type, await contact(org), { starts_at: after, space_id: table, party_size: 1 }))
      .rejects.toMatchObject({ message: "space_capacity_reached" });
    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 3, pessoas: 6 });
  });

  it("the same operation key with another place or another group is conflict, not the old reservation returned", async () => {
    const org = tenants[0].org, type = await service(org, 40);
    const table = await place(org, "Mesa 7", 4), other = await place(org, "Mesa 8", 4);
    await offer(org, type, table, other);
    const person = await contact(org), key = randomUUID();
    const first = await reserve(org, type, person, { operation_key: key, space_id: table, party_size: 2 });


    expect(await reserve(org, type, person, { operation_key: key, space_id: table, party_size: 2 }))
      .toMatchObject({ id: first.id, deduplicated: true });

    await expect(reserve(org, type, person, { operation_key: key, space_id: other, party_size: 2 }))
      .rejects.toMatchObject({ message: "service_idempotency_conflict" });
    await expect(reserve(org, type, person, { operation_key: key, space_id: table, party_size: 3 }))
      .rejects.toMatchObject({ message: "service_idempotency_conflict" });
    expect(await occupancyOfPlace(org, table)).toMatchObject({ reservas: 1, pessoas: 2 });
  });

  it("service without a seat continues to reserve as before, and the required resource continues to be a requirement", async () => {
    const org = tenants[0].org, type = await service(org, 2);
    const projetor = randomUUID();
    await pool.query("insert into calendar_resources(id,organization_id,name,capacity) values($1,$2,'Projetor',1)", [projetor, org]);
    await offer(org, type, projetor);
    const reservation = await reserve(org, type, await contact(org));
    expect(reservation).toMatchObject({ service_space_id: null, service_party_size: 1 });

    const second = await reserve(org, type, await contact(org), { party_size: 1 });
    expect(second).toMatchObject({ service_space_id: null, service_party_size: 1 });
    await expect(reserve(org, type, await contact(org))).rejects.toMatchObject({ message: "capacity_reached" });
  });
});
