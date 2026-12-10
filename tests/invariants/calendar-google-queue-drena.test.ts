import { execFileSync } from "node:child_process";

import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";

import { googlePushCandidates } from "@/lib/calendar/google/candidates";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "aaaaaaaa-0300-4000-8000-000000000001";
const OWNER = "aaaaaaaa-0300-4000-8000-000000000002";
const CONNECTION = "aaaaaaaa-0300-4000-8000-000000000003";
const CALENDAR = "aaaaaaaa-0300-4000-8000-000000000004";


const ODAQUEUE =
  "(needs_google_push or (google_event_id is not null and google_conflict is null) or google_conflict->'resolution' is not null)";

const PREDICATE_OLD = `
  from public.calendar_appointments a
 where a.organization_id = '${ORG}'
   and ((a.service_occurrence_id is null and not a.service_block) or a.service_publication_mode <> 'none')
   and not exists (select 1 from public.contacts c
                    where c.organization_id = a.organization_id and c.id = a.contact_id and c.is_anonymized)
   and ${ODAQUEUE}
   and a.google_next_attempt_at <= now()
   and a.owner_user_id is not null`;

interface Case {
  id: string;
  rotulo: string;
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";

  dias: number;

  publicado: boolean;

  convergiu: boolean;
  naFila: boolean;
}

