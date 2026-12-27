import type * as SupportModule from "@/lib/impersonate/support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "33333333-3333-4333-8333-333333333333";

interface Writes {
  contacts: Record<string, unknown>[];
  leads: Array<{ id: string; patch: Record<string, unknown> }>;
  atividades: Record<string, unknown>[];
}

let written: Writes;

function db(
  contact: Record<string, unknown>,
  leads: Array<{ id: string; title: string | null }>,
  activities: Array<{ id: string; payload: unknown }> = [{ id: "atv-1", payload: { texto: "PII" } }],
  step?: { already_anonymized: boolean; anonymized_at: string | null; error?: { code: string; message: string } },
) {
  const customer = {
    from: (table: string) => ({
      select: () => {
        const filters: Array<[string, string | boolean]> = [];
        const q: Record<string, unknown> = {
          eq: (col: string, val: string | boolean) => {
            filters.push([col, val]);
            return q;
          },
          in: () => q,
          not: () => q,
          limit: () => q,
          maybeSingle: async () => ({ data: contact, error: null }),
          then: (r: (v: { data: unknown; error: null }) => unknown) => {
            const rows =
              table === "crm_leads" ? leads : table === "crm_lead_activities" ? activities : [];
            return Promise.resolve({ data: rows, error: null }).then(r);
          },
        };
        return q;
      },
      update: (patch: Record<string, unknown>) => {
        let target = "";
        const q: Record<string, unknown> = {
          eq: (col: string, val: string) => {
            if (col === "id" || col === "contact_id") target = val;
            return q;
          },
          in: (colLocal: string, vals: string[]) => {
            target = vals.join(",");
            return q;
          },
          then: (r: (v: unknown) => unknown) => {
            if (table === "contacts") written.contacts.push(patch);
            else if (table === "crm_leads") written.leads.push({ id: target, patch });
            else if (table === "crm_lead_activities") written.atividades.push({ ...patch, alvo: target });
            return Promise.resolve({ error: null }).then(r);
          },
        };
        return q;
      },
    }),
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name !== "fn_lgpd_anonymize_contact") return { error: null };
      expect(args).toEqual({ p_organization_id: ORG, p_contact_id: CONTACT });
      const data: NonNullable<typeof step> = step ?? { already_anonymized: contact.is_anonymized === true, anonymized_at: typeof contact.anonymized_at === "string" ? contact.anonymized_at : contact.is_anonymized ? null : "2026-09-06T12:00:00.000Z" };
      if (data.error) return { data: null, error: data.error };
      if (!data.already_anonymized) written.contacts.push({ name: null, is_anonymized: true });
      return { data, error: null };
    }),


    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
  };
  vi.mocked(createClient).mockResolvedValue(customer as never);
  return customer;
}

function contact(over: Record<string, unknown> = {}) {
  return {
    id: CONTACT,
    organization_id: ORG,
    is_anonymized: false,
    anonymized_at: null,
    ...over,
  };
}

async function anonymize() {
  vi.mocked(requireRole).mockResolvedValue({ ok: true } as never);
  const { POST } = await import("@/app/api/v1/lgpd/anonymize/route");
  const req = new NextRequest("http://localhost/api/v1/lgpd/anonymize", {
    method: "POST",
    body: JSON.stringify({ contact_id: CONTACT, justification: "pedido do titular por e-mail" }),
    headers: { "content-type": "application/json" },
  });
  const response = await POST(req);
  return { status: response.status, corpo: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  written = { contacts: [], leads: [], atividades: [] };
});

