import { afterEach, describe, expect, it, vi } from "vitest";

import { calendarProtectionSupabase, calendarProtection } from "@/lib/calendar/protection-followup";
import { IDS_PER_BATCH } from "@/lib/supabase/in-batches";
import { logger } from "@/lib/logger";

const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER_ORG = "22222222-2222-2222-2222-222222222222";
const NOW = new Date("2026-11-05T12:00:00.000Z");

type Appointment = {
  id: string;
  organization_id: string;
  contact_id: string | null;
  revision: number;
  starts_at: string;
  ends_at: string;
  status: string;
};

const uuid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const insideOfOneHour = (n: number) => ({
  starts_at: new Date(NOW.getTime() + 30 * 60_000).toISOString(),
  ends_at: new Date(NOW.getTime() + 60 * 60_000).toISOString(),
  status: "confirmed",
  revision: 1,
  __n: n,
});

function appointment(contactId: string, n: number, org = ORG): Appointment {
  return {
    id: String(n).padStart(6, "0"),
    organization_id: org,
    contact_id: contactId,
    ...insideOfOneHour(n),
  };
}

type Query = { tabela: string; org: string | null; ids: string[]; depois: string | null };

function databaseFalse(config: {
  agendamentos?: Appointment[];
  settings?: unknown;
  capa?: number;
  falharLote?: (ids: string[]) => boolean;
}) {
  const queries: Query[] = [];
  let inVoo = 0;
  let pico = 0;
  const appointments = config.agendamentos ?? [];

  const db = {
    from(table: string) {
      const filters: { org: string | null; ids: string[]; status: string[] } = {
        org: null,
        ids: [],
        status: [],
      };
      let after: string | null = null;
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          if (column === "organization_id") filters.org = String(value);
          return chain;
        },
        in: (column: string, values: unknown[]) => {
          if (column === "contact_id") filters.ids = values as string[];
          if (column === "status") filters.status = values as string[];
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        gt: (columnLocal: string, value: string) => {
          after = value;
          return chain;
        },
        single: async () => ({ data: { settings: config.settings ?? {} }, error: null }),
        then: (resolves: (v: unknown) => unknown) => {
          if (table === "organizations") {
            return Promise.resolve({ data: { settings: config.settings ?? {} }, error: null }).then(
              resolves,
            );
          }
          queries.push({ tabela: table, org: filters.org, ids: [...filters.ids], depois: after });
          inVoo += 1;
          pico = Math.max(pico, inVoo);
          const shouldFail = config.falharLote?.(filters.ids) ?? false;
          const rows = appointments
            .filter((a) => a.organization_id === filters.org)
            .filter((a) => a.contact_id !== null && filters.ids.includes(a.contact_id))
            .filter((a) => filters.status.length === 0 || filters.status.includes(a.status))
            .filter((a) => after === null || a.id > after)
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
            .slice(0, config.capa ?? 500);


          return new Promise((r) => setTimeout(r, 1))
            .then(() => {
              inVoo -= 1;
              return shouldFail
                ? { data: null, error: { message: "lote indisponível" } }
                : { data: rows, error: null };
            })
            .then(resolves);
        },
      };
      return chain;
    },
  };

  return {
    db: db as never,
    consultas: () => queries,
    consultasDaAgenda: () => queries.filter((c) => c.tabela === "calendar_appointments"),
    picoEmVoo: () => pico,
  };
}