const CASES: Case[] = [
  { id: "cccccccc-0300-4000-8000-000000000001", rotulo: "completed encerrado", status: "completed", dias: -3, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000002", rotulo: "completed encerrado", status: "completed", dias: -5, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000003", rotulo: "completed encerrado", status: "completed", dias: -7, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000004", rotulo: "completed encerrado", status: "completed", dias: -9, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000005", rotulo: "completed encerrado", status: "completed", dias: -11, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000006", rotulo: "completed encerrado", status: "completed", dias: -13, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000007", rotulo: "cancelled encerrado", status: "cancelled", dias: -3, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000008", rotulo: "no_show encerrado", status: "no_show", dias: -3, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000009", rotulo: "saudável e encerrado (o nono)", status: "confirmed", dias: -3, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000010", rotulo: "futuro nunca publicado", status: "confirmed", dias: 3, publicado: false, convergiu: false, naFila: true },
  { id: "cccccccc-0300-4000-8000-000000000011", rotulo: "futuro publicado e convergido", status: "confirmed", dias: 3, publicado: true, convergiu: true, naFila: true },
  { id: "cccccccc-0300-4000-8000-000000000012", rotulo: "cancelado futuro com evento a apagar", status: "cancelled", dias: 3, publicado: true, convergiu: false, naFila: true },
  { id: "cccccccc-0300-4000-8000-000000000013", rotulo: "cancelado futuro sem evento no Google", status: "cancelled", dias: 3, publicado: false, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000014", rotulo: "desfecho registrado no futuro", status: "completed", dias: 3, publicado: true, convergiu: true, naFila: false },
  { id: "cccccccc-0300-4000-8000-000000000015", rotulo: "falta registrada no futuro", status: "no_show", dias: 3, publicado: true, convergiu: true, naFila: false },
];

const EXPECTED = CASES.filter((c) => c.naFila).map((c) => c.id);
const OUT = CASES.filter((c) => !c.naFila).map((c) => c.id);

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${OWNER}', 'dono-0300@deskcomm.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, display_name, legal_name)
      values ('${ORG}', 'org-0300', 'Org 0300', 'Org 0300')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${OWNER}', '${ORG}', 'admin', now())
      on conflict do nothing;
    insert into public.calendar_connections
      (id, organization_id, user_id, provider, account_email, status)
      values ('${CONNECTION}', '${ORG}', '${OWNER}', 'google_calendar', 'dono-0300@deskcomm.test', 'healthy')
      on conflict (id) do nothing;
    insert into public.calendar_connection_calendars
      (id, organization_id, connection_id, external_calendar_id, name, is_destination, counts_for_conflicts, access_role, time_zone)
      values ('${CALENDAR}', '${ORG}', '${CONNECTION}', 'destino-0300', 'Destino', true, true, 'owner', 'America/Sao_Paulo')
      on conflict (id) do nothing;
    delete from public.calendar_appointments where organization_id = '${ORG}';
  `);

  for (const c of CASES) {
    const start = `now() + ${c.dias} * interval '1 day'`;
    const event = c.publicado ? `'evt-${c.id.slice(-3)}'` : "null";


    const timestamp = c.convergiu ? "now()" : "null";

    const canceladoIn = c.status === "cancelled" ? "now()" : "null";
    sql(`
      insert into public.calendar_appointments
        (id, organization_id, owner_user_id, title, starts_at, ends_at, time_zone, status,
         cancelled_at, google_connection_id, google_calendar_id, google_event_id, google_synced_at,
         google_next_attempt_at)
      values ('${c.id}', '${ORG}', '${OWNER}', '${c.rotulo}',
              ${start}, ${start} + interval '1 hour', 'America/Sao_Paulo', '${c.status}',
              ${canceladoIn},
              ${c.publicado ? `'${CONNECTION}'` : "null"},
              ${c.publicado ? `'destino-0300'` : "null"},
              ${event}, ${timestamp}, now() - interval '1 minute');
    `);
    if (c.convergiu) {
      sql(`
        update public.calendar_appointments
           set google_synced_local_revision = google_local_revision,
               google_synced_at = now()
         where id = '${c.id}';
      `);
    }
  }
});


function countOld(): number {
  return Number(sql(`select count(*) ${PREDICATE_OLD};`));
}


function idsOfViewByQueue(): string[] {
  const output = sql(`
    select a.id from public.calendar_service_google_push_queue a
     where ${ODAQUEUE}
       and a.google_next_attempt_at <= now()
       and a.owner_user_id is not null
       and a.organization_id = '${ORG}'
     order by a.google_next_attempt_at, a.id;
  `);
  return output ? output.split("\n") : [];
}

function customerOfQueue(): SupabaseClient {
  const ident = (name: string) => {
    if (!/^[a-z_]+$/.test(name)) throw new Error(`identificador inesperado: ${name}`);
    return `"${name}"`;
  };
  const literal = (value: string) => {
    if (!/^[A-Za-z0-9_:+\-\.\[\]]+$/.test(value)) throw new Error(`valor inesperado: ${value}`);
    return `'${value}'`;
  };
  return {
    from: (table: string) => {
      let columns = "*";
      let order = "";
      let limit: number | undefined;
      const filters: string[] = [];
      const q = {
        select: (s: string) => {
          columns = s
            .split(",")
            .map((c) => {
              const [alias, origin] = c.split(":");
              return origin ? `${ident(origin)} as ${ident(alias!)}` : ident(alias!);
            })
            .join(",");
          return q;
        },
        or: (s: string) => {
          expect(s, "a definição da fila mudou em candidates.ts — este teste mede a fila antiga").toBe(
            "needs_google_push.eq.true,and(google_event_id.not.is.null,google_conflict.is.null),google_conflict->resolution.not.is.null",
          );
          filters.push(ODAQUEUE);
          return q;
        },
        in: (column: string, values: readonly string[]) => {
          filters.push(`${ident(column)} in (${values.map(literal).join(",")})`);
          return q;
        },
        gt: (column: string, value: string) => {
          filters.push(`${ident(column)} > ${literal(value)}::timestamptz`);
          return q;
        },
        lte: (column: string, value: string) => {
          filters.push(`${ident(column)} <= ${literal(value)}::timestamptz`);
          return q;
        },
        not: (column: string, operador: string, value: null) => {
          expect([operador, value]).toEqual(["is", null]);
          filters.push(`${ident(column)} is not null`);
          return q;
        },
        order: (column: string) => {
          order = ` order by ${ident(column)}`;
          return q;
        },
        limit: (n: number) => {
          limit = n;
          return q;
        },
        then: (resolves: (value: unknown) => void) => {
          try {
            const output = sql(
              `select ${columns} from ${ident(table)}${filters.length ? ` where ${filters.join(" and ")}` : ""}${order}${limit === undefined ? "" : ` limit ${limit}`};`,
            );
            resolves({
              data: output
                ? output.split("\n").map((row) => {
                    const [id, organization_id, user_id] = row.split("|");
                    return { id, organization_id, user_id };
                  })
                : [],
              error: null,
            });
          } catch (error) {
            resolves({ data: null, error });
          }
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

async function idsOfQueueOfSistema(): Promise<string[]> {
  const { data: date, error } = await googlePushCandidates(customerOfQueue());
  expect(error, `a fila devolveu erro: ${String(error)}`).toBeNull();
  return (date ?? [])
    .map((row) => (row as { id: string }).id)
    .filter((id) => OUT.includes(id) || EXPECTED.includes(id))
    .sort();
}

describe("the push queue drains: what has already been completed leaves, what remains to be done remains (#4448)", () => {
  it("the control of the instrument: the ANCIENT predicate sees the dead", () => {
    expect(countOld(), "o predicado antigo não mediu nada — a fixture não exercita o defeito").toBe(14);
  });

  it("Ended commitment DOES NOT return in the next cycle", async () => {
    const ids = await idsOfQueueOfSistema();
    for (const id of OUT) {
      const caseItem = CASES.find((c) => c.id === id)!;
      expect(ids, `${caseItem.rotulo} continua na fila — é o laço de 5 em 5 minutos`).not.toContain(id);
    }
  });

  it("future commitment continues to come in — including the canceled one that still needs to be deleted", async () => {
    const ids = await idsOfQueueOfSistema();
    expect(ids.sort()).toEqual([...EXPECTED].sort());
  });

  it("the count per cycle drops from 14 to 3, not zero", async () => {
    const ids = await idsOfQueueOfSistema();
    expect(countOld()).toBe(14);
    expect(ids.length, "a fila esvaziou demais: o controle futuro saiu junto").toBe(3);
  });

  it("view and function candidates agree: the same set, by SQL and by PostgREST", async () => {
    const byView = idsOfViewByQueue().sort();
    const byTS = (await idsOfQueueOfSistema()).sort();
    expect(
      byTS,
      "a função de candidatos e a view devolveram conjuntos diferentes — um dos lados ficou sem o recorte",
    ).toEqual(byView);
  });
});
