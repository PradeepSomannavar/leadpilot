import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));

import { collectExportData } from "@/lib/lgpd/export-collector";

type Row = Record<string, unknown>;
const ORG = "tenant-a";
const OTHER_ORG = "tenant-b";
const CONTACT = "contact-a";
const OTHER_CONTACT = "contact-b";
const request = {
  organizationId: ORG,
  requestId: "export-1",
  contactId: CONTACT,
  externalCustomerId: null,
  pais: "BR",
};
let rows: Record<string, Row[]>;
let consulted: string[];

let errorOfTable: { code: string; message: string } | null = null;

function query(tableLocal: string): unknown {
  const target = new ReadQuery(tableLocal);
  const q: unknown = new Proxy(target, {
    get(obj, prop) {
      if (prop === "then")
        return (ok: (v: unknown) => unknown, errorLocal: (e: unknown) => unknown) =>
          obj.execute().then(ok, errorLocal);
      const valueLocal = (obj as unknown as Record<string | symbol, unknown>)[prop];
      if (typeof valueLocal === "function")
        return (...args: unknown[]) => {
          const r = valueLocal.apply(obj, args);
          return r === obj ? q : r;
        };
      if (valueLocal !== undefined) return valueLocal;
      return () => q;
    },
  });
  return q;
}

class ReadQuery {
  columns = "";
  filters: [string, unknown][] = [];
  constructor(readonly table: string) {}
  select(columns: string) {
    this.columns = columns;
    return this;
  }
  eq(key: string, value: unknown) {
    this.filters.push([key, value]);
    return this;
  }
  in(key: string, values: unknown[]) {
    this.ins.push([key, values]);
    return this;
  }
  order() {
    return this;
  }
  limit(limit: number) {
    this.page = [0, limit - 1];
    return this;
  }
  range(from: number, to: number) {
    this.page = [from, to];
    return this;
  }
  page: [number, number] = [0, 100000];
  ins: [string, unknown[]][] = [];
  async maybeSingle() {
    const result = await this.execute();
    return { ...result, data: result.data?.[0] ?? null };
  }
  then(resolve: (result: unknown) => unknown, reject?: (error: unknown) => unknown) {
    return this.execute().then(resolve, reject);
  }
  async execute() {
    consulted.push(this.table);
    if (this.table === "calendar_waitlist" && errorOfTable) return { data: null, error: errorOfTable };
    const data = (rows[this.table] ?? [])
      .filter((row) => this.filters.every(([key, value]) => row[key] === value))
      .filter((row) => this.ins.every(([key, values]) => values.includes(row[key])))
      .slice(this.page[0], this.page[1] + 1)
      .map((row) =>
        Object.fromEntries(
          this.columns
            .split(",")
            .map((column) => column.trim())
            .map((column) => [column, row[column]]),
        ),
      );
    return { data, error: null };
  }
}

const registration = (org: string, contact: string, extra: Row = {}): Row => ({
  id: `${org}-${contact}`,
  organization_id: org,
  contact_id: contact,
  event_type_id: "servico-a",
  owner_user_id: null,
  janelas: [{ dow: 1, inicio: "08:00", fim: "12:00" }],
  antecedencia_minima_horas: 24,
  valido_ate: null,
  urgencia: 2,
  status: "waiting",
  oferta_appointment_id: null,
  oferta_expira_em: null,
  ofertada_em: null,
  observacoes: "prefere manhã, falar com a Ana",
  created_by_kind: "contact",
  created_by_user_id: null,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
  ...extra,
});

beforeEach(() => {
  errorOfTable = null;
  consulted = [];
  rows = {
    organizations: [
      { id: ORG, legal_name: "Clínica Teste", display_name: "Test", dpo_email: null },
    ],
    contacts: [
      { id: CONTACT, organization_id: ORG, name: "Data subject", created_at: "2026-01-01T00:00:00Z" },
    ],
    calendar_waitlist: [
      registration(ORG, CONTACT),
      registration(ORG, OTHER_CONTACT, { id: "do-vizinho", observacoes: "VIZINHO" }),
      registration(OTHER_ORG, CONTACT, { id: "da-outra-org", observacoes: "OUTRA-ORG" }),
    ],
  };
  mock.admin.mockReturnValue({ from: query });
});

describe("LGPD: the waiting list for the access request (migration 0771)", () => {
  it("delivers the holder's registration, with the note that anonymization erases", async () => {
    const payload = await collectExportData(request);
    expect(consulted).toContain("calendar_waitlist");
    expect(payload.calendar_waitlist).toEqual([
      expect.objectContaining({
        id: `${ORG}-${CONTACT}`,
        event_type_id: "servico-a",
        status: "waiting",
        urgencia: 2,
        antecedencia_minima_horas: 24,
        janelas: [{ dow: 1, inicio: "08:00", fim: "12:00" }],
        observacoes: "prefere manhã, falar com a Ana",
      }),
    ]);

    expect(payload.calendar_waitlist?.[0]).not.toHaveProperty("owner_user_id");
    expect(payload.calendar_waitlist?.[0]).not.toHaveProperty("created_by_user_id");
  });

  it("registration from another contact or another organization never appears", async () => {
    const payload = await collectExportData(request);
    const texts = JSON.stringify(payload.calendar_waitlist);
    expect(texts).not.toContain("VIZINHO");
    expect(texts).not.toContain("OUTRA-ORG");
    expect(payload.calendar_waitlist).toHaveLength(1);
  });

  it("holder without registration: the section does not exist — the copy from before does not receive a key", async () => {
    rows.calendar_waitlist = [];
    const payload = await collectExportData(request);
    expect(payload.calendar_waitlist).toBeUndefined();

    expect(consulted).toContain("calendar_waitlist");
  });

  it.each(["42P01", "PGRST205"])("module not installed (%s): the section is empty and the export continues", async (code) => {
    errorOfTable = { code, message: "relation does not exist" };
    const payload = await collectExportData(request);
    expect(payload.calendar_waitlist).toBeUndefined();
  });

  it("another error does NOT become export complete: send it to the worker to try again", async () => {
    errorOfTable = { code: "57014", message: "statement timeout" };
    await expect(collectExportData(request)).rejects.toThrow("calendar_waitlist_load_failed");
  });
});
