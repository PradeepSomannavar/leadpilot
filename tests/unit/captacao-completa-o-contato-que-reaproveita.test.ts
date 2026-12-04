// @vitest-environment node





































import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const TOKEN = "token-da-fonte-0001";
const EMAIL = "maria.teste@example.com";
const PHONE = "+5511988887777";
const OTHER_PHONE = "+5511900001111";

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({

  contatos: [] as Array<Record<string, unknown>>,

  rpc: [] as Array<{ fn: string; args: Record<string, unknown> }>,

  leads: [] as Array<Record<string, unknown>>,

  logados: [] as Array<{ msg: string; ctx?: Record<string, unknown> }>,
  aoGravar: null as null | ((values: Record<string, unknown>) => void),
}));

const SOURCE = {
  id: "fonte-1",
  name: "Formulário do site",
  organization_id: ORG,
  secret_encrypted: null,
  default_pipeline_id: PIPELINE,
  default_stage_id: STAGE,
  field_map: {},
  form_fields: [],
  redirect_to: null,
  is_active: true,
  authorize_ai_on_capture: false,
  update_existing_lead_on_capture: false,
  reuse_open_lead_on_capture: false,
};


function normalizado(email: unknown): string | null {
  return typeof email === "string" ? email.trim().toLowerCase() : null;
}


function conflict(row: Row): { code: string; message: string } | null {
  for (const other of h.contatos) {
    if (other.id === row.id) continue;
    if (other.is_merged_into) continue;
    if (other.organization_id !== row.organization_id) continue;
    if (row.phone_number && other.phone_number === row.phone_number) {
      return {
        code: "23505",
        message: 'duplicate key value violates unique constraint "uniq_contacts_org_phone"',
      };
    }
    if (normalizado(row.email) && normalizado(other.email) === normalizado(row.email)) {
      return {
        code: "23505",
        message: 'duplicate key value violates unique constraint "uniq_contacts_org_email"',
      };
    }
  }
  return null;
}


function answer(
  table: string,
  type: "select" | "insert" | "update",
  values: Row,
  filters: Array<(l: Row) => boolean>,
  unique: boolean,
) {
  if (table === "webhook_sources") return { data: SOURCE, error: null };
  if (table !== "contacts") return { data: unique ? null : [], error: null };

  if (type === "select") {
    const rows = h.contatos.filter((l) => filters.every((f) => f(l)));
    return { data: unique ? (rows[0] ?? null) : rows, error: null };
  }

  if (type === "insert") {
    const row: Row = {
      id: `contato-${h.contatos.length + 1}`,
      organization_id: null,
      name: null,
      email: null,
      phone_number: null,
      is_merged_into: null,
      is_personal: false,
      is_anonymized: false,
      ...values,
    };
    row.email_normalized = normalizado(row.email);
    const error = conflict(row);
    if (error) return { data: null, error: error };
    h.contatos.push(row);
    return { data: { id: row.id }, error: null };
  }

  if (h.aoGravar) {
    const competitor = h.aoGravar;
    h.aoGravar = null;
    competitor(values);
  }
  const target = h.contatos.filter((l) => filters.every((f) => f(l)));
  const previous = target[0];
  if (!previous) return { data: null, error: null };
  const candidate: Row = {
    ...previous,
    ...values,
    email_normalized: normalizado(values.email ?? previous.email),
  };
  const error = conflict(candidate);
  if (error) return { data: null, error: error };
  Object.assign(previous, candidate);
  return { data: { id: previous.id }, error: null };
}

function table(name: string): unknown {
  const filters: Array<(l: Row) => boolean> = [];
  let type: "select" | "insert" | "update" = "select";
  let values: Row = {};

  const api: Record<string, unknown> = {};
  const same = () => api;
  api.select = same;
  api.order = same;
  api.limit = same;
  api.insert = (v: Row) => {
    type = "insert";
    values = v;
    return api;
  };
  api.update = (v: Row) => {
    type = "update";
    values = v;
    return api;
  };
  api.eq = (col: string, val: unknown) => {
    filters.push((l) => l[col] === val);
    return api;
  };
  api.neq = (col: string, val: unknown) => {
    filters.push((l) => l[col] !== val);
    return api;
  };
  api.is = (col: string, val: unknown) => {
    filters.push((l) => (l[col] ?? null) === val);
    return api;
  };
  api.in = (col: string, vals: unknown[]) => {
    filters.push((l) => vals.includes(l[col]));
    return api;
  };
  api.maybeSingle = async () => answer(name, type, values, filters, true);
  api.single = api.maybeSingle;
  api.then = (ok: (v: unknown) => unknown, failure: (e: unknown) => unknown) =>
    Promise.resolve(answer(name, type, values, filters, false)).then(ok, failure);

  return api;
}


