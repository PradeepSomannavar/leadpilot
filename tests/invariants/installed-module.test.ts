import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Pool, type Notification } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

if (!process.env.TEST_DB_PORT) throw new Error("TEST_DB_PORT ausente — execute pnpm test:db");
const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 4,
});
const query = (text: string, values: unknown[] = []) => pool.query(text, values);

const platform = "e3400000-0000-4000-8000-000000000001";
const intruso = "e3400000-0000-4000-8000-000000000002";
const MODULE = "sondainst";
const TABLE = "sonda_inst_itens";

const BENIGNOS = (() => {
  const source = readFileSync(path.join(process.cwd(), "hostgator-setup-kit/_common.sh"), "utf8");
  const found = source.match(/^BASELINE_ERROS_BENIGNOS='([^']+)'/m);
  if (!found?.[1]) throw new Error("BASELINE_ERROS_BENIGNOS não encontrado em hostgator-setup-kit/_common.sh");
  return new RegExp(found[1], "i");
})();


function provisionadora(body?: string): string {
  return `
    create or replace function public.fn_${MODULE}_provisionar()
    returns void language plpgsql security definer set search_path = public as $prov$
    begin
      ${
        body ??
        `create table if not exists public.${TABLE} (
           id uuid primary key default gen_random_uuid(),
           organization_id uuid not null references public.organizations(id) on delete cascade,
           total_cents bigint not null default 0
         );
         perform public.fn_proteger_modulo_provisionado();`
      }
    end $prov$;
    revoke execute on function public.fn_${MODULE}_provisionar() from public, anon, authenticated;
    grant execute on function public.fn_${MODULE}_provisionar() to service_role;`;
}


async function install(operation: string, module = MODULE, actor = platform): Promise<Record<string, unknown>> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    const r = await c.query("select public.fn_modulo_instalar($1, $2, $3) as recibo", [actor, operation, module]);
    await c.query("commit");
    return r.rows[0].recibo;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally {
    c.release();
  }
}

async function state(module = MODULE): Promise<{ estado: string; motivo_suspensao: string | null } | undefined> {
  const r = await query("select estado, motivo_suspensao from public.modulos_instalados where modulo = $1", [module]);
  return r.rows[0];
}

beforeAll(async () => {
  for (const id of [platform, intruso]) {
    await query("insert into auth.users(id, email) values ($1, $2) on conflict (id) do nothing", [id, `${id}@invariant.test`]);
  }
  await query(
    `insert into public.platform_admins(user_id, granted_by, scope, mfa_required, reason)
     values ($1, $1, 'full', false, 'Teste de módulo instalado')
     on conflict (user_id) do update set revoked_at = null, scope = 'full'`,
    [platform],
  );
});

afterAll(async () => {
  await pool.end();
});

describe("surface: who achieves what", () => {
  it("fn_modulo_instalar is only for service_role; reapplying and checking are nobody's business", async () => {
    const r = await query(`
      select p.proname,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
             has_function_privilege('service_role', p.oid, 'execute') as service_role,
             p.prosecdef
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in ('fn_modulo_instalar', 'fn_reaplicar_modulos_instalados', 'fn_conferir_modulos_instalados')
       order by p.proname`);
    expect(r.rows).toEqual([
      { proname: "fn_conferir_modulos_instalados", anon: false, authenticated: false, service_role: false, prosecdef: false },
      { proname: "fn_modulo_instalar", anon: false, authenticated: false, service_role: true, prosecdef: true },
      { proname: "fn_reaplicar_modulos_instalados", anon: false, authenticated: false, service_role: false, prosecdef: false },
    ]);
  });

  it("modulos_instalados is born with RLS and without anon or authenticated privileges", async () => {
    const r = await query(`
      select c.relrowsecurity,
             has_table_privilege('anon', c.oid, 'select, insert, update, delete') as anon,
             has_table_privilege('authenticated', c.oid, 'select, insert, update, delete') as authenticated
        from pg_class c where c.oid = 'public.modulos_instalados'::regclass`);
    expect(r.rows[0]).toEqual({ relrowsecurity: true, anon: false, authenticated: false });
  });

  it("new installation has no module, and the two baseline footer calls are no-op", async () => {
    expect((await query("select count(*)::int as n from public.modulos_instalados")).rows[0].n).toBe(0);
    await query("select public.fn_reaplicar_modulos_instalados()");
    await query("select public.fn_conferir_modulos_instalados()");
  });
});

