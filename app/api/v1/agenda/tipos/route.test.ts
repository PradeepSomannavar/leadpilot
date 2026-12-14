import { DEFAULT_CHANNEL_PROVIDER, CHANNEL_PROVIDER_WACALLS } from "@/lib/channels/capabilities";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { listServiceTypes } from "@/lib/calendar/query";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/calendar/query", () => ({ listServiceTypes: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

import { createAdminClient } from "@/lib/supabase/admin";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER = "11111111-1111-4111-8111-111111111111";
const ORG_TYPE = "44444444-4444-4444-8444-444444444444";
const OTHER_TYPE = "55555555-5555-4555-8555-555555555555";

interface Row {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  reminder_enabled: boolean;
  reminder_minutes_before: number;
  [k: string]: unknown;
}

function row(over: Partial<Row> & { id: string; organization_id: string }): Row {
  return {
    name: "Consultation",
    slug: `slug-${over.id}`,
    // As returned by the database since 0194: disabled, with 1,440 minutes stored.
    reminder_enabled: false,
    reminder_minutes_before: 1440,
    ...over,
  };
}

/** Every write that reached the database, along with its filters. */
interface Write {
  op: "insert" | "update";
  campos: Record<string, unknown>;
  filtros: Record<string, unknown>;
}

function makeAdmin(
  typeRows: Row[],
  channels: Array<Record<string, unknown>> = [],
  templates: Array<Record<string, unknown>> = [],
) {
  const writes: Write[] = [];

  function builder() {
    const filters: Record<string, unknown> = {};
    let op: "insert" | "update" | null = null;
    let fields: Record<string, unknown> = {};

    function resolver(): { data: unknown; error: null } {
      if (op === "insert") {
        writes.push({ op, campos: fields, filtros: filters });
        const newTarget = row({
          id: "66666666-6666-4666-8666-666666666666",
          organization_id: String(fields.organization_id),
          ...(fields as Partial<Row>),
        });
        typeRows.push(newTarget);
        return { data: { id: newTarget.id, slug: newTarget.slug }, error: null };
      }
      writes.push({ op: "update", campos: fields, filtros: filters });
      const target = typeRows.filter((l) =>
        Object.entries(filters).every(([k, v]) => (l as Record<string, unknown>)[k] === v),
      );
      for (const l of target) Object.assign(l, fields);
      return { data: target[0] ? { id: target[0].id } : null, error: null };
    }

    const api = {
      insert(v: Record<string, unknown>) {
        op = "insert";
        fields = v;
        return api;
      },
      update(v: Record<string, unknown>) {
        op = "update";
        fields = v;
        return api;
      },
      eq(column: string, value: unknown) {
        filters[column] = value;
        return api;
      },
      select() {
        return api;
      },
      single: async () => resolver(),
      maybeSingle: async () => resolver(),
    };
    return api;
  }

  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      if (table === "channel_sessions") {
        const filters: Record<string, unknown> = {};
        const c = {
          select: () => c,
          eq(k: string, v: unknown) { filters[k] = v; return c; },
          maybeSingle: async () => ({ data: channels.find((r) => Object.entries(filters).every(([k,v]) => r[k] === v)) ?? null, error: null }),
        };
        return c;
      }
      if (table === "meta_templates") {
        const filters: Record<string, unknown> = {};
        const c = {
          select: () => c,
          eq(k: string, v: unknown) { filters[k] = v; return c; },
          maybeSingle: async () => ({ data: templates.find((r) => Object.entries(filters).every(([k,v]) => r[k] === v)) ?? null, error: null }),
        };
        return c;
      }
      expect(table, "a rota mexeu em outra tabela").toBe("calendar_event_types");
      return builder();
    },
  } as unknown as ReturnType<typeof createAdminClient>);

  return { escritas: writes };
}

