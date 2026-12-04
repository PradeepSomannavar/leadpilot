// @vitest-environment node
import { describe, expect, it } from "vitest";

import { decidirEspacoAberto, reconcileAppointment } from "@/lib/agenda/google/sync-executor";
import { hash } from "@/lib/agenda/google/sync-model";
import { ESCOPO_MEET_ESPACO_ABERTO } from "@/lib/agenda/google/oauth";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONN = "33333333-3333-4333-8333-333333333333";
const ID = "22222222-2222-4222-8222-222222222222";
const OWNER = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const EVENT = "deskcommapp22222222222242228222222222222222";
const ORDER = "66666666-6666-4666-8666-666666666666";
const TOKEN = "77777777-7777-4777-8777-777777777777";
const LINK = "https://meet.google.com/abc-defg-hij";
const EMAIL = "cliente@clinica.test";
const DETALHE = "Atendimento online";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });


const checkOfCalendar = () => ({
  createRequest: { requestId: ORDER, status: { statusCode: "success" } },
  conferenceSolution: { key: { type: "hangoutsMeet" } },
  entryPoints: [{ entryPointType: "video", uri: LINK }],
});

function database(optionEnabled: boolean) {
  const row: Record<string, unknown> = {
    id: ID,
    organization_id: ORG,
    owner_user_id: OWNER,
    contact_id: CONTACT,
    title: "Consulta de avaliação",
    description: null,
    starts_at: "2026-09-02T17:00:00+00:00",
    ends_at: "2026-09-02T17:30:00+00:00",
    time_zone: "America/Sao_Paulo",
    status: "pending",
    location_kind: "google_meet",
    location_details: DETALHE,
    guest_email: null,
    revision: "1",
    google_local_revision: "1",
    google_synced_local_revision: "0",
    google_connection_id: CONN,
    google_calendar_id: "primary",
    google_event_id: EVENT,
    google_etag: null,
    google_base_projection: null,
    google_conflict: null,
    google_pending_write: { reservation: true },
    google_claim_token: null,
    google_claim_epoch: 0,
    google_claim_until: null,
    meeting_allowed_types: ["hangoutsMeet"],
    meeting_state: "pending",
    meeting_request_id: ORDER,
    meeting_requested_at: "2026-09-02T10:00:00+00:00",
    meeting_received_at: null,
    meeting_ready_at: null,
    meeting_url: null,
    meeting_last_error: null,
    meeting_attempts: 0,
    meeting_next_attempt_at: new Date(Date.now() - 60_000).toISOString(),
  };
  const snapshot = () => ({
    ...row,
    revision: String(row.revision),
    google_local_revision: String(row.google_local_revision),
    google_synced_local_revision: String(row.google_synced_local_revision),
    claim: {
      token: TOKEN,
      epoch: String(row.google_claim_epoch),
      lease_until: new Date(Date.now() + 90_000).toISOString(),
    },
  });

  const observe = (r: Record<string, unknown>) => {
    const now = new Date().toISOString();
    row.meeting_state = r.state;
    row.meeting_url = r.state === "ready" ? r.url : null;
    row.meeting_last_error = r.error ?? null;
    if (r.received) row.meeting_received_at = row.meeting_received_at ?? now;
    row.meeting_ready_at = r.state === "ready" ? (row.meeting_ready_at ?? now) : null;
    row.meeting_attempts = Number(row.meeting_attempts) + 1;
    if (r.etag) row.google_etag = r.etag;
  };
  const confirm = (result: Record<string, unknown>) => {
    if (result.base) row.google_base_projection = result.base;
    if ("etag" in result) row.google_etag = result.etag ?? null;
    if ("conflict" in result) row.google_conflict = result.conflict ?? null;


    if (
      result.retry_creation &&
      !row.google_base_projection &&
      (row.google_pending_write as { method?: string } | null)?.method === "POST"
    ) {
      row.google_pending_write = { reservation: true };
    } else if (result.clear_pending) row.google_pending_write = null;
    if (result.ack) row.google_synced_local_revision = row.google_local_revision;
  };
  const table = (record: unknown) => {
    const n: Record<string, unknown> = { maybeSingle: async () => ({ data: record, error: null }) };
    n.eq = () => n;
    return { select: () => n };
  };
  const tables: Record<string, ReturnType<typeof table>> = {
    organizations: table({ settings: optionEnabled ? { google_meet_acesso_aberto: true } : {} }),
    calendar_connections: table({ scopes: [ESCOPO_MEET_ESPACO_ABERTO] }),
    contacts: table({ email: EMAIL, name: null, display_name: null, is_anonymized: false }),
  };
  const db = {
    linha: row,
    from: (tableName: string) => tables[tableName] ?? table(null),
    rpc: async (name: string, args: Record<string, unknown>) => ({
      data: await action(args),
      error: null,
    }),
  };

  async function action(args: Record<string, unknown>): Promise<unknown> {
    {
      const nameOfAction = String(args.p_action);
      const p = (args.p_args ?? {}) as Record<string, Record<string, unknown>>;
      if (nameOfAction === "claim") {
        row.google_claim_token = TOKEN;
        row.google_claim_epoch = Number(row.google_claim_epoch) + 1;
        row.google_claim_until = new Date(Date.now() + 90_000).toISOString();
        return snapshot();
      }
      if (nameOfAction === "release") {
        row.google_claim_token = null;
        row.google_claim_until = null;
        return "true";
      }
      if (nameOfAction === "renew" || nameOfAction === "idle") return "true";
      if (nameOfAction === "prepare") {
        row.google_pending_write = p.operation;
        return "true";
      }
      if (nameOfAction === "meet") {
        observe(p.result ?? {});
        return snapshot();
      }
      if (nameOfAction === "commit") {
        confirm(p.result ?? {});
        return snapshot();
      }
      if (nameOfAction === "error") return "true";
      throw new Error(`ação desconhecida: ${nameOfAction}`);
    }
  }
  return { db, linha: row, snapshot };
}