function expected(contacts: string[], appointments: Appointment[], settings: unknown = {}) {
  return new Map(
    contacts.map((id) => [
      id,
      calendarProtection(
        appointments.filter((a) => a.contact_id === id),
        settings,
        NOW,
      ),
    ]),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("protecaoAgendaSupabase — .in() in batches (#4124)", () => {
  it.each([430, 1000, 5000])(
    "%i contacts: no query takes more than IDS_PER_LOTE ids and no one is left out",
    async (volume) => {
      const contacts = Array.from({ length: volume }, (_, n) => uuid(n));
      const appointments = contacts.map((c, n) => appointment(c, n + 1));
      const database = databaseFalse({ agendamentos: appointments });
      const protections = await calendarProtectionSupabase(database.db, ORG, contacts, NOW);

      const queries = database.consultasDaAgenda();


      const batches = new Set(queries.map((c) => c.ids.join(",")));
      expect(batches.size).toBe(Math.ceil(volume / IDS_PER_BATCH));
      expect(queries.length).toBeLessThanOrEqual(2 * batches.size);
      for (const query of queries) {
        expect(query.ids.length).toBeLessThanOrEqual(IDS_PER_BATCH);
      }

      const seen = [...new Set(queries.flatMap((c) => c.ids))];
      expect(seen).toHaveLength(volume);
      expect(new Set(seen)).toEqual(new Set(contacts));

      expect(protections).toEqual(expected(contacts, appointments));
      expect([...protections.values()].every((p) => p.adiar)).toBe(true);
    },
  );

  it("the URL of each lot fits into the ceiling with ease (measured model: 249 B fixed + 39 B per uuid)", () => {
    const bytes = 249 + 39 * IDS_PER_BATCH;
    expect(bytes).toBeLessThan(8_192);
    expect(bytes).toBeLessThan(16_384);
  });

  it("10 contacts (common path): two calendar queries (the page + the end proof), as before", async () => {
    const contacts = Array.from({ length: 10 }, (_, n) => uuid(n));
    const appointments = contacts.map((c, n) => appointment(c, n + 1));
    const database = databaseFalse({ agendamentos: appointments });

    const protections = await calendarProtectionSupabase(database.db, ORG, contacts, NOW);



    expect(database.consultasDaAgenda()).toHaveLength(2);
    expect(database.consultasDaAgenda()[0]!.ids).toEqual(contacts);
    expect(database.consultasDaAgenda()[1]!.depois).toBe("000010");
    expect(protections).toEqual(expected(contacts, appointments));
  });

  it("empty list does not make any requests", async () => {
    const database = databaseFalse({});
    const protections = await calendarProtectionSupabase(database.db, ORG, [], NOW);
    expect(protections.size).toBe(0);
    expect(database.consultas()).toHaveLength(0);
  });

  it("batch that fails postpones WHO WAS IN IT and does not contaminate the other batches", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const contacts = Array.from({ length: 250 }, (_, n) => uuid(n));
    const appointments = contacts.map((c, n) => appointment(c, n + 1));
    const ofBatchThatFailure = contacts.slice(100, 200);
    const database = databaseFalse({
      agendamentos: appointments,
      falharLote: (ids) => ids.includes(ofBatchThatFailure[0]!),
    });

    const protections = await calendarProtectionSupabase(database.db, ORG, contacts, NOW);


    for (const id of ofBatchThatFailure) {
      expect(protections.get(id)).toMatchObject({ adiar: true, motivo: "leitura_indisponivel" });
    }

    expect(
      ofBatchThatFailure.some((id) => protections.get(id)?.motivo === "sem_compromisso"),
    ).toBe(false);

    const expectedWithoutFailure = expected(contacts, appointments);
    for (const id of [...contacts.slice(0, 100), ...contacts.slice(200)]) {
      expect(protections.get(id)).toEqual(expectedWithoutFailure.get(id));
      expect(protections.get(id)).toMatchObject({ adiar: true, motivo: "agendado" });
    }

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      "[agenda] proteção indisponível; cobrança adiada",
      expect.objectContaining({ lotes_com_falha: 1, contatos_adiados: 100, error: "lote indisponível" }),
    );
  });

  it("other org stays intact: org filter goes on each batch", async () => {
    const contacts = Array.from({ length: 150 }, (_, n) => uuid(n));
    const my = contacts.map((c, n) => appointment(c, n + 1));

    const alheios = contacts.map((c, n) => appointment(c, n + 1001, OTHER_ORG));
    const database = databaseFalse({ agendamentos: [...my, ...alheios] });

    const protections = await calendarProtectionSupabase(database.db, ORG, contacts, NOW);

    expect(database.consultasDaAgenda().every((c) => c.org === ORG)).toBe(true);
    expect(protections).toEqual(expected(contacts, my));

    expect([...protections.values()].filter((p) => p.adiar)).toHaveLength(150);
  });

  it("truncated page is read until empty WITHIN the batch (keyset preserved)", async () => {
    const contacts = Array.from({ length: 150 }, (_, n) => uuid(n));
    const ofSecondBatch = contacts[140]!;
    const appointments = [
      ...contacts.map((c, n) => appointment(c, n + 1)),

      ...Array.from({ length: 300 }, (_, n) => ({
        ...appointment(ofSecondBatch, 2000 + n),
        starts_at: new Date(NOW.getTime() - 48 * 60 * 60_000).toISOString(),
        ends_at: new Date(NOW.getTime() - 47 * 60 * 60_000).toISOString(),
        status: "confirmed",
      })),
    ];
    const database = databaseFalse({ agendamentos: appointments, capa: 127 });

    const protections = await calendarProtectionSupabase(database.db, ORG, contacts, NOW);

    const ofBatchTruncado = database
      .consultasDaAgenda()
      .filter((c) => c.ids.includes(ofSecondBatch));

    expect(ofBatchTruncado).toHaveLength(4);
    expect(protections.get(ofSecondBatch)).toEqual(
      expected([ofSecondBatch], appointments).get(ofSecondBatch),
    );
  });

  it("batches in parallel with ceiling: 5,000 contacts do not trigger 50 queries at once", async () => {
    const contacts = Array.from({ length: 5000 }, (_, n) => uuid(n));
    const database = databaseFalse({ agendamentos: [] });

    await calendarProtectionSupabase(database.db, ORG, contacts, NOW);

    expect(database.consultasDaAgenda()).toHaveLength(50);
    expect(database.picoEmVoo()).toBeGreaterThan(1);
    expect(database.picoEmVoo()).toBeLessThanOrEqual(4);
  });
});