describe("anonymization cascade — resumption", () => {
  it("transactional step revalidates state after the mutex and preserves the date of another execution", async () => {
    const originalTime = "2026-08-01T10:00:00.000Z";
    const client = db(contact(), [{ id: "lead-pendente", title: "Budget" }], [], { already_anonymized: true, anonymized_at: originalTime });
    const result = await anonymize();
    expect(result.status).toBe(200);
    expect(client.rpc).toHaveBeenCalledWith("fn_lgpd_anonymize_contact", { p_organization_id: ORG, p_contact_id: CONTACT });
    expect(written.contacts).toEqual([]);
    expect(result.corpo.data).toMatchObject({ action: "resumed", anonymized_at: originalTime });
    expect(vi.mocked(audit).mock.calls.map(call => call[0].action)).toContain("lgpd.anonymize_catchup");
  });

  it("denial of authority in PRC stops cascade without declaring execution", async () => {
    db(contact(), [{ id: "lead-pendente", title: "Budget" }], [], { already_anonymized: false, anonymized_at: null, error: { code: "42501", message: "contact_anonymize_forbidden" } });
    const result = await anonymize();
    expect(result.status).toBe(403);
    expect(written).toEqual({ contacts: [], leads: [], atividades: [] });
    expect(audit).not.toHaveBeenCalled();
  });

  it("⭐ ALREADY anonymized contact with pending lead: the waterfall rotates what was missing", async () => {

    db(contact({ is_anonymized: true, anonymized_at: "2026-08-01T10:00:00.000Z" }), [
      { id: "lead-pendente", title: "Orçamento telhado do cliente" },
    ]);

    const r = await anonymize();

    expect(r.status).toBe(200);
    expect(
      written.leads.map((l) => l.id),
      "a lead do contato anonimizado continua com o título original — PII que a cascata prometeu remover",
    ).toContain("lead-pendente");
    expect(
      written.atividades.length,
      "as atividades do contato continuam não redigidas",
    ).toBeGreaterThan(0);
    expect(written.atividades[0]).toMatchObject({ payload: { redacted: true } });


    expect(written.contacts, "reescreveu contacts numa retomada").toEqual([]);
    expect(r.corpo.data.action).toBe("resumed");
  });

  it("resumption WITHOUT residue continues saying that nothing was missing", async () => {
    db(
      contact({ is_anonymized: true }),
      [{ id: "lead-ja-feita", title: "Orçamento (anonimizado)" }],
      [{ id: "atv-ja-feita", payload: { redacted: true } }],
    );

    const r = await anonymize();



    expect(r.corpo.data.action).toBe("already_anonymized");
    expect(written.leads).toEqual([]);
    expect(written.atividades, "reescreveu atividade já redigida").toEqual([]);
  });

  it("⭐ audit lists tables that were ACTUALLY touched", async () => {
    db(
      contact({ is_anonymized: true }),
      [{ id: "lead-ja-feita", title: "Orçamento (anonimizado)" }],
      [{ id: "atv-ja-feita", payload: { redacted: true } }],
    );

    await anonymize();

    const row = vi.mocked(audit).mock.calls.map((c) => c[0] as { action: string; metadata: Record<string, unknown> })
      .find((c) => c.action === "lgpd.anonymize_catchup");
    expect(row, "a retomada não auditou").toBeDefined();
    expect(
      row!.metadata.redacted_tables,
      "afirmou ter redigido tabelas que não tocou — sucesso declarado sobre trabalho não feito",
    ).toEqual([]);
  });

  it("⭐ running twice does not eat the title: anyone who already has the suffix is skipped", async () => {
    db(contact({ is_anonymized: true }), [
      { id: "lead-ja-feita", title: "Orçamento telhado (anonimizado)" },
    ]);

    await anonymize();

    expect(
      written.leads,
      'reescreveu uma lead já redigida — o retry produziria "... (an (anonimizado)"',
    ).toEqual([]);
  });

  it("the resumption leaves its own trail, it does not disguise itself as a first execution", async () => {
    db(contact({ is_anonymized: true }), [{ id: "lead-pendente", title: "Budget" }]);

    await anonymize();

    const actions = vi.mocked(audit).mock.calls.map((c) => (c[0] as { action: string }).action);
    expect(actions).toContain("lgpd.anonymize_catchup");
    expect(actions, "uma retomada auditada como execução original mente sobre a data").not.toContain(
      "lgpd.anonymize_executed",
    );
  });

  it("first execution remains the same: the three steps, and the outcome says what you did", async () => {
    db(contact(), [{ id: "lead-nova", title: "Orçamento telhado do cliente" }]);

    const r = await anonymize();

    expect(written.contacts.length, "o passo 1 não rodou").toBe(1);
    expect(written.contacts[0]).toMatchObject({ is_anonymized: true, name: null });
    expect(written.leads.map((l) => l.id)).toContain("lead-nova");
    expect(written.atividades.length).toBeGreaterThan(0);


    expect(r.corpo.data.action).toBe("anonymized");
  });

  it("contact without a pending lead does not invent writing", async () => {
    db(contact({ is_anonymized: true }), []);

    const r = await anonymize();

    expect(r.status).toBe(200);
    expect(written.leads).toEqual([]);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof SupportModule>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