function authOk(role: "manager" | "admin" = "manager"): void {
  const user: AuthUser = {
    id: USER,
    email: "manager@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user, org: { orgId: ORG, name: "Org", role } });
}

function req(metodo: "POST" | "PATCH", body: unknown) {
  return new NextRequest("http://localhost/api/v1/agenda/tipos", {
    method: metodo,
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

async function errorBody(res: Response) {
  return (await res.json()) as { error: { code: string; message: string } };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/agenda/tipos — reminder settings when creating a type", () => {
  it("enables the requested reminder, and the value REACHES the database", async () => {
    authOk();
    const typeRows: Row[] = [];
    makeAdmin(typeRows);
    const { POST } = await import("./route");

    const res = await POST(
      req("POST", {
        name: "Follow-up",
        category: "retorno",
        duration_minutes: 15,
        location_kind: "in_person",
        reminder_enabled: true,
        reminder_minutes_before: 60,
      }),
    );

    expect(res.status).toBe(201);
    // The ROW, not the schema: a handler that validated and discarded the
    // field would still return 201.
    expect(typeRows[0]?.reminder_enabled).toBe(true);
    expect(typeRows[0]?.reminder_minutes_before).toBe(60);
  });

  it("without the field, INSERT omits it — the database default remains authoritative", async () => {
    authOk();
    const typeRows: Row[] = [];
    const db = makeAdmin(typeRows);
    const { POST } = await import("./route");

    await POST(
      req("POST", {
        name: "Consultation",
        category: "consulta",
        duration_minutes: 30,
        location_kind: "in_person",
      }),
    );

    expect(Object.keys(db.escritas[0]?.campos ?? {})).not.toContain("reminder_enabled");
    expect(Object.keys(db.escritas[0]?.campos ?? {})).not.toContain("reminder_minutes_before");
  });
});

describe("PATCH /api/v1/agenda/tipos — enable and disable later", () => {
  it("enables the reminder for an existing type", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(
      req("PATCH", { id: ORG_TYPE, reminder_enabled: true, reminder_minutes_before: 120 }),
    );

    expect(res.status).toBe(200);
    expect(typeRows[0]?.reminder_enabled).toBe(true);
    expect(typeRows[0]?.reminder_minutes_before).toBe(120);
  });

  it("disabling does NOT erase the stored lead time", async () => {
    authOk();
    const typeRows = [
      row({ id: ORG_TYPE, organization_id: ORG, reminder_enabled: true, reminder_minutes_before: 90 }),
    ];
    makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    await PATCH(req("PATCH", { id: ORG_TYPE, reminder_enabled: false }));

    expect(typeRows[0]?.reminder_enabled).toBe(false);
    expect(typeRows[0]?.reminder_minutes_before).toBe(90);
  });

  it("saves custom text, and a blank string RESTORES the default", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const wrote = await PATCH(
      req("PATCH", { id: ORG_TYPE, reminder_body: "  Oi {{nome}}, te espero {{hora}}.  " }),
    );
    expect(wrote.status).toBe(200);
    expect(typeRows[0]?.reminder_body).toBe("Oi {{nome}}, te espero {{hora}}.");

    const limpou = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_body: "   " }));
    expect(limpou.status).toBe(200);
    expect(typeRows[0]?.reminder_body).toBeNull();
    expect(db.escritas.at(-1)?.campos).toMatchObject({ reminder_body: null });
  });

  it("rejects text longer than 1,000 characters without writing", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_body: "x".repeat(1001) }));

    expect(res.status).toBe(422);
    const responseBody = await errorBody(res);
    expect(responseBody.error.message).toMatch(/1000/);
    expect(db.escritas).toEqual([]);
  });

  it("saves text for each additional reminder and accepts more than three", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const extras = [180, 120, 60, 30];
    const res = await PATCH(
      req("PATCH", {
        id: ORG_TYPE,
        reminder_enabled: true,
        reminder_minutes_before: 1440,
        reminder_extra_offsets_minutes: extras,
        reminder_body: "Amanhã",
        reminder_bodies: { "180": "Falta pouco", "60": "Tô chegando" },
      }),
    );

    expect(res.status).toBe(200);
    expect(typeRows[0]?.reminder_extra_offsets_minutes).toEqual(extras);
    expect(typeRows[0]?.reminder_bodies).toEqual({ "180": "Falta pouco", "60": "Tô chegando" });
    expect(db.escritas.at(-1)?.campos).toMatchObject({
      reminder_extra_offsets_minutes: extras,
      reminder_bodies: { "180": "Falta pouco", "60": "Tô chegando" },
    });
  });

  it("rejects the 21st extra — a safety limit, not a product limit", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const extras = Array.from({ length: 21 }, (_, i) => 15 + i * 15);
    const res = await PATCH(
      req("PATCH", { id: ORG_TYPE, reminder_extra_offsets_minutes: extras }),
    );

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });
});