function contact(data: Row): Row {
  const row: Row = {
    id: `contato-${h.contatos.length + 1}`,
    organization_id: ORG,
    name: null,
    email: null,
    email_normalized: null,
    phone_number: null,
    is_merged_into: null,
    is_personal: false,
    is_anonymized: false,
    source: "tela",
    ...data,
  };
  row.email_normalized = normalizado(row.email);
  h.contatos.push(row);
  return row;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (name: string) => table(name),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      h.rpc.push({ fn, args });
      return { data: null, error: null };
    },
  }),
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    info: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    error: (msg: string, ctx?: Record<string, unknown>) => {
      h.logados.push({ msg, ctx });
    },
  },
}));

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: true }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));



vi.mock("@/lib/channels/contato-por-telefone", () => ({
  encontrarContatoPorTelefoneComNome: async (admin: unknown, org: string, phone: string) => {
    const find = h.contatos.find(
      (l) => l.organization_id === org && l.phone_number === phone && !l.is_merged_into,
    );
    return find ? { id: find.id, phone_number: find.phone_number, name: find.name } : null;
  },
}));

vi.mock("@/lib/webhooks/captacao", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  registrarCaptacao: vi.fn(async () => undefined),
}));



vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: async (sb: unknown, ctxLocal: unknown, input: Record<string, unknown>) => {
    h.leads.push(input);
    return { id: "lead-1", ...input };
  },
  updateLeadHandler: vi.fn(async () => ({ id: "lead-1" })),
  moveLeadHandler: vi.fn(async () => ({ id: "lead-1" })),
}));

import { POST } from "@/app/api/v1/webhooks/in/[token]/route";


function send(body: Record<string, unknown>): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/webhooks/in/${TOKEN}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ token: TOKEN }) });
}

const eventsOfPhone = () =>
  h.rpc.filter((c) => c.fn === "emit_event" && c.args.p_event_type === "contact.phone_added");

const errorOfRecordingLogged = () =>
  h.logados.filter((l) => l.ctx?.errorCode === "23505" && l.ctx?.column !== undefined);

beforeEach(() => {
  h.contatos.length = 0;
  h.rpc.length = 0;
  h.leads.length = 0;
  h.logados.length = 0;
  h.aoGravar = null;
});

describe("shipping with name and email only", () => {
  it("⭐ creates the contact and links the card to it — the card is NOT born without contact", async () => {


    const r = await send({ nome: "Maria Teste", email: EMAIL });

    expect(r.status).toBe(200);
    expect(h.contatos, "nenhum contato foi criado").toHaveLength(1);
    expect(h.contatos[0]).toMatchObject({
      name: "Maria Teste",
      email: EMAIL,
      phone_number: null,
      source: "webhook",
    });
    expect(h.leads, "o card não foi criado").toHaveLength(1);
    expect(h.leads[0]!.contact_id, "o card nasceu sem contato").toBe(h.contatos[0]!.id);
    expect(eventsOfPhone(), "sem telefone não há transição a anunciar").toHaveLength(0);
  });

  it("the second sending with the same email (different box and space) reuses the contact", async () => {
    await send({ nome: "Maria Teste", email: EMAIL });
    const r = await send({ nome: "Maria Teste", email: "  MARIA.TESTE@Example.com " });

    expect(r.status).toBe(200);
    expect(h.contatos, "o e-mail normalizado não segurou a duplicata").toHaveLength(1);
    expect(h.leads.map((l) => l.contact_id)).toEqual([h.contatos[0]!.id, h.contatos[0]!.id]);
  });

  it("no name, email is the title of the card — and the name of the contact too", async () => {
    const r = await send({ email: EMAIL });

    expect(r.status).toBe(200);
    expect(h.contatos[0]!.name).toBe(EMAIL);
    expect(h.leads[0]!.title).toBe(EMAIL);
  });
});

