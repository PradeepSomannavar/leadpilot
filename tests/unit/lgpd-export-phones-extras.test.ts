import { describe, expect, it, vi } from "vitest";

const ORG = "org-1";
const CONTACT = "c1";

const CONTACT_DATABASE = {
  id: CONTACT,
  name: "Data subject",
  display_name: "Data subject",
  address_book_name: null,
  email: null,
  phone_number: "+5511999998888",
  wa_lid: "lidPrincipal",
  cpf_encrypted: null,
  birthdate: null,
  is_blocked: false,
  is_anonymized: false,
  consent: {},
  tags: [],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-01-02T03:04:05.000Z",
  last_activity_at: null,
  first_service_at: null,
};

const EXTRA_DATABASE = {
  phone_number: "+5521977776666",
  tipo: "celular",
  whatsapp: "sim",
  rotulo: "Trabalho",
  origem: "fusao",
  wa_lid: "lidExtra",
  created_at: "2026-10-02T10:00:00.000Z",
};


const MESSAGES = [
  {
    id: "msg-principal",
    conversation_id: "conv-g",
    direction: "inbound",
    type: "text",
    status: "delivered",
    body: "oi, sou o principal",
    media_url: null,
    media_derived_text: null,
    sent_at: "2026-10-01T12:00:00.000Z",
    created_at: "2026-10-01T12:00:00.000Z",
    metadata: { group_sender: { name: "T", phone: "+5511999998888", lid: null } },
  },
  {
    id: "msg-extra-por-numero",
    conversation_id: "conv-g",
    direction: "inbound",
    type: "text",
    status: "delivered",
    body: "oi, falo pelo segundo número",
    media_url: null,
    media_derived_text: null,
    sent_at: "2026-10-03T12:00:00.000Z",
    created_at: "2026-10-03T12:00:00.000Z",
    metadata: { group_sender: { name: "T", phone: "+5521977776666", lid: null } },
  },
  {
    id: "msg-extra-por-lid",
    conversation_id: "conv-g",
    direction: "inbound",
    type: "text",
    status: "delivered",
    body: "oi, sem telefone no rótulo",
    media_url: null,
    media_derived_text: null,
    sent_at: "2026-10-04T12:00:00.000Z",
    created_at: "2026-10-04T12:00:00.000Z",
    metadata: { group_sender: { name: "T", phone: null, lid: "lidExtra" } },
  },
  {
    id: "msg-de-outro",
    conversation_id: "conv-g",
    direction: "inbound",
    type: "text",
    status: "delivered",
    body: "oi, sou outra pessoa",
    media_url: null,
    media_derived_text: null,
    sent_at: "2026-10-05T12:00:00.000Z",
    created_at: "2026-10-05T12:00:00.000Z",
    metadata: { group_sender: { name: "Other", phone: "+5511911112222", lid: "lidOutro" } },
  },
];


let extrasCurrent: Record<string, unknown>[] = [EXTRA_DATABASE as Record<string, unknown>];


function path(row: Record<string, unknown>, field: string): unknown {
  const parts = field.split(/->>?/);
  return parts.slice(1).reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[key];
    return undefined;
  }, row[parts[0]!]);
}

vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "" }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const org = { legal_name: "Org LTDA", display_name: "Org", country: null, timezone: "America/Sao_Paulo" };
    const query = (table: string): unknown => {
      let columns: string[] | null = null;
      const filtersIn: Array<{ campo: string; valores: unknown[] }> = [];
      const rowsLocal = (): Record<string, unknown>[] => {
        if (table === "contact_phones") return extrasCurrent;
        if (table !== "messages") return [];

        return MESSAGES.filter((m) =>
          filtersIn.every((f) => f.valores.includes(path(m as Record<string, unknown>, f.campo) as never)),
        ) as Record<string, unknown>[];
      };
      const rowSingle = (): Record<string, unknown> | null => {
        if (table === "organizations") return org;
        if (table !== "contacts" || columns === null) return null;
        const requests = columns;
        return Object.fromEntries(
          Object.entries(CONTACT_DATABASE).filter(([k]) => requests.includes(k)),
        ) as Record<string, unknown>;
      };
      const projetar = (rows: Record<string, unknown>[]) =>
        columns === null
          ? rows
          : rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => columns!.includes(k))));
      const q: unknown = new Proxy(
        {},
        {
          get(_, prop) {
            if (prop === "then")
              return (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) => {
                const data =
                  table === "organizations"
                    ? [org]
                    : table === "messages" || table === "contact_phones"
                      ? projetar(rowsLocal())
                      : [];
                return Promise.resolve({ data, error: null, count: 0 }).then(ok, error);
              };
            if (prop === "maybeSingle" || prop === "single")
              return async () => ({ data: rowSingle(), error: null });
            if (prop === "select")
              return (sel?: string) => {
                if (typeof sel === "string") columns = sel.split(",").map((c) => c.trim());
                return q;
              };
            if (prop === "in")
              return (field: string, values: unknown[]) => {
                filtersIn.push({ campo: field, valores: values });
                return q;
              };
            return () => q;
          },
        },
      );
      return q;
    };
    return { from: query, rpc: async () => ({ data: null, error: null }) };
  },
}));

import { collectExportData } from "@/lib/lgpd/export-collector";

describe("export LGPD: the extra telephone numbers on the list", () => {
  it("the data.json contact brings extras with type, WhatsApp, label, origin, lid and date", async () => {
    const p = await collectExportData({
      organizationId: ORG,
      requestId: "r1",
      contactId: CONTACT,
      externalCustomerId: null,
    });

    expect(p.contact?.phone_number).toBe("+5511999998888");
    expect(p.contact?.additional_phones).toEqual([
      {
        phone_number: "+5521977776666",
        tipo: "celular",
        whatsapp: "sim",
        rotulo: "Trabalho",
        origem: "fusao",
        wa_lid: "lidExtra",
        created_at: "2026-10-02T10:00:00.000Z",
      },
    ]);
  });

  it("the group message matched by the EXTRA number and the extra's id is included in the export", async () => {
    const p = await collectExportData({
      organizationId: ORG,
      requestId: "r2",
      contactId: CONTACT,
      externalCustomerId: null,
    });
    const ids = p.group_messages_authored.map((m) => m.id).sort();

    expect(ids).toEqual(["msg-extra-por-lid", "msg-extra-por-numero", "msg-principal"]);

    expect(ids).not.toContain("msg-de-outro");
  });

  it("token without extra does not get the additional_phones key (the data.json leaves as it did)", async () => {
    extrasCurrent = [];
    try {
      const p = await collectExportData({
        organizationId: ORG,
        requestId: "r3",
        contactId: CONTACT,
        externalCustomerId: null,
      });

      expect(p.contact?.phone_number).toBe("+5511999998888");
      expect("additional_phones" in (p.contact ?? {})).toBe(false);
    } finally {
      extrasCurrent = [EXTRA_DATABASE];
    }
  });
});