describe("accepted range — intentionally narrower than the database CHECK", () => {
  it.each([
    ["0 minutos — nunca dispara", 0],
    ["14 minutos — abaixo de três ciclos do cron", 14],
    ["10 dias — mais que o teto de 7", 14_400],
    ["30 dias — a borda do CHECK do banco", 43_200],
  ])("rejects %s with 422, with the reminder validation message, and WITHOUT writing", async (_name, minutes) => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_minutes_before: minutes }));

    expect(res.status).toBe(422);
    const responseBody = await errorBody(res);
    expect(responseBody.error.code).toBe("validation_failed");
    expect(responseBody.error.message, "the refusal must use the reminder's custom message, not Zod's default").toMatch(/reminder/i);
    expect(db.escritas, "recusou e escreveu mesmo assim").toEqual([]);
    expect(typeRows[0]?.reminder_minutes_before).toBe(1440);
  });

  it.each([
    ["o piso", 15],
    ["o teto", 10_080],
  ])("accepts %s within the range", async (_name, minutes) => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_minutes_before: minutes }));

    expect(res.status).toBe(200);
    expect(typeRows[0]?.reminder_minutes_before).toBe(minutes);
  });

  it("rejects a value that is not an integer", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_minutes_before: "60" }));

    expect(res.status).toBe(422);
    expect(db.escritas).toEqual([]);
  });
});

describe("organization isolation", () => {
  it("organization A cannot enable a reminder for organization B's type", async () => {
    authOk();
    const fromOther = row({ id: OTHER_TYPE, organization_id: OTHER_ORG });
    const typeRows = [fromOther];
    makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(
      req("PATCH", { id: OTHER_TYPE, reminder_enabled: true, reminder_minutes_before: 30 }),
    );

    expect(res.status).toBe(404);
    expect(fromOther.reminder_enabled, "a organização A ligou o lembrete da B").toBe(false);
    expect(fromOther.reminder_minutes_before).toBe(1440);
  });

  it("updating requires manager access", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "sem permissão", 403, {}),
    });
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");

    const res = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_enabled: true }));

    expect(res.status).toBe(403);
    expect(db.escritas).toEqual([]);
    // The test above would also reject if the route required `viewer` — the
    // assertion on the argument verifies the required role.
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });
});

describe("GET /api/v1/agenda/tipos", () => {
  it("returns the reminder state — without it, the screen can request changes but cannot read the state", async () => {
    authOk();
    makeAdmin([]);
    vi.mocked(listServiceTypes).mockResolvedValue({
      ok: true,
      tipos: [
        {
          id: ORG_TYPE,
          nome: "Consultation",
          slug: "consulta",
          descricao: null,
          categoria: "consulta",
          duracaoMin: 30,
          localKind: "in_person",
          localDetalhes: null,
          precisaConfirmacao: false,
          ativo: true,
          donoPadraoId: USER,
          bufferAntesMin: 0,
          bufferDepoisMin: 0,
          antecedenciaMinimaMin: 120,
          janelaDeAgendamentoDias: 60,
          lembreteLigado: true,
          levarDadosDoNegocio: true,
          lembreteAntecedenciaMin: 180,
          lembreteDegrausExtras: [],
          lembreteMensagem: "Oi {{nome}}, te espero {{dia}} às {{hora}}.",
          lembreteMensagens: {},
          precoPadraoCents: null,
        },
      ],
    });

    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/agenda/tipos"));

    expect(res.status).toBe(200);
    const responseBody = (await res.json()) as {
      data: Array<{
        reminder_enabled: boolean;
        reminder_minutes_before: number;
        reminder_body: string | null;
        reminder_bodies: Record<string, string>;
        levar_dados_do_negocio: boolean;
      }>;
    };
    expect(responseBody.data[0]?.reminder_enabled).toBe(true);
    expect(responseBody.data[0]?.levar_dados_do_negocio).toBe(true);
    expect(responseBody.data[0]?.reminder_minutes_before).toBe(180);
    expect(responseBody.data[0]?.reminder_body).toBe("Oi {{nome}}, te espero {{dia}} às {{hora}}.");
    expect(responseBody.data[0]?.reminder_bodies).toEqual({});
  });
});


