import { describe, expect, it } from "vitest";

import {
  type ClienteDaCascata,
  completarRedacaoDoContato,
  varrerRedacoesIncompletas,
} from "@/lib/lgpd/cascata";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
const CONTACT = "contacts:a";
const OTHER_CONTACT = "contacts:b";


const REASON = "Anonymized contact (LGPD)";

interface Row {
  id: string;
  organization_id: string;
  contact_id?: string | null;
  title?: string | null;
  payload?: unknown;
  is_anonymized?: boolean;
  status?: string | null;
  cancel_reason?: string | null;
  next_eval_at?: string | null;
  claimed_until?: string | null;
  completed_at?: string | null;
}

interface Write {
  tabela: string;
  patch: Record<string, unknown>;
  alvos: string[];
}

function database(rows: Row[]) {
  const writes: Write[] = [];

  const apply = (table: string, patch: Record<string, unknown>, alvos: Row[]) => {
    writes.push({ tabela: table, patch, alvos: alvos.map((l) => l.id) });
    for (const l of alvos) Object.assign(l, patch);
  };

  const customer = {
    from(table: string) {
      const match = (filters: Array<[string, unknown]>, inside: [string, string[]] | null): Row[] =>
        rows.filter((l) => {
          if ((l.id.split(":")[0] ?? "") !== table) return false;
          for (const [col, val] of filters) {
            if ((l as unknown as Record<string, unknown>)[col] !== val) return false;
          }
          if (inside) {
            const [col, vals] = inside;
            const value = (l as unknown as Record<string, string | undefined>)[col];
            if (value === undefined || !vals.includes(value)) return false;
          }
          return true;
        });

      const construir = (modo: "select" | "update", patch: Record<string, unknown>) => {
        const filters: Array<[string, unknown]> = [];
        let inside: [string, string[]] | null = null;
        let ceiling: number | null = null;
        const q: Record<string, unknown> = {
          eq: (col: string, val: unknown) => {
            filters.push([col, val]);
            return q;
          },
          in: (col: string, vals: string[]) => {
            inside = [col, vals];
            return q;
          },


          not: () => q,
          limit: (n: number) => {
            ceiling = n;
            return q;
          },
          then: (r: (v: unknown) => unknown) => {
            let achadas = match(filters, inside);
            if (ceiling !== null) achadas = achadas.slice(0, ceiling);
            if (modo === "update") {
              apply(table, patch, achadas);
              return Promise.resolve({ error: null }).then(r);
            }
            return Promise.resolve({ data: achadas, error: null }).then(r);
          },
        };
        return q;
      };

      return {
        select: () => construir("select", {}),
        update: (patch: Record<string, unknown>) => construir("update", patch),
      };
    },
  } as unknown as ClienteDaCascata;

  return { cliente: customer, escritas: writes, linhas: rows };
}


function contactAnonymized(suffix = "a", org = ORG): Row {
  return { id: `contacts:${suffix}`, organization_id: org, is_anonymized: true };
}

function registration(
  suffix: string,
  status: string,
  { org = ORG, contactId = CONTACT }: { org?: string; contactId?: string } = {},
): Row {
  return {
    id: `followup_enrollments:${suffix}`,
    organization_id: org,
    contact_id: contactId,
    status,
    next_eval_at: "2026-09-01T10:00:00.000Z",
    claimed_until: "2026-09-01T10:05:00.000Z",
  };
}


function writesInRule(target: ReturnType<typeof database>): Write[] {
  return target.escritas.filter((e) => e.tabela === "followup_enrollments");
}

describe("cascade clear contact recovery ruler", () => {
  it("⭐ anonymized contact live ruler is canceled — it's the cause, not the symptom", async () => {
    const target = database([
      contactAnonymized(),
      registration("e1", "active"),
      registration("e2", "waiting_reply"),
      registration("e3", "paused_handoff"),
      registration("e4", "paused_manual"),
    ]);

    await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });

    const writes = writesInRule(target);
    expect(writes, "a régua continuou correndo para o contato anonimizado").toHaveLength(1);
    expect(writes[0]!.alvos.sort()).toEqual([
      "followup_enrollments:e1",
      "followup_enrollments:e2",
      "followup_enrollments:e3",
      "followup_enrollments:e4",
    ]);
    expect(writes[0]!.patch.status).toBe("cancelled");
    expect(writes[0]!.patch.cancel_reason).toBe(REASON);


    expect(writes[0]!.patch.next_eval_at).toBeNull();
    expect(writes[0]!.patch.claimed_until).toBeNull();
    expect(typeof writes[0]!.patch.completed_at).toBe("string");



    expect(writes[0]!.patch).toHaveProperty("completed_at");
  });

  it("⭐ ruler of ANOTHER contact and ANOTHER organization is not touched", async () => {
    const target = database([
      contactAnonymized(),
      contactAnonymized("b"),
      contactAnonymized("z", OTHER_ORG),
      registration("e1", "active"),
      registration("e2", "active", { contactId: OTHER_CONTACT }),
      registration("e3", "active", { org: OTHER_ORG }),
    ]);

    await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });

    const writes = writesInRule(target);
    expect(writes, "cancelou régua alheia").toHaveLength(1);
    expect(writes[0]!.alvos).toEqual(["followup_enrollments:e1"]);
  });

  it("⭐ already terminal ruler is not rewritten — daily scan does not record over right data", async () => {
    const target = database([
      contactAnonymized(),
      registration("e1", "completed"),
      registration("e2", "cancelled"),
      registration("e3", "dead"),
    ]);

    const r = await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });

    expect(writesInRule(target), "reescreveu régua que já tinha terminado").toEqual([]);
    expect(r.tabelas).not.toContain("followup_enrollments");
  });

  it("⭐ second pass doesn't write — idempotence is what makes daily cron safe", async () => {
    const target = database([contactAnonymized(), registration("e1", "active")]);

    await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });
    const afterOfFirst = writesInRule(target).length;
    await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });
    await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });

    expect(writesInRule(target), "a régua foi cancelada mais de uma vez").toHaveLength(afterOfFirst);
  });

  it("⭐ `tabelas` starts quoting the ruler when it was touched", async () => {
    const target = database([contactAnonymized(), registration("e1", "active")]);

    const r = await completarRedacaoDoContato(target.cliente, { id: CONTACT, organizationId: ORG });

    expect(r.tabelas).toContain("followup_enrollments");
  });

  it("⭐ cron scan reaches the contact ruler that was half full", async () => {
    const target = database([
      contactAnonymized(),
      { id: "crm_leads:1", organization_id: ORG, contact_id: CONTACT, title: "Orçamento com PII" },
      registration("e1", "active"),
    ]);

    const r = await varrerRedacoesIncompletas(target.cliente);

    expect(r.completados).toHaveLength(1);
    const writes = writesInRule(target);
    expect(writes, "o cron completou o resíduo e deixou a régua correndo").toHaveLength(1);
    expect(writes[0]!.alvos).toEqual(["followup_enrollments:e1"]);
  });
});
