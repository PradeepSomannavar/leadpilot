import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_ORG, GOV_VIEWER, lastLine, seedGov, sql } from "./gov-helpers";

const REQUEST = "c0de0672-7777-4000-8000-000000000001";
const ORDER_OF_ADMIN = "c0de0672-7777-4000-8000-000000000002";

const ORDER_OF_SERVER = "c0de0672-7777-4000-8000-000000000003";
const ENTITY_COMMON = "c0de0672-3333-4000-8000-000000000001";
const TYPES_OF_SERVER = ["lgpd.data_request_received", "lgpd.redact_received"] as const;

function userLocal(user: string, command: string): string {
  return `set role authenticated;
select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
${command};`;
}


function errorOf(script: string): string {
  try {
    sql(`\\set VERBOSITY verbose\n${script}`);
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}

function events(type: string, entity: string): number {
  return Number(
    lastLine(
      sql(`select count(*) from public.event_log
            where organization_id = '${GOV_ORG}' and event_type = '${type}' and entity_id = '${entity}';`),
    ),
  );
}

function emit(type: string, entity: string): string {
  return `select public.emit_event('${type}', 'lgpd_request', '${entity}',
    jsonb_build_object('request_id', '${entity}', 'manually_approved', true,
                       'approved_by', '${GOV_ADMIN}'),
    '{}'::jsonb, '${GOV_ORG}')`;
}

function orderThere(id: string): boolean {
  return lastLine(sql(`select exists(select 1 from public.lgpd_requests where id = '${id}')::text;`)) === "true";
}

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.lgpd_requests where id in ('${REQUEST}', '${ORDER_OF_ADMIN}', '${ORDER_OF_SERVER}');
    insert into public.lgpd_requests (id, organization_id, request_type, source, scope, due_at, request_payload)
      values ('${REQUEST}', '${GOV_ORG}', 'data_request', 'nuvemshop', 'contact', now() + interval '7 days',
              '{"delivery":{"method":"email","address":"titular@invariant.test"}}'::jsonb);
  `);
});

describe("the events that wake up LGPD workers come only from the server", () => {
  for (const type of TYPES_OF_SERVER) {
    for (const [role, user] of [
      ["viewer", GOV_VIEWER],
      ["admin", GOV_ADMIN],
    ] as const) {
      it(`⭐ ${role} does not emit ${type} for the session`, () => {
        const before = events(type, REQUEST);
        const e = errorOf(userLocal(user, emit(type, REQUEST)));
        expect(e, `${role} emitiu ${type}`).toContain("42501");
        expect(e).toContain("reserved_server_event");
        expect(events(type, REQUEST)).toBe(before);
      });
    }

    it(`positive control: server (service_role) issues ${type}`, () => {
      const before = events(type, REQUEST);
      sql(`set role service_role;\n${emit(type, REQUEST)};`);
      expect(events(type, REQUEST)).toBe(before + 1);
    });
  }

  it("common type remains free for the session (the trigger does not reach other events)", () => {
    const before = events("contact.updated", ENTITY_COMMON);
    sql(
      userLocal(
        GOV_ADMIN,
        `select public.emit_event('contact.updated', 'contact', '${ENTITY_COMMON}', '{}'::jsonb, '{}'::jsonb, '${GOV_ORG}')`,
      ),
    );
    expect(events("contact.updated", ENTITY_COMMON)).toBe(before + 1);
  });
});

describe("the data request is recorded only by the server", () => {
  it("⭐ admin does not create request for the session (destination chosen by him)", () => {
    const e = errorOf(
      userLocal(
        GOV_ADMIN,
        `insert into public.lgpd_requests (id, organization_id, request_type, source, scope, due_at, request_payload)
           values ('${ORDER_OF_ADMIN}', '${GOV_ORG}', 'data_request', 'manual', 'contact', now() + interval '7 days',
                   '{"delivery":{"method":"email","address":"fora@invariant.test"}}'::jsonb)`,
      ),
    );
    expect(e).toContain("42501");
    expect(e).toContain("permission denied for table lgpd_requests");
    expect(orderThere(ORDER_OF_ADMIN)).toBe(false);
  });

  it("viewer doesn't create either", () => {
    const e = errorOf(
      userLocal(
        GOV_VIEWER,
        `insert into public.lgpd_requests (id, organization_id, request_type, source, scope, due_at)
           values ('${ORDER_OF_ADMIN}', '${GOV_ORG}', 'data_request', 'manual', 'contact', now() + interval '7 days')`,
      ),
    );
    expect(e).toContain("permission denied for table lgpd_requests");
    expect(orderThere(ORDER_OF_ADMIN)).toBe(false);
  });

  it("⭐ admin does not change the destination or delete the request for the session", () => {
    const change = errorOf(
      userLocal(
        GOV_ADMIN,
        `update public.lgpd_requests
            set request_payload = '{"delivery":{"method":"email","address":"fora@invariant.test"}}'::jsonb
          where id = '${REQUEST}'`,
      ),
    );
    expect(change).toContain("permission denied for table lgpd_requests");
    const clears = errorOf(userLocal(GOV_ADMIN, `delete from public.lgpd_requests where id = '${REQUEST}'`));
    expect(clears).toContain("permission denied for table lgpd_requests");
    expect(
      lastLine(sql(`select request_payload->'delivery'->>'address' from public.lgpd_requests where id = '${REQUEST}';`)),
    ).toBe("titular@invariant.test");
  });

  it("admin continues READING the request through the session (the screen does not change)", () => {
    const read = lastLine(
      sql(userLocal(GOV_ADMIN, `select count(*) from public.lgpd_requests where id = '${REQUEST}'`)),
    );
    expect(read).toBe("1");
  });

  it("positive control: the server (service_role) creates and updates the request", () => {
    sql(`set role service_role;
      insert into public.lgpd_requests (id, organization_id, request_type, source, scope, due_at)
        values ('${ORDER_OF_SERVER}', '${GOV_ORG}', 'data_request', 'nuvemshop', 'contact', now() + interval '7 days');
      update public.lgpd_requests set status = 'processing' where id = '${ORDER_OF_SERVER}';`);
    expect(lastLine(sql(`select status from public.lgpd_requests where id = '${ORDER_OF_SERVER}';`))).toBe(
      "processing",
    );
    sql(`delete from public.lgpd_requests where id = '${ORDER_OF_SERVER}';`);
  });
});

describe("migration and baseline appendix are the same block", () => {
  it("the 0672 block is letter by letter in the baseline, before SCAN anon", () => {
    const root = join(__dirname, "..", "..");
    const migration = readFileSync(
      join(root, "supabase/migrations/20261017060004_0672_o_pedido_de_dados_nasce_so_pelo_servidor.sql"),
      "utf8",
    );
    const baseline = readFileSync(join(root, "supabase/baseline.sql"), "utf8");
    const label = "-- ---- o pedido de dados nasce só pelo caminho do servidor (migration 0672) ----";
    const block = migration.slice(migration.indexOf(label));
    expect(migration.indexOf(label)).toBeGreaterThan(0);
    const where = baseline.indexOf(block);
    expect(where, "o apêndice do baseline divergiu da migration").toBeGreaterThan(0);
    expect(where).toBeLessThan(baseline.indexOf("-- ---- VARREDURA anon: função nova nasce exposta"));
  });
});