function google(eventInitial?: Record<string, unknown>, failFirstWrite: boolean | number = false) {


  let failures = typeof failFirstWrite === "number" ? failFirstWrite : failFirstWrite ? 1 : 0;
  let remoto: Record<string, unknown> | null = eventInitial ?? null;
  const writes: Array<{ metodo: string; corpo: Record<string, unknown> }> = [];
  const spacesCreated: unknown[] = [];
  const transport = async (url: RequestInfo | URL, init?: RequestInit) => {
    const destination = String(url);
    const metodo = init?.method ?? "GET";
    if (destination.startsWith("https://meet.googleapis.com/")) {
      spacesCreated.push(init?.body);
      return json({ name: "spaces/abc", meetingUri: LINK, config: { accessType: "OPEN" } });
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};


    if (failures > 0 && (metodo === "POST" || metodo === "PATCH")) {
      failures -= 1;
      return json({ error: { code: 503 } }, 503);
    }
    if (metodo === "GET") {
      if (destination.includes("/events/")) return remoto ? json(remoto) : json({ error: { code: 404 } }, 404);
      return json({ id: "primary" });
    }
    if (metodo === "POST") {
      writes.push({ metodo, corpo: body });
      remoto = {
        id: EVENT,
        etag: "etag-1",
        status: "confirmed",
        summary: body.summary,
        description: body.description ?? null,
        location: body.location ?? null,
        start: body.start,
        end: body.end,
        attendees: body.attendees ?? [],
        ...(body.conferenceData ? { conferenceData: checkOfCalendar() } : {}),
      };
      return json(remoto);
    }
    if (metodo === "PATCH") {
      writes.push({ metodo, corpo: body });
      remoto = { ...remoto!, ...body, etag: `etag-${writes.length + 1}` };
      return json(remoto);
    }
    if (metodo === "DELETE") {
      writes.push({ metodo, corpo: {} });
      remoto = { ...remoto!, status: "cancelled" };
      return json(remoto);
    }
    throw new Error(`chamada inesperada: ${metodo} ${destination}`);
  };
  return { transporte: transport, escritas: writes, espacosCriados: spacesCreated, evento: () => remoto };
}

const past = (db: unknown, transport: unknown) =>
  reconcileAppointment(db as never, ORG, ID, { token: "token-de-teste", transport: transport } as never);