describe("D3 — install creates the tables instantly", () => {
  beforeAll(async () => {
    await query(provisionadora());
  });

  it("refuses anyone who is not a platform admin, with no effect", async () => {
    await expect(install(randomUUID(), MODULE, intruso)).rejects.toThrow("extension_forbidden");
    expect(await state()).toBeUndefined();
    expect((await query("select to_regclass($1) as t", [`public.${TABLE}`])).rows[0].t).toBeNull();
  });

  it("rejects name out of format and module whose provisioner does not exist", async () => {
    await expect(install(randomUUID(), "Financeiro; drop table x")).rejects.toThrow("extension_invalid_input");
    const op = randomUUID();
    await expect(install(op, "naoexiste")).rejects.toThrow("extension_module_unknown");
    expect(await state("naoexiste")).toBeUndefined();
    expect((await query("select count(*)::int as n from public.extension_operations where id = $1", [op])).rows[0].n).toBe(0);
  });

  it("refusal during core update", async () => {
    const run = (await query("insert into public.system_update_runs(requested_by) values ($1) returning id", [platform])).rows[0].id;
    const op = randomUUID();
    try {
      await expect(install(op)).rejects.toThrow("extension_core_update_in_progress");


      expect((await query("select count(*)::int as n from public.extension_operations where id = $1", [op])).rows[0].n).toBe(0);
    } finally {
      await query("delete from public.system_update_runs where id = $1", [run]);
    }
  });

  it("installs: the table is protected, the module is active, the receipt is platform and PostgREST is notified", async () => {
    const listener = await pool.connect();
    const notices: Notification[] = [];
    listener.on("notification", (n) => notices.push(n));
    await listener.query("listen pgrst");
    const op = randomUUID();
    try {
      const receipt = await install(op);
      expect(receipt).toMatchObject({ id: op, kind: "module_install", status: "completed", name: MODULE, organization_id: null, applied_now: true });


      for (let i = 0; i < 50 && !notices.some((a) => a.payload === "reload schema"); i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(notices.map((a) => a.payload)).toContain("reload schema");
    } finally {
      await listener.query("unlisten pgrst");
      listener.release();
    }

    const table = (
      await query(`
        select c.relrowsecurity,
               has_table_privilege('anon', c.oid, 'select') as anon,
               (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
          from pg_class c where c.oid = to_regclass($1)`, [`public.${TABLE}`])
    ).rows[0];
    expect(table).toEqual({ relrowsecurity: true, anon: false, policies: expect.any(Number) });
    expect(table.policies).toBeGreaterThan(0);
    expect(await state()).toEqual({ estado: "ativo", motivo_suspensao: null });
  });

  it("repeating the same key returns the same receipt without reapplying; the same key with another module is conflict", async () => {
    const op = randomUUID();
    const first = await install(op);
    const second = await install(op);
    expect(second.applied_now).toBe(false);
    expect(second.id).toBe(first.id);
    await expect(install(op, "outromodulo")).rejects.toThrow("extension_idempotency_conflict");
  });
});

describe("D6 — reapply on update fails high", () => {
  beforeAll(async () => {
    await query(provisionadora());
    const exists = await state();
    if (!exists) await install(randomUUID());
  });

  it("module failure marks suspended WITHOUT relaunching, and the next check is the ERROR that the kit does not swallow", async () => {

    await query(provisionadora(`raise exception 'relation "${TABLE}" already exists';`));


    await query("do $f$ begin perform public.fn_reaplicar_modulos_instalados(); end $f$");
    const suspended = await state();
    expect(suspended?.estado).toBe("suspenso");
    expect(suspended?.motivo_suspensao).toMatch(/already exists/);


    let message = "";
    await query("do $f$ begin perform public.fn_conferir_modulos_instalados(); end $f$").catch((e: Error) => {
      message = e.message;
    });
    expect(message).toContain(MODULE);
    expect(BENIGNOS.test(message)).toBe(false);
    expect((await state())?.estado).toBe("suspenso");
  });

  it("lock dispute DOES NOT suspend: relaunches with the text that makes the kit apply again", async () => {
    await query(provisionadora());
    await query("select public.fn_reaplicar_modulos_instalados()");
    expect((await state())?.estado).toBe("ativo");

    await query(provisionadora(`raise exception using errcode = '40P01', message = 'deadlock detected';`));
    await expect(query("select public.fn_reaplicar_modulos_instalados()")).rejects.toThrow(/deadlock detected/);
    expect((await state())?.estado).toBe("ativo");
  });

  it("provisioner that disappeared from the new version also suspends", async () => {
    await query(`drop function public.fn_${MODULE}_provisionar()`);
    await query("select public.fn_reaplicar_modulos_instalados()");
    expect(await state()).toMatchObject({ estado: "suspenso", motivo_suspensao: expect.stringContaining("não existe") });
  });

  it("the provisioner is fixed, the next reapplication reactivates and the conference is muted", async () => {
    await query(provisionadora());
    await query("select public.fn_reaplicar_modulos_instalados()");
    expect(await state()).toEqual({ estado: "ativo", motivo_suspensao: null });
    await query("select public.fn_conferir_modulos_instalados()");
  });
});