describe("the phone number that arrives LATER, with the same email", () => {
  it("⭐ complete the contact found via email and announce `contact.phone_added` once", async () => {


    const ofScreen = contact({ name: "Maria Teste", email: EMAIL });

    const r = await send({ nome: "Maria Teste", email: EMAIL, telefone: "+55 11 98888-7777" });

    expect(r.status).toBe(200);
    expect(
      h.contatos,
      "o envio criou um segundo contato em vez de completar o existente",
    ).toHaveLength(1);
    expect(h.contatos[0]!.id).toBe(ofScreen.id);
    expect(h.contatos[0]!.phone_number, "o telefone do envio foi descartado").toBe(PHONE);
    expect(h.leads[0]!.contact_id).toBe(ofScreen.id);

    const events = eventsOfPhone();
    expect(events, `a transição saiu ${events.length} vez(es) em vez de uma`).toHaveLength(1);
    expect(events[0]!.args).toMatchObject({
      p_entity_kind: "contact",
      p_entity_id: ofScreen.id,
      p_payload: { phone_number: PHONE },
      p_organization_id: ORG,
    });
  });

  it("contact that already HAS a number is never overwritten, and no event is left", async () => {
    const withNumber = contact({ name: "Maria Teste", email: EMAIL, phone_number: OTHER_PHONE });

    const r = await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(r.status).toBe(200);
    expect(withNumber.phone_number, "trocou o número que a tela já tinha").toBe(OTHER_PHONE);
    expect(h.leads[0]!.contact_id).toBe(withNumber.id);
    expect(eventsOfPhone(), "não houve transição: o contato já tinha número").toHaveLength(0);
  });

  it("unprecedented phone number + nobody's email: new contact is born with both", async () => {
    const r = await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(r.status).toBe(200);
    expect(h.contatos).toHaveLength(1);
    expect(h.contatos[0]).toMatchObject({ email: EMAIL, phone_number: PHONE });
    expect(eventsOfPhone(), "o contato NASCEU com número: não é transição").toHaveLength(0);
  });
});

describe("phone number that already belongs to another organization contact", () => {
  it("⭐ does not overwrite anyone, does not emit an event and the capture does NOT die", async () => {
    const doEmail = contact({ name: "Maria Teste", email: EMAIL });
    const doWhats = contact({ name: "Maria (WhatsApp)", phone_number: PHONE });

    const r = await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(r.status, "a captação foi derrubada por uma disputa de identidade").toBe(200);
    expect(h.contatos).toHaveLength(2);
    expect(doEmail.phone_number, "o número do outro contato foi copiado").toBeNull();
    expect(doWhats.email, "o e-mail do outro contato foi copiado").toBeNull();
    expect(h.leads[0]!.contact_id, "o card deveria seguir o dono do telefone").toBe(doWhats.id);
    expect(eventsOfPhone()).toHaveLength(0);

    const logged = errorOfRecordingLogged();
    expect(logged.length, "o 23505 da gravação saiu em silêncio").toBeGreaterThan(0);
    expect(String(logged[0]!.ctx?.errorMessage)).toContain("uniq_contacts_org_email");
  });

  it("⭐ run: number is taken between reading and writing — 23505 treated, capture follows", async () => {


    const doEmail = contact({ name: "Maria Teste", email: EMAIL });
    h.aoGravar = (values) => {
      if (values.phone_number === PHONE)
        contact({ name: "Outra pessoa", phone_number: PHONE });
    };

    const r = await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(r.status, "a captação morreu na disputa pelo telefone").toBe(200);
    expect(h.contatos[0]!.phone_number, "o número foi gravado por cima do concorrente").toBeNull();
    expect(h.leads[0]!.contact_id, "o card perdeu o contato por causa da corrida").toBe(doEmail.id);
    expect(eventsOfPhone(), "anunciou um telefone que NÃO foi gravado").toHaveLength(0);
    const logged = errorOfRecordingLogged();
    expect(logged.length, "o 23505 da gravação saiu em silêncio").toBeGreaterThan(0);
    expect(String(logged[0]!.ctx?.errorMessage)).toContain("uniq_contacts_org_phone");

    expect(h.leads).toHaveLength(1);
  });
});

describe("the email that arrives later, with the same phone number", () => {
  it("complete the contact found on the phone when he does not have an email", async () => {
    const doWhats = contact({ name: "Maria Teste", phone_number: PHONE });

    const r = await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(r.status).toBe(200);
    expect(h.contatos).toHaveLength(1);
    expect(h.contatos[0]!.id).toBe(doWhats.id);
    expect(h.contatos[0]!.email).toBe(EMAIL);
    expect(h.leads[0]!.contact_id).toBe(doWhats.id);
  });
});

describe("contact outside operation is not completed", () => {
  it("PERSONAL contact found via email does not receive a telephone number, and no events are announced", async () => {
    const personal = contact({ name: "Maria Teste", email: EMAIL, is_personal: true });

    await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(personal.phone_number, "a captação alterou um contato pessoal").toBeNull();
    expect(eventsOfPhone()).toHaveLength(0);
  });

  it("PERSONAL contact found by phone does not receive email", async () => {
    const personal = contact({ name: "Maria Teste", phone_number: PHONE, is_personal: true });

    await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(personal.email, "a captação alterou um contato pessoal").toBeNull();
  });

  it("ANONYMIZED contact will not be filled in again by form", async () => {
    const titular = contact({
      name: "Cliente Anonimizado #1",
      phone_number: PHONE,
      is_anonymized: true,
    });

    await send({ nome: "Maria Teste", email: EMAIL, telefone: PHONE });

    expect(titular.email, "a captação preencheu a ficha de um titular anonimizado").toBeNull();
  });
});