describe("include deal details in Google — the type setting", () => {
  it("without the field, INSERT omits it", async () => {
    authOk();
    const db = makeAdmin([]);
    const { POST } = await import("./route");
    await POST(req("POST", { name: "Meeting", category: "reuniao", duration_minutes: 30, location_kind: "google_meet" }));
    expect(Object.keys(db.escritas[0]?.campos ?? {})).not.toContain("levar_dados_do_negocio");
  });

  it("PATCH enables and disables it, and the value REACHES the row", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG, levar_dados_do_negocio: false })];
    makeAdmin(typeRows);
    const { PATCH } = await import("./route");
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, levar_dados_do_negocio: true }))).status).toBe(200);
    expect(typeRows[0]?.levar_dados_do_negocio).toBe(true);
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, levar_dados_do_negocio: false }))).status).toBe(200);
    expect(typeRows[0]?.levar_dados_do_negocio).toBe(false);
  });

  it("rejects a non-boolean value without writing", async () => {
    authOk();
    const typeRows = [row({ id: ORG_TYPE, organization_id: ORG, levar_dados_do_negocio: false })];
    const db = makeAdmin(typeRows);
    const { PATCH } = await import("./route");
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, levar_dados_do_negocio: "sim" }))).status).toBe(422);
    expect(db.escritas).toHaveLength(0);
    expect(typeRows[0]?.levar_dados_do_negocio).toBe(false);
  });
});

describe("reminder channel in the type API", () => {
  const CHANNEL = "77777777-7777-4777-8777-777777777777";
  it("PATCH saves the organization channel and allows clearing it to automatic", async () => {
    authOk();
    const rows = [row({ id: ORG_TYPE, organization_id: ORG })];
    makeAdmin(rows, [{ id: CHANNEL, organization_id: ORG, provider: DEFAULT_CHANNEL_PROVIDER, archived_at: null }]);
    const { PATCH } = await import("./route");
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, reminder_channel_session_id: CHANNEL }))).status).toBe(200);
    expect(rows[0]?.reminder_channel_session_id).toBe(CHANNEL);
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, reminder_channel_session_id: null }))).status).toBe(200);
    expect(rows[0]?.reminder_channel_session_id).toBeNull();
  });
  it.each([
    { organization_id: OTHER_ORG }, { archived_at: "2026-10-01T00:00:00Z" }, { provider: CHANNEL_PROVIDER_WACALLS },
  ])("rejects channel %j before writing", async (patch) => {
    authOk();
    const { escritas: writes } = makeAdmin([row({ id: ORG_TYPE, organization_id: ORG })], [
      { id: CHANNEL, organization_id: ORG, provider: DEFAULT_CHANNEL_PROVIDER, archived_at: null, ...patch },
    ]);
    const { PATCH } = await import("./route");
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, reminder_channel_session_id: CHANNEL }))).status).toBe(422);
    expect(writes).toHaveLength(0);
  });
  it("POST validates and saves the setting on creation", async () => {
    authOk(); const rows: Row[] = [];
    makeAdmin(rows, [{ id: CHANNEL, organization_id: ORG, provider: DEFAULT_CHANNEL_PROVIDER, archived_at: null }]);
    const { POST } = await import("./route");
    expect((await POST(req("POST", { name: "Design", category: "procedimento", duration_minutes: 30, location_kind: "in_person", reminder_channel_session_id: CHANNEL }))).status).toBe(201);
    expect(rows[0]?.reminder_channel_session_id).toBe(CHANNEL);
  });
});