describe("open space — the first writing already contains the link (#2063)", () => {
  it("publishes the event WITH the link, without conferenceData, and the next pass does not write anything", async () => {
    const { db } = database(true);
    const g = google();

    expect(await past(db, g.transporte)).toBe("processed");


    expect(g.espacosCriados).toHaveLength(1);
    expect(g.escritas).toHaveLength(1);
    const post = g.escritas[0]!;
    expect(post.metodo).toBe("POST");
    expect(post.corpo.location).toBe(LINK);
    expect(post.corpo).not.toHaveProperty("conferenceData");

    expect(post.corpo.attendees).toEqual([{ email: EMAIL, responseStatus: "needsAction" }]);


    expect(rowMeetingUrl(db)).toBe(LINK);
    expect(basePublished(db).local.location).toBe(hash(LINK));



    const before = g.escritas.length;
    expect(await past(db, g.transporte)).toBe("unchanged");
    expect(g.escritas).toHaveLength(before);



    edit(db, { title: "Avaliação com a dra. Ana", revision: "2", google_local_revision: "2" });
    expect(await past(db, g.transporte)).toBe("processed");
    expect(g.escritas).toHaveLength(before + 1);
    const patch = g.escritas.at(-1)!;
    expect(patch.metodo).toBe("PATCH");
    expect(patch.corpo).toEqual({ summary: "Avaliação com a dra. Ana" });
  });

  it("the open path meeting PATCH also takes the link in the same writing", async () => {
    const { db } = database(true);
    const g = google(EVENT_ALREADY_PUBLISHED);


    publishWithoutMeet(db);
    edit(db, { title: "Consulta reagendada", revision: "2", google_local_revision: "2" });

    expect(await past(db, g.transporte)).toBe("processed");
    expect(g.espacosCriados).toHaveLength(1);
    const patch = g.escritas.at(-1)!;
    expect(patch.metodo).toBe("PATCH");
    expect(patch.corpo).toMatchObject({ summary: "Consulta reagendada", location: LINK });

    expect(patch.corpo.attendees).toEqual([{ email: EMAIL, responseStatus: "needsAction" }]);
  });
});

describe("off (the default) — the behavior of the main, measured", () => {
  it("the POST comes out with conferenceData and WITHOUT the link; the Calendar link that arrives later does not become written", async () => {
    const { db } = database(false);
    const g = google();

    expect(await past(db, g.transporte)).toBe("processed");
    expect(g.espacosCriados).toHaveLength(0);
    expect(g.escritas).toHaveLength(1);
    const post = g.escritas[0]!;
    expect(post.metodo).toBe("POST");
    expect(post.corpo.location).toBe(DETALHE);
    expect(post.corpo).toMatchObject({
      conferenceData: { createRequest: { requestId: ORDER, conferenceSolutionKey: { type: "hangoutsMeet" } } },
    });


    expect(rowMeetingUrl(db)).toBe(LINK);
    expect(basePublished(db).local.location).toBe(hash(DETALHE));

    const before = g.escritas.length;
    expect(await past(db, g.transporte)).toBe("unchanged");
    expect(g.escritas).toHaveLength(before);
  });

  it("without the optional scope, the linked option does not create any space", async () => {
    const { db } = database(true);
    const nWithoutScope: Record<string, unknown> = {
      maybeSingle: async () => ({ data: { scopes: [] }, error: null }),
    };
    nWithoutScope.eq = () => nWithoutScope;
    (db.from("calendar_connections") as { select: () => unknown }).select = () => nWithoutScope;
    const g = google();
    expect(await past(db, g.transporte)).toBe("processed");
    expect(g.espacosCriados).toHaveLength(0);
    expect(g.escritas[0]!.corpo).toHaveProperty("conferenceData");
  });
});

describe("executor gate reads PostgREST ENVELOPE (#2063)", () => {
  it("option on + scope on connection opens; anything else closes", async () => {
    const { db } = database(true);
    await expect(decidirEspacoAberto(db as never, ORG, CONN)).resolves.toBe(true);

    const { db: apagado } = database(false);
    await expect(decidirEspacoAberto(apagado as never, ORG, CONN)).resolves.toBe(false);


    await expect(decidirEspacoAberto(db as never, ORG, null)).resolves.toBe(false);


    const out = { from: () => ({ select: () => { throw new Error("banco fora"); } }) };
    await expect(decidirEspacoAberto(out as never, ORG, CONN)).resolves.toBe(false);
  });
});

