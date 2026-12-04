import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { nomeDaTabela } from "@/lib/modulos/dados/nome";

if (!process.env.TEST_DB_PORT) throw new Error("TEST_DB_PORT ausente — execute pnpm test:db");
const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 4,
});
const query = (text: string, values: unknown[] = []) => pool.query(text, values);
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

const orgLocal = "d1a50000-0000-4000-8000-000000000001";
const orgB = "d1a50000-0000-4000-8000-000000000002";
const owner = "d1a50000-0000-4000-8000-000000000003";


function manifest(overrides: Record<string, unknown> = {}) {
  const base = {
    format_version: 1,
    profile: "data",
    publisher: "clinica",
    name: "odontograma",
    version: "1.0.0",
    license: "MIT",
    host_api: { min: 1, max: 1 },
    permissions: ["dados.proprios"],
    dependencies: [],
    display: { title: { "pt-BR": "Odontograma" }, summary: { "pt-BR": "Dente a dente" }, category: "productivity", icon: "ListChecks" },
    configuration: {},
    contributions: {},
    data: {
      mode: "declarado",
      objetos: [
        {
          slug: "marcacao",
          rotulo: { "pt-BR": "Marcação" },
          campos: [
            { slug: "dente", tipo: "inteiro", obrigatorio: true },
            { slug: "condicao", tipo: "texto", obrigatorio: true },
            { slug: "valor", tipo: "dinheiro" },
            { slug: "feito_em", tipo: "data" },
          ],
          refs: [{ slug: "paciente", entidade: "contato", obrigatorio: true, ao_apagar: "cascata" }],
        },
      ],
    },
  };
  return { ...base, ...overrides };
}


async function artefato(m: Record<string, unknown> = manifest()) {
  const doc = JSON.stringify(m);
  const r = await query(
    `insert into public.extension_artifacts(sha256, byte_length, manifest, document)
     values ($1, $2, $3::jsonb, $3) returning id`,
    [hash(m), Buffer.byteLength(doc), doc],
  );
  return r.rows[0].id as string;
}

const compilar = async (artifactId: string) => {
  const r = await query("select public.fn_modulo_dados_compilar($1) resultado", [artifactId]);
  return r.rows[0].resultado;
};


const table = "m_clinica_odontograma_marcacao";

async function clear() {
  await query("delete from public.extension_operations where actor_id = $1", [owner]);
  await query("delete from public.extension_installations where publisher = 'clinica'");
  await query("delete from public.extension_catalogs where origin like 'https://dados%.invariant.test'");
  await query(`do $$ declare t record; begin
    for t in select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'm\\_clinica\\_%'
    loop execute format('drop table if exists public.%I cascade', t.relname); end loop; end $$;`);
  await query("delete from public.extension_artifacts where manifest->>'publisher' = 'clinica'");
}


async function rpc(name: string, args: unknown[]) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query("set local role service_role");
    await c.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: owner, role: "service_role" }),
    ]);
    const r = await c.query(
      `select public.fn_extensions_${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) resultado`,
      args,
    );
    await c.query("commit");
    return r.rows[0].resultado;
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}


function entry(m: Record<string, unknown>) {
  const doc = JSON.stringify(m);
  return {
    publisher: m.publisher,
    name: m.name,
    version: m.version,
    license: m.license,
    host_api: m.host_api,
    display: m.display,
    permissions: m.permissions,
    sha256: hash(m),
    byte_length: Buffer.byteLength(doc),
  };
}

beforeAll(async () => {
  await query("insert into auth.users(id, email) values ($1, $2) on conflict(id) do nothing", [
    owner,
    `${owner}@invariant.test`,
  ]);
  await query(
    `insert into platform_admins(user_id, granted_by, scope, mfa_required, reason)
     values ($1, $1, 'full', false, 'Teste de módulo de dados')
     on conflict(user_id) do update set revoked_at = null, scope = 'full'`,
    [owner],
  );
  for (const [id, slug] of [[orgLocal, "modulo-dados-a"], [orgB, "modulo-dados-b"]]) {
    await query(
      `insert into organizations(id, slug, legal_name, display_name)
       values ($1, $2, 'Módulo de dados', 'Módulo de dados') on conflict(id) do nothing`,
      [id, slug],
    );
  }
});
beforeEach(clear);
afterAll(async () => {
  await clear();
  await pool.end();
});