describe("out-of-window reminder template in the type API", () => {
  const CHANNEL = "77777777-7777-4777-8777-777777777777";
  const OTHER_CHANNEL = "88888888-8888-4888-8888-888888888888";
  const TEMPLATE = "99999999-9999-4999-8999-999999999999";
  const template = (over: Record<string, unknown> = {}) => ({
    id: TEMPLATE,
    organization_id: ORG,
    channel_session_id: CHANNEL,
    name: "lembrete_da_consulta",
    language: "pt_BR",
    parameter_format: "POSITIONAL",
    components: [{ type: "BODY", text: "Oi {{1}}, sua consulta: {{2}}." }],
    ...over,
  });
  const orgChannel = { id: CHANNEL, organization_id: ORG, provider: DEFAULT_CHANNEL_PROVIDER, archived_at: null };

  it("PATCH saves the organization template and allows clearing it", async () => {
    authOk();
    const rows = [row({ id: ORG_TYPE, organization_id: ORG })];
    makeAdmin(rows, [orgChannel], [template()]);
    const { PATCH } = await import("./route");
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, reminder_meta_template_id: TEMPLATE }))).status).toBe(200);
    expect(rows[0]?.reminder_meta_template_id).toBe(TEMPLATE);
    // Accept when using the same number as the request and owning the template.
    expect(
      (await PATCH(req("PATCH", { id: ORG_TYPE, reminder_channel_session_id: CHANNEL, reminder_meta_template_id: TEMPLATE }))).status,
    ).toBe(200);
    expect((await PATCH(req("PATCH", { id: ORG_TYPE, reminder_meta_template_id: null }))).status).toBe(200);
    expect(rows[0]?.reminder_meta_template_id).toBeNull();
  });

  it.each([
    ["de outra organização", { organization_id: OTHER_ORG }],
    ["com variável nomeada", { parameter_format: "NAMED", components: [{ type: "BODY", text: "Oi {{nome}}" }] }],
    ["com mídia no cabeçalho", { components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Oi {{1}}" }] }],
    ["com mais de quatro variáveis", { components: [{ type: "BODY", text: "{{1}} {{2}} {{3}} {{4}} {{5}}" }] }],
  ])("rejects template %s before writing", async (_case, over) => {
    authOk();
    const { escritas: writes } = makeAdmin([row({ id: ORG_TYPE, organization_id: ORG })], [orgChannel], [template(over)]);
    const { PATCH } = await import("./route");
    const res = await PATCH(req("PATCH", { id: ORG_TYPE, reminder_meta_template_id: TEMPLATE }));
    expect(res.status).toBe(422);
    expect((await errorBody(res)).error.code).toBe("validation_failed");
    expect(writes).toHaveLength(0);
  });

  it("rejects a template from a DIFFERENT number than the request — reminders never switch numbers", async () => {
    authOk();
    const { escritas: writes } = makeAdmin(
      [row({ id: ORG_TYPE, organization_id: ORG })],
      [orgChannel],
      [template({ channel_session_id: OTHER_CHANNEL })],
    );
    const { PATCH } = await import("./route");
    const res = await PATCH(
      req("PATCH", { id: ORG_TYPE, reminder_channel_session_id: CHANNEL, reminder_meta_template_id: TEMPLATE }),
    );
    expect(res.status).toBe(422);
    expect((await errorBody(res)).error.message).toMatch(/The chosen template belongs to another number\./);
    expect(writes).toHaveLength(0);
  });

  it("POST validates and saves the template when creating the type", async () => {
    authOk();
    const rows: Row[] = [];
    makeAdmin(rows, [orgChannel], [template()]);
    const { POST } = await import("./route");
    const res = await POST(
      req("POST", { name: "Follow-up", category: "retorno", duration_minutes: 15, location_kind: "in_person", reminder_meta_template_id: TEMPLATE }),
    );
    expect(res.status).toBe(201);
    expect(rows[0]?.reminder_meta_template_id).toBe(TEMPLATE);
  });
});
