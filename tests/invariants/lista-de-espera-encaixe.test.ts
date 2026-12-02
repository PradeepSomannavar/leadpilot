import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const pool = new pg.Pool({
  connectionString:
    process.env.TEST_DATABASE_URL ?? `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 6,
});
afterAll(() => pool.end());

const q = async (text: string, values: unknown[] = []) => (await pool.query(text, values)).rows;


const day = new Date();
day.setUTCHours(0, 0, 0, 0);
day.setUTCDate(day.getUTCDate() + ((2 - day.getUTCDay() + 7) % 7 || 7) + 7);
const inValue = (hour: string) => `${day.toISOString().slice(0, 10)}T${hour}:00.000Z`;

async function organization() {
  const org = randomUUID();
  const owner = randomUUID();
  await q("insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Demonstração fictícia','Demonstração fictícia')", [org]);
  await q("insert into auth.users(id,email) values($1,$2)", [owner, `${owner}@example.test`]);
  await q("insert into user_organizations(organization_id,user_id,role,accepted_at) values($1,$2,'manager',now())", [org, owner]);
  const type = randomUUID();
  await q("insert into calendar_event_types(id,organization_id,name,slug,duration_minutes) values($1::uuid,$2,'Limpeza fictícia',$1::text,60)", [type, org]);
  return { org, dono: owner, tipo: type };
}

async function contact(org: string) {
  const id = randomUUID();
  await q("insert into contacts(id,organization_id,display_name) values($1,$2,'Pessoa fictícia')", [id, org]);
  return id;
}

async function enroll(org: string, contactId: string, type: string) {
  const id = randomUUID();
  await q(
    "insert into calendar_waitlist(id,organization_id,contact_id,event_type_id,consentimento_em,consentimento_origem,observacoes) values($1,$2,$3,$4,now(),'tela','prefere manhã')",
    [id, org, contactId, type],
  );
  return id;
}

const ofertar = async (
  org: string,
  wait: string,
  start: string,
  end: string,
  owner: string | null,
  slotEnd: string | null = end,
) =>
  (
    await q("select fn_lista_de_espera_ofertar($1,$2,$3,$4,'America/Sao_Paulo',$5,$6,$7) as r", [
      org, wait, start, end, owner, slotEnd, inValue("01:00"),
    ])
  )[0].r as { ok: boolean; motivo?: string; compromisso_id?: string };


async function session<T>(user: string, body: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role: "authenticated" })]);
    await c.query("set local role authenticated");
    return await body(c);
  } finally {
    await c.query("rollback");
    c.release();
  }
}

let a: Awaited<ReturnType<typeof organization>>;
let b: Awaited<ReturnType<typeof organization>>;

beforeAll(async () => {
  await q("select public.fn_lista_de_espera_provisionar()");
  a = await organization();
  b = await organization();
}, 60_000);

describe("two tenants per session", () => {
  it("each organization only reads its own queue, and the session does not write anything", async () => {
    const wait = await enroll(b.org, await contact(b.org), b.tipo);
    const own = await enroll(a.org, await contact(a.org), a.tipo);

    await session(a.dono, async (c) => {
      const { rows } = await c.query("select id from calendar_waitlist");
      expect(rows.map((r) => r.id)).toContain(own);
      expect(rows.map((r) => r.id)).not.toContain(wait);
    });
    for (const dml of [
      `update calendar_waitlist set observacoes='x' where id='${own}'`,
      `delete from calendar_waitlist where id='${own}'`,
      `insert into calendar_waitlist(organization_id,contact_id,event_type_id,consentimento_em,consentimento_origem) values('${a.org}','${randomUUID()}','${a.tipo}',now(),'tela')`,
    ]) {
      await expect(session(a.dono, (c) => c.query(dml))).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("service writing does not point to neighboring organization", async () => {
    const my = await contact(a.org);
    const neighbor = await contact(b.org);
    const insert = (columns: { contato?: string; tipo?: string; dono?: string | null }) =>
      q(
        "insert into calendar_waitlist(organization_id,contact_id,event_type_id,owner_user_id,consentimento_em,consentimento_origem) values($1,$2,$3,$4,now(),'tela')",
        [a.org, columns.contato ?? my, columns.tipo ?? a.tipo, columns.dono ?? null],
      );
    await expect(insert({ contato: neighbor })).rejects.toThrow("lista_de_espera_vinculo_invalido");
    await expect(insert({ tipo: b.tipo })).rejects.toThrow("lista_de_espera_vinculo_invalido");
    await expect(insert({ dono: b.dono })).rejects.toThrow("lista_de_espera_vinculo_invalido");

    const wait = await enroll(a.org, my, a.tipo);
    await expect(q("update calendar_waitlist set organization_id=$1 where id=$2", [b.org, wait])).rejects.toThrow(
      "lista_de_espera_organizacao_imutavel",
    );
    const alheio = (
      await q(
        "insert into calendar_appointments(organization_id,owner_user_id,title,starts_at,ends_at,time_zone,status) values($1,$2,'Fictício',$3,$4,'UTC','confirmed') returning id",
        [b.org, b.dono, inValue("20:00"), inValue("21:00")],
      )
    )[0].id;
    await expect(
      q("update calendar_waitlist set oferta_appointment_id=$1 where id=$2", [alheio, wait]),
    ).rejects.toThrow("lista_de_espera_vinculo_invalido");
  });
});

describe("the offer in a single transaction", () => {
  it("secure the vacancy and mark the registration together, as `pending` in the system", async () => {
    const wait = await enroll(a.org, await contact(a.org), a.tipo);
    const r = await ofertar(a.org, wait, inValue("12:00"), inValue("13:00"), a.dono);
    expect(r.ok).toBe(true);
    const [appointment] = await q("select status,created_by_kind,source from calendar_appointments where id=$1", [r.compromisso_id]);
    expect(appointment).toEqual({ status: "pending", created_by_kind: "system", source: "mcp" });
    const [row] = await q("select status,oferta_appointment_id from calendar_waitlist where id=$1", [wait]);
    expect(row).toEqual({ status: "offered", oferta_appointment_id: r.compromisso_id });
  });

  it("If the registration fails, the vacancy will not be held", async () => {
    const person = await contact(a.org);
    const wait = await enroll(a.org, person, a.tipo);

    await expect(ofertar(a.org, wait, inValue("14:00"), inValue("15:00"), a.dono, null)).rejects.toThrow("calendar_waitlist_oferta_coerente");
    expect(await q("select id from calendar_appointments where organization_id=$1 and contact_id=$2", [a.org, person])).toEqual([]);
  });

  it("overlapping schedules of the same professional are refused, even with a different start", async () => {
    const first = await enroll(a.org, await contact(a.org), a.tipo);
    const second = await enroll(a.org, await contact(a.org), a.tipo);
    expect((await ofertar(a.org, first, inValue("16:00"), inValue("17:00"), a.dono)).ok).toBe(true);
    const r = await ofertar(a.org, second, inValue("16:30"), inValue("17:30"), a.dono);
    expect(r).toEqual({ ok: false, motivo: "vaga_ja_ocupada" });
    expect((await q("select status from calendar_waitlist where id=$1", [second]))[0].status).toBe("waiting");
  });
});

describe("real competition", () => {
  it("two overlapping offers with different starts: the index does not catch, and the latch catches", async () => {
    for (const hour of ["06", "07", "08", "09", "10", "11"]) {
      const first = await enroll(a.org, await contact(a.org), a.tipo);
      const second = await enroll(a.org, await contact(a.org), a.tipo);
      const r = await Promise.all([
        ofertar(a.org, first, inValue(`${hour}:00`), inValue(`${hour}:40`), a.dono),
        ofertar(a.org, second, inValue(`${hour}:20`), inValue(`${hour}:59`), a.dono),
      ]);
      expect(r.filter((x) => x.ok)).toHaveLength(1);
    }
  });

  it("two offers for the same vacancy: exactly one takes", async () => {
    const first = await enroll(a.org, await contact(a.org), a.tipo);
    const second = await enroll(a.org, await contact(a.org), a.tipo);
    const r = await Promise.all([
      ofertar(a.org, first, inValue("18:00"), inValue("19:00"), a.dono),
      ofertar(a.org, second, inValue("18:00"), inValue("19:00"), a.dono),
    ]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.find((x) => !x.ok)?.motivo).toBe("vaga_ja_ocupada");
    const vivos = await q(
      "select id from calendar_appointments where organization_id=$1 and starts_at=$2 and status='pending'",
      [a.org, inValue("18:00")],
    );
    expect(vivos).toHaveLength(1);
  });

  it("acceptance x cancellation: the review allows only one person to win, and the loser receives a refusal", async () => {
    for (const hour of ["20", "21", "22"]) {
      const wait = await enroll(a.org, await contact(a.org), a.tipo);
      const r = await ofertar(a.org, wait, inValue(`${hour}:00`), inValue(`${hour}:30`), a.dono, inValue(`${hour}:30`));
      const [{ revision }] = await q("select revision from calendar_appointments where id=$1", [r.compromisso_id]);
      const change = (patch: Record<string, unknown>) =>
        pool.query("select fn_appointment_change($1,$2,$3,$4)", [a.org, r.compromisso_id, revision, patch]);
      const outcomes = await Promise.allSettled([
        change({ status: "confirmed" }),
        change({ status: "cancelled", cancellation_reason: "Corrida fictícia." }),
      ]);
      expect(outcomes.filter((d) => d.status === "fulfilled")).toHaveLength(1);
      const [{ status }] = await q("select status from calendar_appointments where id=$1", [r.compromisso_id]);
      expect(status).toBe(outcomes[0].status === "fulfilled" ? "confirmed" : "cancelled");
    }
  });
});

describe("contact who left does not receive a vacancy", () => {
  it("blocked is declined in the offer transaction", async () => {
    const person = await contact(a.org);
    const wait = await enroll(a.org, person, a.tipo);
    await q("update contacts set is_blocked=true where id=$1", [person]);
    expect(await ofertar(a.org, wait, inValue("23:00"), inValue("23:30"), a.dono)).toEqual({ ok: false, motivo: "contato_indisponivel" });
  });

  it("anonymization erases the observation and removes the person from the queue, through the module section", async () => {
    const person = await contact(a.org);
    const wait = await enroll(a.org, person, a.tipo);
    await q("select public.fn_lgpd_cascade_redact_contact($1,$2,gen_random_uuid())", [a.org, person]);
    const [row] = await q("select observacoes,fora_da_fila_em from calendar_waitlist where id=$1", [wait]);
    expect(row.observacoes).toBeNull();
    expect(row.fora_da_fila_em).not.toBeNull();
    expect(await ofertar(a.org, wait, inValue("23:00"), inValue("23:30"), a.dono)).toEqual({ ok: false, motivo: "inscricao_mudou" });
  });
});

describe("type with service goes through the canonical writer", () => {
  async function service(org: string, owner: string, approval: boolean) {
    const type = randomUUID();
    await q(
      "insert into calendar_event_types(id,organization_id,name,slug,duration_minutes,minimum_notice_minutes,service_enabled,booking_mode,requires_confirmation) values($1::uuid,$2,'Serviço fictício',$1::text,30,0,true,'individual',$3)",
      [type, org, approval],
    );
    await q(
      "insert into calendar_service_schedule(organization_id,event_type_id,weekday,timing_kind,start_minute) values($1,$2,$3,'fixed',840)",
      [org, type, day.getUTCDay()],
    );
    await q("insert into calendar_service_professionals values($1,$2,$3)", [org, type, owner]);
    await q(
      "insert into attendant_availability(organization_id,user_id,is_available,schedule) values($1,$2,true,$3) on conflict do nothing",
      [org, owner, { timezone: "America/Sao_Paulo", windows: [{ dow: day.getUTCDay(), start: "08:00", end: "18:00" }] }],
    );
    return type;
  }
  const start = () => {

    return inValue("17:00");
  };

  it("without team approval: the vacancy is created `pending` and the trigger does not refuse", async () => {
    const c = await organization();
    const type = await service(c.org, c.dono, false);
    const wait = await enroll(c.org, await contact(c.org), type);
    const r = await ofertar(c.org, wait, start(), inValue("17:30"), c.dono);
    expect(r).toMatchObject({ ok: true });
    const [row] = await q("select status,service_occurrence_id,revision from calendar_appointments where id=$1", [r.compromisso_id]);
    expect(row.status).toBe("pending");
    expect(row.service_occurrence_id).not.toBeNull();

    await q("select fn_appointment_change($1,$2,$3,$4)", [c.org, r.compromisso_id, row.revision, { status: "confirmed" }]);
  });

  it("with team approval: confirmation without human session remains refused", async () => {
    const c = await organization();
    const type = await service(c.org, c.dono, true);
    const wait = await enroll(c.org, await contact(c.org), type);
    const r = await ofertar(c.org, wait, start(), inValue("17:30"), c.dono);
    expect(r).toMatchObject({ ok: true });
    const [row] = await q("select status,revision from calendar_appointments where id=$1", [r.compromisso_id]);
    expect(row.status).toBe("pending");
    await expect(
      q("select fn_appointment_change($1,$2,$3,$4)", [c.org, r.compromisso_id, row.revision, { status: "confirmed" }]),
    ).rejects.toThrow("service_human_confirmation_required");
  });

  it("control: the direct recording that #3465 made is rejected by the trigger", async () => {
    const c = await organization();
    const type = await service(c.org, c.dono, false);
    await expect(
      q(
        "insert into calendar_appointments(organization_id,event_type_id,owner_user_id,title,starts_at,ends_at,time_zone,status) values($1,$2,$3,'Fictício',$4,$5,'UTC','pending')",
        [c.org, type, c.dono, inValue("17:00"), inValue("17:30")],
      ),
    ).rejects.toThrow("service_writer_required");
  });

  it("`segurar_pendente` is not valid for the session: the screen reservation follows the type rule", async () => {
    const c = await organization();
    const type = await service(c.org, c.dono, false);
    const person = await contact(c.org);
    const reservation = {
      create_service_booking: {
        contact_id: person, event_type_id: type, starts_at: inValue("17:00"), operation_key: randomUUID(), segurar_pendente: true,
      },
    };
    const status = await session(c.dono, async (connection) => {
      const { rows } = await connection.query("select fn_appointment_change($1,null,null,$2) as r", [c.org, reservation]);
      return (rows[0].r as { status: string }).status;
    });
    expect(status).toBe("confirmed");
  });
});