describe("data module: the database compiles what the artifact declares", () => {
  it("creates the object table with the prefixed name, isolated by organization and closed to the browser", async () => {
    await compilar(await artefato());

    const exists = (await query("select to_regclass($1) reg", [`public.${table}`])).rows[0].reg;
    expect(exists).toBe(table);


    const org = (await query(
      `select a.attnotnull, exists(
         select 1 from pg_constraint k where k.conrelid = a.attrelid and k.contype = 'f'
           and a.attnum = any(k.conkey) and k.confrelid = 'public.organizations'::regclass
       ) tem_fk
       from pg_attribute a where a.attrelid = $1::regclass and a.attname = 'organization_id'`,
      [`public.${table}`],
    )).rows[0];
    expect(org).toMatchObject({ attnotnull: true, tem_fk: true });


    const rls = (await query("select relrowsecurity from pg_class where oid = $1::regclass", [`public.${table}`])).rows[0];
    expect(rls.relrowsecurity).toBe(true);

    const grants = await query(
      `select grantee, privilege_type from information_schema.role_table_grants
       where table_schema = 'public' and table_name = $1 and grantee in ('anon', 'authenticated')`,
      [table],
    );
    expect(grants.rows).toEqual([]);
  });

  it("each declared field becomes a column with the vocabulary type, and `obrigatorio` becomes not null", async () => {
    await compilar(await artefato());

    const columns = await query(
      `select a.attname, format_type(a.atttypid, a.atttypmod) tipo, a.attnotnull
         from pg_attribute a
        where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped
        order by a.attnum`,
      [`public.${table}`],
    );
    const byName = Object.fromEntries(columns.rows.map((c) => [c.attname, c]));

    expect(byName.dente).toMatchObject({ tipo: "integer", attnotnull: true });
    expect(byName.condicao).toMatchObject({ tipo: "text", attnotnull: true });
    expect(byName.feito_em).toMatchObject({ tipo: "date", attnotnull: false });


    expect(byName.valor_cents).toMatchObject({ tipo: "bigint", attnotnull: false });
    expect(byName.valor_moeda).toMatchObject({ tipo: "text" });


    expect(byName.laudo).toBeUndefined();
  });

  it("reference to contact is COMPOSED by organization: contact from another tenant is declined", async () => {
    await compilar(await artefato());

    const contact = (await query(
      "insert into public.contacts(organization_id, name) values ($1, 'Paciente A') returning id",
      [orgLocal],
    )).rows[0].id;


    await query(
      `insert into public.${table}(organization_id, paciente_id, dente, condicao) values ($1, $2, 11, 'higido')`,
      [orgLocal, contact],
    );


    await expect(
      query(
        `insert into public.${table}(organization_id, paciente_id, dente, condicao) values ($1, $2, 11, 'higido')`,
        [orgB, contact],
      ),
    ).rejects.toThrow(/violates foreign key constraint/);
  });
});

describe("data module: installs via the extensions path, which already has a receipt and screen", () => {
  it("completing the installation of a `data` package creates the tables in the SAME transaction as the receipt", async () => {
    const m = manifest();
    const e = entry(m);
    const snapshot = { format_version: 1, origin: "https://dados.invariant.test", revision: 1, entries: [e] };
    const catalog = (await rpc("admit_catalog", [owner, randomUUID(), JSON.stringify(snapshot), hash(snapshot)]))
      .catalog_id as string;

    const preparation = await rpc("prepare_install", [
      owner, randomUUID(), catalog, e.publisher, e.name, e.version, null,
    ]);

    const receipt = await rpc("finish_install", [
      owner, preparation.id, JSON.stringify(m), e.sha256, e.byte_length, JSON.stringify(m),
    ]);

    expect(receipt.status).toBe("completed");


    const reg = (await query("select to_regclass($1) reg", [`public.${table}`])).rows[0].reg;
    expect(reg).toBe(table);


    const installation = (await query(
      "select artifact_id from extension_installations where publisher = $1 and name = $2",
      [e.publisher, e.name],
    )).rows[0];
    expect(installation.artifact_id).toBeTruthy();
  });
});

describe("data module: merging contacts does not leave the plug stuck on the dead contact", () => {
  it("the module plug now points to the contact that was left", async () => {
    await compilar(await artefato());

    const primary = (await query(
      "insert into public.contacts(organization_id, name) values ($1, 'Quem fica') returning id",
      [orgLocal],
    )).rows[0].id;
    const secondary = (await query(
      "insert into public.contacts(organization_id, name) values ($1, 'Quem sai') returning id",
      [orgLocal],
    )).rows[0].id;

    const record = (await query(
      `insert into public.${table}(organization_id, paciente_id, dente, condicao)
       values ($1, $2, 21, 'restaurado') returning id`,
      [orgLocal, secondary],
    )).rows[0].id;

    const brand = (await query(
      `insert into public.meta_ads_click_refs(organization_id, contact_id, token, utm)
       values ($1, $2, $3, '{"utm_source":"teste"}'::jsonb) returning id`,
      [orgLocal, secondary, `tok-${secondary}`],
    )).rows[0].id;

    await query("select public.fn_mesclar_contatos($1, $2, $3::uuid[])", [orgLocal, primary, [secondary]]);

    const core = (await query("select contact_id from public.meta_ads_click_refs where id = $1", [
      brand,
    ])).rows[0];
    expect(core.contact_id).toBe(primary);

    const after = (await query(`select paciente_id from public.${table} where id = $1`, [record]))
      .rows[0];
    expect(after.paciente_id).toBe(primary);
  });
});

describe("data module: TypeScript and SQL calculate the SAME table name", () => {
  it("the name that the resolver calculates is the table that the compiler created", async () => {
    const created = (await compilar(await artefato())).tabelas as string[];
    const m = manifest() as unknown as {
      publisher: string;
      name: string;
      data: { objetos: { slug: string }[] };
    };
    const expected = m.data.objetos.map((o) => nomeDaTabela(m.publisher, m.name, o.slug));

    expect(created).toEqual(expected);

    for (const name of expected) {
      const reg = (await query("select to_regclass($1) reg", [`public.${name}`])).rows[0].reg;
      expect(reg).toBe(name);
    }
  });
});