describe("open space — Google writing drops once after spaces.create", () => {
  it("control, option off: POST retry exits with conferenceData", async () => {
    const { db } = database(false);
    const g = google(undefined, true);
    await past(db, g.transporte);
    await past(db, g.transporte);
    expect(g.escritas.at(-1)!.metodo).toBe("POST");
    expect(g.escritas.at(-1)!.corpo).toHaveProperty("conferenceData");
  });

  it("POST drops: retry reuses the space and takes the link", async () => {
    const { db } = database(true);
    const g = google(undefined, true);
    const r1 = await past(db, g.transporte);
    expect(rowMeetingUrl(db)).toBe(LINK);
    const r2 = await past(db, g.transporte);
    expect([r1, r2]).toEqual(["failed", "processed"]);
    expect(g.espacosCriados).toHaveLength(1);
    expect(g.escritas.at(-1)!.metodo).toBe("POST");
    expect(g.escritas.at(-1)!.corpo.location).toBe(LINK);
  });

  it("Meeting PATCH drops: retry takes link", async () => {
    const { db } = database(true);
    const g = google(EVENT_ALREADY_PUBLISHED, true);
    publishWithoutMeet(db);
    edit(db, { title: "Consulta reagendada", revision: "2", google_local_revision: "2" });
    await past(db, g.transporte);
    await past(db, g.transporte);
    expect(g.espacosCriados).toHaveLength(1);
    expect(g.evento()?.location).toBe(LINK);
  });

  it("the second failure in a row does not create another space or repeat endless writing", async () => {
    const { db } = database(true);
    const g = google(undefined, 2);
    expect(await past(db, g.transporte)).toBe("failed");
    expect(await past(db, g.transporte)).toBe("failed");


    expect(await past(db, g.transporte)).toBe("processed");
    expect(g.espacosCriados).toHaveLength(1);
    expect(g.escritas).toHaveLength(1);
    expect(g.escritas.at(-1)!.corpo.location).toBe(LINK);

    expect(await past(db, g.transporte)).toBe("unchanged");
    expect(g.escritas).toHaveLength(1);
  });

  it("Control: Reliable Calendar Meet does not turn marker false positive", async () => {
    const { db } = database(true);
    const g = google(EVENT_WITH_MEET_OF_CALENDAR, true);
    publishWithoutMeet(db);
    edit(db, { title: "Consulta reagendada", revision: "2", google_local_revision: "2" });


    expect(await past(db, g.transporte)).toBe("failed");
    expect(await past(db, g.transporte)).toBe("processed");
    expect(g.espacosCriados).toHaveLength(0);
    expect(g.escritas.at(-1)!.metodo).toBe("PATCH");
    expect(g.escritas.at(-1)!.corpo).toEqual({
      summary: "Consulta reagendada",
      attendees: [{ email: EMAIL, responseStatus: "needsAction" }],
    });
    expect(g.evento()?.location).toBe(DETALHE);
  });
});


const rowOf = (db: unknown) => (db as { linha: Record<string, unknown> }).linha;
const rowMeetingUrl = (db: unknown) => rowOf(db).meeting_url;
const basePublished = (db: unknown) =>
  rowOf(db).google_base_projection as { local: Record<string, string>; remote: Record<string, string> };


const EVENT_ALREADY_PUBLISHED: Record<string, unknown> = {
  id: EVENT,
  etag: "etag-0",
  status: "confirmed",
  summary: "Consulta de avaliação",
  location: DETALHE,
  start: { dateTime: "2026-09-02T17:00:00.000Z", timeZone: "America/Sao_Paulo" },
  end: { dateTime: "2026-09-02T17:30:00.000Z", timeZone: "America/Sao_Paulo" },
  attendees: [],
};


const EVENT_WITH_MEET_OF_CALENDAR: Record<string, unknown> = {
  ...EVENT_ALREADY_PUBLISHED,
  conferenceData: checkOfCalendar(),
};


function publishWithoutMeet(db: unknown) {
  const row = rowOf(db);
  const local = {
    shared: {
      starts_at: String(row.starts_at),
      ends_at: String(row.ends_at),
      time_zone: String(row.time_zone),
      cancelled: false,
    },
    outbound: {
      title: hash(String(row.title)),
      description: hash(""),
      location: hash(DETALHE),
      guest: hash(""),
    },
  };
  row.google_base_projection = {
    shared: local.shared,
    local: { ...local.outbound },
    remote: { ...local.outbound },
  };
  row.google_etag = "etag-0";
  row.google_pending_write = null;
  row.google_synced_local_revision = row.google_local_revision;

  return { local };
}


function edit(db: unknown, mudancas: Record<string, unknown>) {
  Object.assign(rowOf(db), mudancas);
}
