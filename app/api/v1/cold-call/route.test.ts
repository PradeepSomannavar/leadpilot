import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
/** The Kong 2.8.1 limit measured: above this point the URL exceeds 8,192 B and returns 414. */
const MURO_DO_KONG = 187;

type Row = Record<string, unknown>;
type QueryResponse = { data: Row[] | null; error: { message: string } | null };

/** A fake PostgREST that really filters and rejects large `.in()` lists like Kong. */
function fakeDatabase(tables: Record<string, Row[]>, failOnTable?: string) {
  const tamanhosDoIn: Record<string, number[]> = {};
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let recusada = failOnTable === table;
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      eq: (column: string, value: unknown) => {
        rows = rows.filter((l) => l[column] === value);
        return query;
      },
      in: (column: string, values: readonly unknown[]) => {
        (tamanhosDoIn[table] ??= []).push(values.length);
        if (values.length >= MURO_DO_KONG) recusada = true;
        rows = rows.filter((l) => values.includes(l[column]));
        return query;
      },
      then: <R>(resolver: (r: QueryResponse) => R) =>
        Promise.resolve(
          recusada ? { data: null, error: { message: "414 Request-URI Too Large" } } : { data: rows, error: null },
        ).then(resolver),
    };
    return query;
  };
  return { from, tamanhosDoIn };
}

const uuid = (prefix: number, i: number) =>
  `${String(prefix).padStart(8, "0")}-0000-4000-8000-${String(i).padStart(12, "0")}`;

function queue(count: number, contactData: (i: number) => Row = () => ({})) {
  const leads = Array.from({ length: count }, (_, i) => ({
    id: uuid(1, i),
    organization_id: ORG,
    pipeline_id: "funil",
    status: "open",
    title: `Lead ${i}`,
    description: null,
    tags: [],
    stage_id: "etapa-fila",
    contact_id: uuid(2, i),
    owner_user_id: null,
    created_at: "2026-11-01T00:00:00Z",
  }));
  const contacts = leads.map((l, i) => ({
    id: l.contact_id,
    organization_id: ORG,
    // "Contato 12" is the technical label that `nomeDoContato` discards; use a real person's name.
    name: `Pessoa ${i}`,
    display_name: null,
    phone_number: `+55119${String(i).padStart(8, "0")}`,
    is_anonymized: false,
    is_blocked: false,
    is_personal: false,
    ...contactData(i),
  }));
  return {
    crm_pipelines: [
      { id: "funil", organization_id: ORG, is_archived: false, name: "Cold Call", settings: { cold_call: { ativo: true, roteiro: "" } } },
    ],
    crm_stages: [{ id: "etapa-fila", organization_id: ORG, pipeline_id: "funil", slug: "na-fila", name: "In queue" }],
    crm_leads: leads,
    contacts,
    crm_lead_activities: [
      { organization_id: ORG, type: "cold_call_result", lead_id: leads[count - 1]!.id, performed_at: "2026-11-02T10:00:00Z", payload: { resultado: "nao_atendeu" } },
    ],
    conversations: [],
  };
}

async function readQueue() {
  const response = await GET();
  return { status: response.status, corpo: (await response.json()) as { data?: { leads: Row[] }; error?: { code: string } } };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isModuleEnabled).mockResolvedValue(true);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, org: { orgId: ORG }, user: { id: "u", idioma: "pt-BR" } } as never);
});

describe("the module is disabled", () => {
  it("returns 404 without reading the pipeline", async () => {
    vi.mocked(isModuleEnabled).mockResolvedValue(false);
    const database = fakeDatabase(queue(3));
    vi.mocked(createClient).mockResolvedValue(database as never);
    const { status, corpo: body } = await readQueue();
    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
    expect(vi.mocked(isModuleEnabled).mock.calls[0]![1]).toBe("cold_call");
  });

  it("an unauthorized user receives the auth rejection before the module is checked", async () => {
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: NextResponse.json({}, { status: 401 }) } as never);
    const { status } = await readQueue();
    expect(status).toBe(401);
    expect(isModuleEnabled).not.toHaveBeenCalled();
  });
});

describe("a queue with more than 200 leads", () => {
  it("every lead includes a name, phone, and history, and no `.in()` exceeds Kong's limit", async () => {
    const database = fakeDatabase(queue(250));
    vi.mocked(createClient).mockResolvedValue(database as never);
    const { status, corpo: body } = await readQueue();
    expect(status).toBe(200);
    const leads = body.data!.leads;
    expect(leads).toHaveLength(250);
    expect(leads.every((l) => typeof l.contato_nome === "string" && typeof l.telefone === "string")).toBe(true);
    expect(leads[249]!.tentativas).toBe(1);
    // Control: the probe observed the batches, and all remained below the limit.
    const batchSizes = Object.values(database.tamanhosDoIn).flat();
    expect(batchSizes.length).toBeGreaterThan(3);
    expect(Math.max(...batchSizes)).toBeLessThan(MURO_DO_KONG);
  });

  it("a query error fails the queue with 500 instead of returning a lead without a name", async () => {
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(queue(5), "contacts") as never);
    const { status, corpo: body } = await readQueue();
    expect(status).toBe(500);
    expect(body.error?.code).toBe("internal_error");
  });
});

describe("contacts who cannot receive calls are marked", () => {
  it("blocked, personal, and anonymized contacts have a reason; the others do not", async () => {
    const states: Row[] = [{ is_blocked: true }, { is_personal: true }, { is_anonymized: true }, {}];
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(queue(4, (i) => states[i]!)) as never);
    const { corpo: body } = await readQueue();
    expect(body.data!.leads.map((l) => l.nao_ligar)).toEqual(["bloqueado", "pessoal", "anonimizado", null]);
  });

  it("those contacts arrive without phone, email, address, or conversation; a regular lead arrives with all fields", async () => {
    const states: Row[] = [{ is_blocked: true }, { is_personal: true }, { is_anonymized: true }, {}];
    const base = queue(4, (i) => ({
      email: `pessoa${i}@exemplo.com`,
      street: "Rua A",
      number: "10",
      district: "Centro",
      city: "Recife",
      state: "PE",
      ...states[i],
    }));
    const tables = {
      ...base,
      conversations: base.contacts.map((c, i) => ({
        id: `conversa-${i}`,
        organization_id: ORG,
        contact_id: c.id,
        last_message_at: "2026-11-02T09:00:00Z",
      })),
    };
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(tables) as never);
    const { corpo: body } = await readQueue();
    const leads = body.data!.leads;
    const contactData = (l: Row) => ({ telefone: l.telefone, email: l.email, endereco: l.endereco, conversa_id: l.conversa_id });

    for (const l of leads.slice(0, 3)) {
      expect(contactData(l)).toEqual({ telefone: null, email: null, endereco: null, conversa_id: null });
      // The name and reason remain: this is what the screen shows under "Do not call · reason".
      expect(l.titulo).toBeTruthy();
      expect(l.nao_ligar).not.toBeNull();
    }
    expect(contactData(leads[3]!)).toEqual({
      telefone: "+5511900000003",
      email: "pessoa3@exemplo.com",
      endereco: "Rua A, 10 - Centro - Recife - PE",
      conversa_id: "conversa-3",
    });
  });
});
