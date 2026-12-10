import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool, type PoolClient } from "pg";


if (!process.env.TEST_DB_PORT) throw new Error("TEST_DB_PORT ausente — execute pnpm test:db");
const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 6 });
const actor = "e2550000-0000-4000-8000-000000000001";
const orgLocal = "e2550000-0000-4000-8000-000000000002";
const orgB = "e2550000-0000-4000-8000-000000000003";
const admin = "e2550000-0000-4000-8000-000000000004";
const adminB = "e2550000-0000-4000-8000-000000000005";
const viewer = "e2550000-0000-4000-8000-000000000006";
const manager = "e2550000-0000-4000-8000-000000000007";
const actor2 = "e2550000-0000-4000-8000-000000000008";
const query = (text: string, values: unknown[] = []) => pool.query(text, values);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function withRole(role: "service_role" | "authenticated" | "anon", text: string, values: unknown[] = [], user = viewer) {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role })]);
    const result = await c.query(text, values);
    await c.query("commit");
    return result;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally { c.release(); }
}
const rpcBruto = async (name: string, args: unknown[]) => {
  const r = await withRole("service_role", `select public.fn_extensions_${name}(${args.map((_, i) => `$${i + 1}`).join(",")}) result`, args);
  return r.rows[0].result;
};


const rpc = async (name: string, args: unknown[]) => {
  const { applied_now: aplicado, ...receipt } = await rpcBruto(name, args);
  return receipt;
};
function artifact(name = "guia-tarefas", version = "1.0.0") {
  const manifest = {
    format_version: 1, profile: "declarative", publisher: "invariant", name, version, license: "MIT",
    host_api: { min: 1, max: 1 }, permissions: ["navigation.tasks"], dependencies: [], data: { mode: "none" },
    display: { title: { "pt-BR": "Guia" }, summary: { "pt-BR": "Organize as tarefas" }, category: "productivity", icon: "ListChecks" },
    configuration: { density: "comfortable", show_description: true },
    contributions: { crm_cards: [{ id: "primeira-tarefa", title: { "pt-BR": "Começar" }, description: { "pt-BR": "Passo inicial" }, icon: "ListChecks",
      blocks: [{ heading: { "pt-BR": "Action" }, body: { "pt-BR": "Crie sua tarefa" } }], action: { label: { "pt-BR": "Abrir tarefas" }, capability: "tasks.open" } }] },
  };
  const { publisher, license, host_api, display, permissions } = manifest;
  const entry = { publisher, name, version, license, host_api, display, permissions, sha256: hash(manifest), byte_length: Buffer.byteLength(JSON.stringify(manifest)) };
  return { manifest, entry };
}
const base = artifact();
let catalog: string;
let seq = 0;
const origin = () => `https://extensoes-${++seq}.invariant.test`;
const admit = async (entries = [base.entry], revision = 1, url = origin(), key = randomUUID()) => {
  const snapshot = { format_version: 1, origin: url, revision, entries };
  return rpc("admit_catalog", [actor, key, snapshot, hash(snapshot)]);
};
const prepare = (item = base, key = randomUUID(), cat = catalog, who = actor, expected: number | null = null) =>
  rpc("prepare_install", [who, key, cat, item.entry.publisher, item.entry.name, item.entry.version, expected]);
const finish = (key: string, item = base, who = actor) => rpc("finish_install", [who, key, item.manifest, item.entry.sha256, item.entry.byte_length, JSON.stringify(item.manifest)]);
const install = async (item = base, cat = catalog) => { const p = await prepare(item, randomUUID(), cat); return (await finish(p.id, item)).installation_id as string; };
const configure = (id: string, revision = 0, enabled = true, config: unknown = null, key = randomUUID(), org = orgLocal, who = admin) =>
  rpc("configure", [who, org, id, key, revision, enabled, config]);
const v11 = artifact("guia-tarefas", "1.1.0");
const undo = (id: string, revision: number, key = randomUUID(), who = actor) => rpc("revert_install", [who, key, id, revision]);
const removes = (id: string, revision: number, key = randomUUID(), who = actor) => rpc("remove_installation", [who, key, id, revision]);
const update = async (item: ReturnType<typeof artifact>, revision: number | null) => {
  const p = await prepare(item, randomUUID(), catalog, actor, revision);
  return finish(p.id, item);
};

const readmitir = async (entries: (typeof base.entry)[], revision: number) => {
  const c = (await query("select origin from extension_catalogs where id=$1", [catalog])).rows[0];
  return admit(entries, revision, c.origin);
};
const rowOf = async (id: string) => (await query("select * from extension_installations where id=$1", [id])).rows[0];
const link = async (org: string, id: string) =>
  (await query("select * from organization_extensions where organization_id=$1 and installation_id=$2", [org, id])).rows[0];
const activeInRemoved = async () => (await query(
  "select count(*)::int n from organization_extensions e join extension_installations i on i.id=e.installation_id where e.enabled and i.removed_at is not null",
)).rows[0].n;

async function clean() {
  await query("delete from extension_operations where actor_id in ($1,$2,$3,$4,$5,$6)", [actor, admin, adminB, viewer, manager, actor2]);
  await query("delete from organization_extensions where organization_id in ($1,$2)", [orgLocal, orgB]);
  await query("delete from extension_installations where catalog_id in(select id from extension_catalogs where origin like 'https://extensoes-%.invariant.test')");
  await query("delete from extension_artifacts a where not exists(select 1 from extension_installations i where i.artifact_id=a.id or i.previous_artifact_id=a.id) and a.manifest->>'publisher'='invariant'");
  await query("delete from extension_catalogs where origin like 'https://extensoes-%.invariant.test'");
  await query("delete from system_update_runs where requested_by=$1", [actor]);
}
beforeAll(async () => {
  for (const id of [actor, admin, adminB, viewer, manager, actor2]) await query("insert into auth.users(id,email) values($1,$2) on conflict(id) do nothing", [id, `${id}@invariant.test`]);
  for (const [id, slug] of [[orgLocal, "extensoes-a"], [orgB, "extensoes-b"]]) await query("insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Extensões de teste','Extensões de teste') on conflict(id) do nothing", [id, slug]);
  for (const [user, org, role] of [[admin, orgLocal, "admin"], [adminB, orgB, "admin"], [viewer, orgLocal, "viewer"], [manager, orgLocal, "manager"]]) {
    await query("insert into user_organizations(user_id,organization_id,role,accepted_at) values($1,$2,$3,now()) on conflict(user_id,organization_id) do update set role=excluded.role,accepted_at=now(),revoked_at=null", [user, org, role]);
  }
  for (const platform of [actor, actor2]) {
    await query("insert into platform_admins(user_id,granted_by,scope,mfa_required,reason) values($1,$1,'full',false,'Teste de extensões') on conflict(user_id) do update set revoked_at=null,scope='full'", [platform]);
  }
});
beforeEach(async () => {
  await clean();
  await query("update platform_admins set revoked_at=null,scope='full' where user_id=$1", [actor]);
  await query("update user_organizations set revoked_at=null,accepted_at=now() where user_id in($1,$2,$3,$4)", [admin, adminB, viewer, manager]);
  catalog = (await admit()).catalog_id;
});
afterAll(async () => { await clean(); await pool.end(); });

describe("extensions: real authority and isolation", () => {
  it("members only read their link and no direct writing passes, including service_role", async () => {
    const id = await install();
    await configure(id);
    await configure(id, 0, true, null, randomUUID(), orgB, adminB);
    for (const [user, own, other] of [[viewer, orgLocal, orgB], [adminB, orgB, orgLocal]]) {
      expect((await withRole("authenticated", "select * from organization_extensions where organization_id=$1", [own], user)).rowCount).toBe(1);
      expect((await withRole("authenticated", "select * from organization_extensions where organization_id=$1", [other], user)).rowCount).toBe(0);
    }
    for (const role of ["anon", "authenticated", "service_role"] as const) {
      for (const command of ["insert", "update", "delete"]) {
        const statement = command === "insert" ? "insert into organization_extensions(organization_id,installation_id,enabled,configuration,revision) values($1,$2,false,'{}',1)" :
          command === "update" ? "update organization_extensions set enabled=false where organization_id=$1 and installation_id=$2" : "delete from organization_extensions where organization_id=$1 and installation_id=$2";
        await expect(withRole(role, statement, [orgLocal, id], admin)).rejects.toMatchObject({ code: "42501" });
      }
    }
    await query("update user_organizations set revoked_at=now() where user_id=$1", [viewer]);
    expect((await withRole("authenticated", "select * from organization_extensions", [], viewer)).rowCount).toBe(0);
  });

  it("active support reads the link only from the supported organization; invitation not accepted remains unread", async () => {
    const id = await install();
    await configure(id);
    await configure(id, 0, true, null, randomUUID(), orgB, adminB);
    const session = randomUUID();
    await query("insert into auth.sessions(id,user_id,aal) values($1,$2,'aal1')", [session, actor]);
    const read = async (org: string, sessionId: string) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        await c.query("set local role authenticated");
        await c.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: actor, role: "authenticated", session_id: sessionId }),
        ]);
        return (await c.query("select 1 from organization_extensions where organization_id=$1", [org])).rowCount;
      } finally {
        await c.query("rollback");
        c.release();
      }
    };
    try {

      await query("select public.fn_start_support($1,$2,$3,null,'support_readonly',600)", [actor, session, orgB]);
      expect(await read(orgB, session)).toBe(1);
      expect(await read(orgLocal, session)).toBe(0);
      expect(await read(orgB, randomUUID())).toBe(0);
      await query("update user_organizations set accepted_at=null where user_id=$1", [viewer]);
      expect((await withRole("authenticated", "select * from organization_extensions where organization_id=$1", [orgLocal], viewer)).rowCount).toBe(0);
    } finally {
      await query("delete from platform_support_sessions where auth_session_id=$1", [session]);
      await query("delete from auth.sessions where id=$1", [session]);
    }
  });

  it("closed instance tables and RPCs are not reachable by anon/authenticated", async () => {
    const id = await install();
    await configure(id);
    const calls: [string, unknown[]][] = [
      ["admit_catalog", [actor, randomUUID(), {}, "a".repeat(64)]], ["prepare_install", [actor, randomUUID(), catalog, "invariant", "guia-tarefas", "1.0.0", null]],
      ["revert_install", [actor, randomUUID(), id, 1]], ["remove_installation", [actor, randomUUID(), id, 1]],
      ["finish_install", [actor, randomUUID(), {}, "a".repeat(64), 1, "{}"]], ["fail_install", [actor, randomUUID(), "extension_download_failed"]],
      ["cancel_install", [actor, randomUUID()]], ["configure", [admin, orgLocal, id, randomUUID(), 0, true, null]],
    ];
    for (const role of ["anon", "authenticated"] as const) {
      for (const table of ["extension_catalogs", "extension_artifacts", "extension_installations", "extension_operations"]) {
        await expect(withRole(role, `select * from ${table}`)).rejects.toMatchObject({ code: "42501" });
      }
      for (const [name, args] of calls) await expect(withRole(role, `select fn_extensions_${name}(${args.map((_, i) => `$${i + 1}`).join(",")})`, args)).rejects.toMatchObject({ code: "42501" });
    }
    for (const table of ["extension_artifacts", "extension_installations"]) await expect(withRole("service_role", `delete from ${table}`)).rejects.toMatchObject({ code: "42501" });
    for (const role of ["anon", "authenticated"] as const) {
      await expect(withRole(role, "select * from fn_extensions_installation_counts($1)", [actor])).rejects.toMatchObject({ code: "42501" });
    }

    expect((await query("select to_regprocedure('public.fn_extensions_prepare_install(uuid,uuid,uuid,text,text,text)') is null as sumiu")).rows[0].sumiu).toBe(true);
    expect((await query("select to_regprocedure('public.fn_extensions_installation_counts()') is null as sumiu")).rows[0].sumiu).toBe(true);
  });

  it("revoked actor, viewer, manager, invitation not accepted and neighboring organization are rejected in the PRC", async () => {
    const id = await install();
    for (const who of [viewer, manager, adminB]) await expect(configure(id, 0, true, null, randomUUID(), orgLocal, who)).rejects.toThrow("extension_forbidden");
    await query("update user_organizations set accepted_at=null where user_id=$1", [admin]);
    await expect(configure(id)).rejects.toThrow("extension_forbidden");
    await query("update platform_admins set scope='support_readonly' where user_id=$1", [actor]);
    await expect(prepare()).rejects.toThrow("extension_forbidden");
    await query("update platform_admins set scope='full',revoked_at=now() where user_id=$1", [actor]);
    await expect(admit()).rejects.toThrow("extension_forbidden");
  });

  it("undo and remove are only for those who administer the installation, never for those who administer an organization", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    await update(v11, 1);
    for (const who of [admin, manager, viewer]) {
      await expect(undo(id, 2, randomUUID(), who)).rejects.toThrow("extension_forbidden");
      await expect(removes(id, 2, randomUUID(), who)).rejects.toThrow("extension_forbidden");
    }
    await query("update platform_admins set scope='support_readonly' where user_id=$1", [actor]);
    await expect(undo(id, 2)).rejects.toThrow("extension_forbidden");
    await expect(removes(id, 2)).rejects.toThrow("extension_forbidden");
    expect(await rowOf(id)).toMatchObject({ revision: 2, version: "1.1.0", removed_at: null });
  });
});

describe("extensions: transactional publishing and receipts", () => {
  it("Repeated prepare and finish return the same receipt and a single artifact/pointer", async () => {
    const key = randomUUID();
    const p = await prepare(base, key);
    expect(p.status).toBe("preparing");
    expect((await query("select * from extension_installations")).rowCount).toBe(0);
    expect(await prepare(base, key)).toEqual(p);
    const done = await finish(key);
    expect(done.status).toBe("completed");
    expect(await finish(key)).toEqual(done);
    expect(await prepare(base, key)).toEqual(done);
    expect((await query("select * from extension_installations where catalog_id=$1", [catalog])).rowCount).toBe(1);
    await expect(prepare(artifact("outro-guia"), key)).rejects.toThrow("extension_idempotency_conflict");
    await expect(rpc("finish_install", [actor, key, { ...base.manifest, configuration: { density: "compact", show_description: true } }, base.entry.sha256, base.entry.byte_length, JSON.stringify(base.manifest)])).rejects.toThrow("extension_artifact_mismatch");
  });

  it("cancellation prevents late completion; terminal failure does not release old execution", async () => {
    const p = await prepare();
    expect((await rpc("cancel_install", [actor, p.id])).status).toBe("cancelled");
    expect((await finish(p.id)).status).toBe("cancelled");
    expect((await query("select * from extension_installations where catalog_id=$1", [catalog])).rowCount).toBe(0);
    const retry = await prepare();
    const failed = await rpc("fail_install", [actor, retry.id, "extension_download_failed"]);
    expect(failed.status).toBe("failed");
    expect(await rpc("fail_install", [actor, retry.id, "extension_download_failed"])).toEqual(failed);
    expect(await finish(retry.id)).toEqual(failed);
    await expect(rpc("fail_install", [actor, retry.id, "corpo remoto malicioso"])).rejects.toThrow("extension_invalid_input");
    await expect(rpc("fail_install", [actor, retry.id, "extension_storage_failed"])).rejects.toThrow("extension_idempotency_conflict");
    const next = await prepare();
    expect((await finish(next.id)).status).toBe("completed");
  });

  it("monotonic admission invalidates preparation, preserves installation and rejects even divergent number", async () => {
    const c = (await query("select * from extension_catalogs where id=$1", [catalog])).rows[0];
    const key = randomUUID();
    const admitted = await admit([base.entry], 1, c.origin, key);
    expect(await admit([base.entry], 1, c.origin, key)).toEqual(admitted);
    const p = await prepare();
    await admit([base.entry], 2, c.origin);
    expect((await finish(p.id)).status).toBe("cancelled");
    expect((await finish(p.id)).error_code).toBe("extension_catalog_stale");
    await expect(admit([base.entry], 1, c.origin)).rejects.toThrow("extension_catalog_revision_conflict");
    await expect(admit([{ ...base.entry, sha256: "f".repeat(64) }], 2, c.origin)).rejects.toThrow("extension_catalog_revision_conflict");
    const id = await install();
    await admit([], 3, c.origin);
    expect((await query("select id from extension_installations where id=$1", [id])).rowCount).toBe(1);
  });

  it("repeated admission with the same key and different body is conflict, not a second receipt", async () => {
    const key = randomUUID();
    const url = origin();
    const firstLocal = await admit([base.entry], 1, url, key);
    expect(await admit([base.entry], 1, url, key)).toEqual(firstLocal);


    await expect(admit([], 2, url, key)).rejects.toThrow("extension_idempotency_conflict");
    await expect(admit([base.entry], 1, origin(), key)).rejects.toThrow("extension_idempotency_conflict");
    const receipts = await query("select count(*)::int n from extension_operations where id=$1", [key]);
    expect(receipts.rows[0].n).toBe(1);
    const cat = await query("select revision from extension_catalogs where origin=$1", [url]);
    expect(cat.rows[0].revision).toBe(1);
  });

  it("same version/different digest conflicts, update requires view revision, different origins coexist", async () => {
    await install();
    const c = (await query("select origin from extension_catalogs where id=$1", [catalog])).rows[0];
    await admit([{ ...base.entry, sha256: "f".repeat(64) }, artifact("guia-tarefas", "2.0.0").entry], 2, c.origin);
    await expect(prepare(base, randomUUID(), catalog, actor, 1)).rejects.toThrow("extension_version_conflict");
    await expect(prepare(artifact("guia-tarefas", "2.0.0"))).rejects.toThrow("extension_version_changed");
    expect((await prepare(artifact("guia-tarefas", "2.0.0"), randomUUID(), catalog, actor, 1)).kind).toBe("update");
    const other = (await admit()).catalog_id;
    await install(base, other);
    expect((await query("select * from extension_installations where publisher='invariant'")).rowCount).toBe(2);
  });

  it("input with store install fields: they are from the storefront, and the package cannot have them", async () => {
    const store = artifact("guia-da-loja");
    const entry = { ...store.entry, publisher_label: "Invariant", homepage: "https://invariant.test",
      repository: "https://invariant.test/repo", tags: ["vendas"], published_at: "2026-09-28" };
    const c = (await admit([entry])).catalog_id;
    const p = await prepare({ ...store, entry }, randomUUID(), c);
    const ready = await finish(p.id, { ...store, entry });
    expect(ready.status).toBe("completed");


    const divergent = { ...entry, display: { ...entry.display, category: "sales" } };
    const c2 = (await admit([divergent], 1, origin())).catalog_id;
    const p2 = await prepare({ ...store, entry: divergent }, randomUUID(), c2);
    await expect(finish(p2.id, { ...store, entry: divergent })).rejects.toThrow(/extension_artifact_mismatch/);
  });

  it("Exchanged bytes, hash, metadata and manifest do not publish anything", async () => {
    const p = await prepare();
    for (const args of [
      [base.manifest, "e".repeat(64), base.entry.byte_length], [base.manifest, base.entry.sha256, base.entry.byte_length + 1],
      [{ ...base.manifest, publisher: "invasor" }, base.entry.sha256, base.entry.byte_length],
      [{ ...base.manifest, permissions: ["tasks.read"] }, base.entry.sha256, base.entry.byte_length],
      [{ ...base.manifest, dependencies: ["codigo"] }, base.entry.sha256, base.entry.byte_length],
    ]) await expect(rpc("finish_install", [actor, p.id, ...args, JSON.stringify(base.manifest)])).rejects.toThrow("extension_artifact_mismatch");
    expect((await query("select * from extension_artifacts where sha256=$1", [base.entry.sha256])).rowCount).toBe(0);
    expect((await query("select status from extension_operations where id=$1", [p.id])).rows[0].status).toBe("preparing");
  });

  it("saves exact UTF-8 bytes, rejects reconstruction and sanitizes invalid JSON", async () => {
    const document = JSON.stringify(base.manifest, null, 2);
    const entry = { ...base.entry, sha256: createHash("sha256").update(document).digest("hex"), byte_length: Buffer.byteLength(document) };
    const c = (await query("select origin from extension_catalogs where id=$1", [catalog])).rows[0];
    await admit([entry], 2, c.origin);
    const p = await prepare();
    await expect(finish(p.id)).rejects.toThrow("extension_artifact_mismatch");
    await rpc("finish_install", [actor, p.id, base.manifest, entry.sha256, entry.byte_length, document]);
    expect((await query("select document from extension_artifacts where sha256=$1", [entry.sha256])).rows[0].document).toBe(document);
    const badDocument = "{invalid";
    const badEntry = { ...base.entry, name: "json-invalido", sha256: createHash("sha256").update(badDocument).digest("hex"), byte_length: Buffer.byteLength(badDocument) };
    await admit([entry, badEntry], 3, c.origin);
    const broken = await prepare(artifact("json-invalido"));
    await expect(rpc("finish_install", [actor, broken.id, artifact("json-invalido").manifest, badEntry.sha256, badEntry.byte_length, badDocument])).rejects.toMatchObject({ code: "P0001", message: "extension_artifact_mismatch" });
  });

  it("Catalog ceilings and identities include still publishable preparations", async () => {
    for (let i = 1; i < 8; i++) await admit();
    await expect(admit()).rejects.toThrow("extension_catalog_limit");
    const items = Array.from({ length: 128 }, (_, i) => artifact(`limite-${i + 1}`));
    const c = (await query("select origin from extension_catalogs where id=$1", [catalog])).rows[0];
    await admit(items.map(x => x.entry), 2, c.origin);
    let first = "";
    for (const item of items) {
      const p = await prepare(item);
      if (!first) first = p.id;
    }
    const other = (await query("select id from extension_catalogs where id<>$1 limit 1", [catalog])).rows[0].id;
    await expect(prepare(base, randomUUID(), other)).rejects.toThrow("extension_installation_limit");
    await finish(first, items[0]);
    await expect(prepare(base, randomUUID(), other)).rejects.toThrow("extension_installation_limit");
    const cancelled = (await query("select id from extension_operations where status='preparing' limit 1")).rows[0].id;
    await rpc("cancel_install", [actor, cancelled]);
    expect((await prepare(base, randomUUID(), other)).status).toBe("preparing");
  }, 180_000);

  it("replay also revalidates the current actor", async () => {
    const p = await prepare();
    await query("update platform_admins set revoked_at=now() where user_id=$1", [actor]);
    for (const attempt of [() => prepare(base, p.id), () => finish(p.id), () => rpc("fail_install", [actor, p.id, "extension_download_failed"]), () => rpc("cancel_install", [actor, p.id])]) await expect(attempt()).rejects.toThrow("extension_forbidden");
  });
});

describe("extensions: configuration with CAS and aggregate limit", () => {
  it("disabling and reactivating preserve configuration; replay preserves original result", async () => {
    const id = await install();
    const custom = { density: "compact", show_description: false };
    const key = randomUUID();
    const first = await configure(id, 0, true, custom, key);
    expect(first.result.organization_extension).toMatchObject({ revision: 1, enabled: true, configuration: custom });
    await configure(id, 1, false);
    const active = await configure(id, 2, true);
    expect(active.result.organization_extension).toMatchObject({ revision: 3, enabled: true, configuration: custom });
    expect(await configure(id, 0, true, custom, key)).toEqual(first);
    await expect(configure(id, 0, false, custom, key)).rejects.toThrow("extension_idempotency_conflict");
    await expect(configure(id, 1)).rejects.toThrow("extension_revision_conflict");
    await query("update user_organizations set revoked_at=now() where user_id=$1", [admin]);
    await expect(configure(id, 0, true, custom, key)).rejects.toThrow("extension_forbidden");
  });

  it("the same concurrent review only writes once; same key competitor returns identical receipt", async () => {
    const id = await install();
    const key = randomUUID();
    const [a, b] = await Promise.all([configure(id, 0, true, null, key), configure(id, 0, true, null, key)]);
    expect(a).toEqual(b);
    const race = await Promise.allSettled([configure(id, 1, false), configure(id, 1, true, { density: "compact", show_description: false })]);
    expect(race.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(race.find(r => r.status === "rejected")).toMatchObject({ reason: { message: "extension_revision_conflict" } });
  });

  it("two competing activations compete for the eighth spot without affecting another organization", async () => {
    const items = Array.from({ length: 9 }, (_, i) => artifact(`guia-${i + 1}`));
    const c = (await query("select origin from extension_catalogs where id=$1", [catalog])).rows[0];
    await admit(items.map(x => x.entry), 2, c.origin);
    const ids: string[] = [];
    for (const item of items) ids.push(await install(item));
    for (const id of ids.slice(0, 7)) await configure(id);
    const race = await Promise.allSettled(ids.slice(7).map(id => configure(id)));
    expect(race.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(race.find(r => r.status === "rejected")).toMatchObject({ reason: { message: "extension_active_limit" } });
    expect((await query("select count(*)::int n from organization_extensions where organization_id=$1 and enabled", [orgLocal])).rows[0].n).toBe(8);
    const ninthInstallation = ids[8];
    if (!ninthInstallation) throw new Error("Fixture incompleta: o teste exige nove extensões instaladas para disputar a oitava vaga");
    await configure(ninthInstallation, 0, true, null, randomUUID(), orgB, adminB);
  });
});

async function lockedClient(): Promise<PoolClient> {
  const c = await pool.connect();
  await c.query("begin");
  await c.query("select pg_advisory_xact_lock(255,1)");
  return c;
}
describe("extensions: coordination with core update", () => {
  it("preparation blocks INSERT and transition dispatched, until explicit cancellation", async () => {
    const p = await prepare();
    await expect(query("insert into system_update_runs(requested_by) values($1)", [actor])).rejects.toThrow("extension_preparation_in_progress");
    const update = (await query("insert into system_update_runs(requested_by,status) values($1,'failed') returning id", [actor])).rows[0].id;
    await expect(query("update system_update_runs set status='dispatched' where id=$1", [update])).rejects.toThrow("extension_preparation_in_progress");
    await rpc("cancel_install", [actor, p.id]);
    await query("update system_update_runs set status='dispatched' where id=$1", [update]);
    await expect(prepare()).rejects.toThrow("extension_core_update_in_progress");
    expect((await finish(p.id)).status).toBe("cancelled");
  });

  it("in-flight update gets a lock before preparing; no competing preparation appears", async () => {
    const c = await lockedClient();
    try {
      await c.query("insert into system_update_runs(requested_by) values($1)", [actor]);
      const pending = prepare();
      const assertion = expect(pending).rejects.toThrow("extension_core_update_in_progress");
      await c.query("commit");
      await assertion;
    } finally { await c.query("rollback"); c.release(); }
  });

  it("preparation not yet confirmed holds the core update on hold, not due to luck of timing", async () => {
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      await a.query("begin");
      await a.query("select public.fn_extensions_prepare_install($1,$2,$3,$4,$5,$6,$7)", [
        actor, randomUUID(), catalog, base.entry.publisher, base.entry.name, base.entry.version, null,
      ]);
      await b.query("begin");
      await b.query("set local lock_timeout = '700ms'");
      await expect(b.query("insert into system_update_runs(requested_by) values($1)", [actor]))
        .rejects.toMatchObject({ code: "55P03" });
      await b.query("rollback");
      await a.query("commit");
      await expect(query("insert into system_update_runs(requested_by) values($1)", [actor]))
        .rejects.toThrow("extension_preparation_in_progress");
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
    }
  });

  it("cancellation under lock terminates authority before late finish and allows updating", async () => {
    const p = await prepare();
    const c = await lockedClient();
    try {
      await c.query("select fn_extensions_cancel_install($1,$2)", [actor, p.id]);
      const late = finish(p.id);
      await c.query("commit");
      expect((await late).status).toBe("cancelled");
      await query("insert into system_update_runs(requested_by) values($1)", [actor]);
      expect((await query("select * from extension_installations where catalog_id=$1", [catalog])).rowCount).toBe(0);
    } finally { await c.query("rollback"); c.release(); }
  });

  it("same key prepare competitor does not duplicate; another key same identity is refused", async () => {
    const key = randomUUID();
    const [a, b] = await Promise.all([prepare(base, key), prepare(base, key)]);
    expect(a).toEqual(b);
    await expect(prepare()).rejects.toThrow("extension_preparation_in_progress");
  });
});

describe("extensions: update, undo last change and remove", () => {
  it("update changes the pointer, saves the previous one and does not touch the organization links", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    const custom = { density: "compact", show_description: false };
    await configure(id, 0, true, custom);
    await configure(id, 0, true, null, randomUUID(), orgB, adminB);
    await configure(id, 1, false, null, randomUUID(), orgB, adminB);
    const links = () => query("select organization_id,enabled,configuration,revision,updated_by,deactivated_by_removal_at from organization_extensions where installation_id=$1 order by organization_id", [id]);
    const beforeOfLinks = (await links()).rows;
    const before = await rowOf(id);
    const key = randomUUID();
    const preparation = await rpcBruto("prepare_install", [actor, key, catalog, "invariant", "guia-tarefas", "1.1.0", 1]);
    expect(preparation).toMatchObject({ kind: "update", status: "preparing", installation_id: id, organization_id: null, applied_now: true,
      result: { from_revision: 1, from_artifact_id: before.artifact_id, from_version: "1.0.0" } });
    const args = [actor, key, v11.manifest, v11.entry.sha256, v11.entry.byte_length, JSON.stringify(v11.manifest)];
    const doneLocal = await rpcBruto("finish_install", args);
    expect(doneLocal).toMatchObject({ kind: "update", status: "completed", applied_now: true,
      result: { from_revision: 1, from_version: "1.0.0", to_version: "1.1.0", organizations_active: 1 } });
    const after = await rowOf(id);
    expect(after).toMatchObject({ version: "1.1.0", previous_artifact_id: before.artifact_id, revision: 2, removed_at: null });
    expect(after.artifact_id).not.toBe(before.artifact_id);
    expect(doneLocal.result.to_artifact_id).toBe(after.artifact_id);
    expect((await links()).rows).toEqual(beforeOfLinks);
    const repetition = await rpcBruto("finish_install", args);
    expect(repetition.applied_now).toBe(false);
    expect({ ...repetition, applied_now: true }).toEqual(doneLocal);
    expect((await rpcBruto("prepare_install", [actor, key, catalog, "invariant", "guia-tarefas", "1.1.0", 1])).applied_now).toBe(false);
    expect(await rowOf(id)).toEqual(after);
  });

  it("every update preparation has output, and each output releases the system update", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    const outputs: [string, (op: string) => Promise<unknown>, string, string | null][] = [
      ["falha", op => rpc("fail_install", [actor, op, "extension_download_failed"]), "failed", "extension_download_failed"],
      ["cancelamento por outro administrador", op => rpc("cancel_install", [actor2, op]), "cancelled", null],
      ["revisão nova do catálogo", () => readmitir([base.entry, v11.entry], 3), "cancelled", "extension_catalog_stale"],
    ];
    for (const [output, leave, status, code] of outputs) {
      const p = await prepare(v11, randomUUID(), catalog, actor, 1);
      expect(p.kind, output).toBe("update");
      await expect(query("insert into system_update_runs(requested_by) values($1)", [actor]), output).rejects.toThrow("extension_preparation_in_progress");
      await leave(p.id);
      expect((await query("select status,error_code from extension_operations where id=$1", [p.id])).rows[0], output).toEqual({ status, error_code: code });
      expect((await finish(p.id, v11)).status, output).toBe(status);
      const run = (await query("insert into system_update_runs(requested_by) values($1) returning id", [actor])).rows[0].id;
      await query("update system_update_runs set status='success',finished_at=now() where id=$1", [run]);
    }
    expect(await rowOf(id)).toMatchObject({ version: "1.0.0", revision: 1, previous_artifact_id: null });
  });

  it("the revision seen is a precondition: the old tab does not change, does not undo and does not remove what was changed later", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    await expect(prepare(v11, randomUUID(), catalog, actor, 2)).rejects.toThrow("extension_version_changed");
    await update(v11, 1);


    expect((await update(base, 2)).kind).toBe("update");
    expect(await rowOf(id)).toMatchObject({ version: "1.0.0", revision: 3 });
    await expect(undo(id, 2)).rejects.toThrow("extension_version_changed");
    await expect(prepare(v11, randomUUID(), catalog, actor, 2)).rejects.toThrow("extension_version_changed");

    await removes(id, 3);
    expect((await update(base, 4)).kind).toBe("install");
    await expect(removes(id, 3)).rejects.toThrow("extension_version_changed");
    await expect(removes(id, 4)).rejects.toThrow("extension_version_changed");
    expect(await rowOf(id)).toMatchObject({ version: "1.0.0", revision: 5, removed_at: null });
  });

  it("undo is the opposite, it does not download anything and works with the out-of-catalog version", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    await configure(id);
    await update(v11, 1);
    const before = await rowOf(id);
    await readmitir([], 3);
    const artefatos = (await query("select count(*)::int n from extension_artifacts")).rows[0].n;
    const returnValue = await rpcBruto("revert_install", [actor, randomUUID(), id, 2]);
    expect(returnValue).toMatchObject({ kind: "revert", status: "completed", applied_now: true, organization_id: null, installation_id: id,
      catalog_id: catalog, publisher: "invariant", name: "guia-tarefas", version: "1.0.0",
      result: { from_revision: 2, from_version: "1.1.0", to_version: "1.0.0", from_artifact_id: before.artifact_id,
        to_artifact_id: before.previous_artifact_id, organizations_active: 1 } });
    expect(await rowOf(id)).toMatchObject({ version: "1.0.0", artifact_id: before.previous_artifact_id, previous_artifact_id: before.artifact_id, revision: 3 });
    await undo(id, 3);
    expect(await rowOf(id)).toMatchObject({ version: "1.1.0", artifact_id: before.artifact_id, previous_artifact_id: before.previous_artifact_id, revision: 4 });
    expect((await query("select count(*)::int n from extension_artifacts")).rows[0].n).toBe(artefatos);
    expect(await link(orgLocal, id)).toMatchObject({ enabled: true, revision: 1 });
  });

  it("undo refusal without previous, removed, preparation in progress and recent system update", async () => {
    const v12 = artifact("guia-tarefas", "1.2.0");
    await readmitir([base.entry, v11.entry, v12.entry], 2);
    const id = await install();
    await expect(undo(id, 1)).rejects.toThrow("extension_no_previous_version");
    await update(v11, 1);
    const p = await prepare(v12, randomUUID(), catalog, actor, 2);
    await expect(undo(id, 2)).rejects.toThrow("extension_preparation_in_progress");
    await rpc("cancel_install", [actor, p.id]);
    const run = (await query("insert into system_update_runs(requested_by,dispatched_at) values($1,now()-interval '1 minute') returning id", [actor])).rows[0].id;
    await expect(undo(id, 2)).rejects.toThrow("extension_core_update_in_progress");
    await expect(prepare(v12, randomUUID(), catalog, actor, 2)).rejects.toThrow("extension_core_update_in_progress");

    await query("update system_update_runs set dispatched_at=now()-interval '16 minutes' where id=$1", [run]);
    expect((await undo(id, 2)).status).toBe("completed");
    await query("update system_update_runs set status='failed',finished_at=now() where id=$1", [run]);
    await removes(id, 3);
    await expect(undo(id, 4)).rejects.toThrow("extension_removed");
    await expect(undo(randomUUID(), 1)).rejects.toThrow("extension_installation_not_found");
  });

  it("remove only disconnects active links, in all organizations, saves the configuration and does not wait for the system", async () => {
    const otherLocal = artifact("outro-guia");
    await readmitir([base.entry, otherLocal.entry], 2);
    const id = await install();
    const second = await install(otherLocal);
    const neighbor = await install(base, (await admit()).catalog_id);
    const custom = { density: "compact", show_description: false };
    await configure(id, 0, true, custom);
    await configure(id, 0, true, null, randomUUID(), orgB, adminB);
    await configure(second, 0, true);
    await configure(second, 0, true, null, randomUUID(), orgB, adminB);
    await configure(second, 1, false, null, randomUUID(), orgB, adminB);
    await configure(neighbor);

    const run = (await query("insert into system_update_runs(requested_by) values($1) returning id", [actor])).rows[0].id;
    const key = randomUUID();
    const removed = await rpcBruto("remove_installation", [actor, key, id, 1]);
    expect(removed).toMatchObject({ kind: "removal", status: "completed", applied_now: true, organization_id: null, installation_id: id,
      version: "1.0.0", result: { from_revision: 1, from_version: "1.0.0", organizations_disabled: [orgLocal, orgB], organizations_disabled_count: 2 } });
    const row = await rowOf(id);
    expect(row).toMatchObject({ revision: 2, removed_by: actor });
    expect(row.removed_at).not.toBeNull();
    for (const [org, configuration] of [[orgLocal, custom], [orgB, base.manifest.configuration]] as const) {
      const v = await link(org, id);
      expect(v).toMatchObject({ enabled: false, revision: 2, configuration: configuration, updated_by: actor });
      expect(v.deactivated_by_removal_at).not.toBeNull();
    }
    const otherRemoval = await removes(second, 1);
    expect(otherRemoval.result).toMatchObject({ organizations_disabled: [orgLocal], organizations_disabled_count: 1 });
    expect(await link(orgB, second)).toMatchObject({ enabled: false, revision: 2, updated_by: adminB, deactivated_by_removal_at: null });

    expect(await link(orgLocal, neighbor)).toMatchObject({ enabled: true, revision: 1 });
    const repetition = await rpcBruto("remove_installation", [actor, key, id, 1]);
    expect({ ...repetition, applied_now: true }).toEqual(removed);
    expect(repetition.applied_now).toBe(false);
    await expect(removes(id, 2)).rejects.toThrow("extension_removed");
    expect(await rowOf(id)).toEqual(row);
    expect(await activeInRemoved()).toBe(0);
    await query("update system_update_runs set status='failed',finished_at=now() where id=$1", [run]);
  });

  it("remove refusal ongoing preparation of the same identity and non-existent installation", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    const p = await prepare(v11, randomUUID(), catalog, actor, 1);
    await expect(removes(id, 1)).rejects.toThrow("extension_preparation_in_progress");
    await rpc("cancel_install", [actor, p.id]);
    await expect(removes(randomUUID(), 1)).rejects.toThrow("extension_installation_not_found");
    expect((await removes(id, 1)).status).toBe("completed");
  });

  it("configure refuses to remove installation; activating it erases the removal mark and deactivating it preserves it", async () => {
    const id = await install();
    await configure(id);
    await removes(id, 1);
    await expect(configure(id, 2, true)).rejects.toThrow("extension_removed");
    await expect(configure(id, 2, false)).rejects.toThrow("extension_removed");
    await update(base, 2);
    await configure(id, 2, false, { density: "compact", show_description: true });
    expect((await link(orgLocal, id)).deactivated_by_removal_at).not.toBeNull();
    await configure(id, 3, true);
    expect(await link(orgLocal, id)).toMatchObject({ enabled: true, revision: 4, deactivated_by_removal_at: null });
  });

  it("reinstalling clears the removal and the previous one, raises the revision and leaves the organizations unactivated", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    await configure(id);
    await update(v11, 1);
    await removes(id, 2);

    await readmitir([base.entry, { ...v11.entry, sha256: "f".repeat(64) }], 3);
    await expect(prepare(v11, randomUUID(), catalog, actor, 3)).rejects.toThrow("extension_version_conflict");
    await readmitir([base.entry, v11.entry], 4);
    const reinstalled = await update(v11, 3);
    expect(reinstalled).toMatchObject({ kind: "install", status: "completed", installation_id: id });
    const row = await rowOf(id);
    expect(row).toMatchObject({ version: "1.1.0", revision: 4, previous_artifact_id: null, removed_at: null, removed_by: null, installed_by: actor });
    const v = await link(orgLocal, id);
    expect(v).toMatchObject({ enabled: false, revision: 2 });
    expect(v.deactivated_by_removal_at).not.toBeNull();
  });

  it("the same version with another digest also conflicts with the previous version", async () => {
    await readmitir([base.entry, v11.entry], 2);
    await install();
    await update(v11, 1);
    await readmitir([{ ...base.entry, sha256: "f".repeat(64) }, v11.entry], 3);
    await expect(prepare(base, randomUUID(), catalog, actor, 2)).rejects.toThrow("extension_version_conflict");
  });

  it("repeating an old conclusion after another exchange returns the receipt, without indicating that the package was tampered with", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const installation = await prepare();
    const installed = await finish(installation.id);
    const id = installed.installation_id as string;
    const preparation = await prepare(v11, randomUUID(), catalog, actor, 1);
    const updated = await finish(preparation.id, v11);
    expect(await finish(installation.id)).toEqual(installed);
    await undo(id, 2);
    expect(await finish(preparation.id, v11)).toEqual(updated);
  });

  it("undo and remove with the same key and other order are conflict, not a second effect", async () => {
    await readmitir([base.entry, v11.entry], 2);
    const id = await install();
    await update(v11, 1);
    const k = randomUUID();
    const returnValue = await undo(id, 2, k);
    expect(await undo(id, 2, k)).toEqual(returnValue);
    await expect(undo(id, 3, k)).rejects.toThrow("extension_idempotency_conflict");
    await expect(removes(id, 3, k)).rejects.toThrow("extension_idempotency_conflict");
    const k2 = randomUUID();
    const removed = await removes(id, 3, k2);
    expect(await removes(id, 3, k2)).toEqual(removed);
    await expect(removes(id, 4, k2)).rejects.toThrow("extension_idempotency_conflict");
    await expect(removes(id, 3, k2, actor2)).rejects.toThrow("extension_idempotency_conflict");
    expect((await query("select count(*)::int n from extension_operations where id in ($1,$2)", [k, k2])).rows[0].n).toBe(2);
  });

  it("the ceiling of 128 only counts those not removed, it is valid for reinstallation and is not consumed by updates", async () => {


    const items = Array.from({ length: 127 }, (_, i) => artifact(`teto-${i + 1}`));
    const second = items[1];
    if (!second) throw new Error("Fixture incompleta: o teto exige 127 identidades neste catálogo");
    const firstNew = artifact("teto-1", "1.1.0");
    const extra = artifact("teto-extra");
    await readmitir([...items.map(x => x.entry), firstNew.entry], 2);
    const otherLocal = (await admit([base.entry, extra.entry])).catalog_id as string;
    const ids: string[] = [];
    for (const item of items) ids.push(await install(item));
    await install(base, otherLocal);
    await expect(prepare(extra, randomUUID(), otherLocal)).rejects.toThrow("extension_installation_limit");
    const updateLocal = await prepare(firstNew, randomUUID(), catalog, actor, 1);
    expect(updateLocal).toMatchObject({ kind: "update", status: "preparing" });
    await rpc("cancel_install", [actor, updateLocal.id]);
    await removes(ids[1] as string, 1);
    const p = await prepare(extra, randomUUID(), otherLocal);
    expect(p.status).toBe("preparing");
    await expect(prepare(second, randomUUID(), catalog, actor, 2)).rejects.toThrow("extension_installation_limit");
    await finish(p.id, extra);
    await expect(prepare(second, randomUUID(), catalog, actor, 2)).rejects.toThrow("extension_installation_limit");
    await removes(ids[2] as string, 1);
    expect((await prepare(second, randomUUID(), catalog, actor, 2)).kind).toBe("install");
  }, 180_000);

  it("counting between organizations only returns numbers, and they match the direct count", async () => {
    const otherLocal = artifact("outro-guia");
    await readmitir([base.entry, otherLocal.entry], 2);
    const id = await install();
    const second = await install(otherLocal);
    await configure(id);
    await configure(id, 0, true, null, randomUUID(), orgB, adminB);
    await configure(second);
    await configure(second, 0, true, null, randomUUID(), orgB, adminB);
    await configure(second, 1, false, null, randomUUID(), orgB, adminB);
    await removes(second, 1);
    await update(otherLocal, 2);

    for (const who of [admin, viewer]) {
      await expect(withRole("service_role", "select * from fn_extensions_installation_counts($1)", [who])).rejects.toThrow("extension_forbidden");
    }
    const count = await withRole("service_role", "select * from fn_extensions_installation_counts($1)", [actor]);
    expect(count.fields.map(f => f.name)).toEqual(["installation_id", "active_organizations", "awaiting_reactivation"]);
    const direct = await query(`select installation_id, count(*) filter (where enabled)::int active_organizations,
      count(*) filter (where not enabled and deactivated_by_removal_at is not null)::int awaiting_reactivation
      from organization_extensions group by installation_id`);
    const byId = (rows: { installation_id: string }[]) => Object.fromEntries(rows.map(r => [r.installation_id, r]));
    expect(byId(count.rows)).toEqual(byId(direct.rows));
    expect(byId(count.rows)[id]).toEqual({ installation_id: id, active_organizations: 2, awaiting_reactivation: 0 });
    expect(byId(count.rows)[second]).toEqual({ installation_id: second, active_organizations: 0, awaiting_reactivation: 1 });
  });
});

describe("extensions: race between activating in an organization and removing from installation", () => {
  async function waitLock(pid: number) {
    for (let attemptLocal = 0; attemptLocal < 200; attemptLocal += 1) {
      const r = await query("select wait_event_type from pg_stat_activity where pid=$1", [pid]);
      if (r.rows[0]?.wait_event_type === "Lock") return;
      await new Promise((resolves) => setTimeout(resolves, 50));
    }
    throw new Error("a segunda transação não chegou a esperar a primeira");
  }
  async function twoConnections<T>(body: (a: PoolClient, b: PoolClient, pidB: number) => Promise<T>) {
    const a = await pool.connect();
    const b = await pool.connect();
    try {
      const pidB = (await b.query("select pg_backend_pid() pid")).rows[0].pid as number;
      return await body(a, b, pidB);
    } finally {
      await a.query("rollback").catch(() => undefined);
      await b.query("rollback").catch(() => undefined);
      a.release();
      b.release();
    }
  }
  const outcome = (pendingLocal: Promise<unknown>) =>
    pendingLocal.then(
      () => "concluiu",
      (error: Error) => error.message,
    );

  it("activation that waited for removal receives extension_removed when removal confirms", async () => {
    const id = await install();
    await configure(id, 0, true, null, randomUUID(), orgB, adminB);
    await configure(id);
    await configure(id, 1, false);
    await twoConnections(async (a, b, pidB) => {
      await a.query("begin");
      await a.query("select public.fn_extensions_remove_installation($1,$2,$3,$4)", [actor, randomUUID(), id, 1]);
      const activation = outcome(
        b.query("select public.fn_extensions_configure($1,$2,$3,$4,$5,$6,$7)", [admin, orgLocal, id, randomUUID(), 2, true, null]),
      );
      await waitLock(pidB);
      await a.query("commit");
      expect(await activation).toBe("extension_removed");
    });
    expect(await link(orgLocal, id)).toMatchObject({ enabled: false, revision: 2, deactivated_by_removal_at: null });
    expect(await activeInRemoved()).toBe(0);
  });

  it("removal that waited for activation turns off the link it just recorded", async () => {
    const id = await install();
    await configure(id);
    await configure(id, 1, false);
    await twoConnections(async (a, b, pidB) => {
      await a.query("begin");
      await a.query("select public.fn_extensions_configure($1,$2,$3,$4,$5,$6,$7)", [admin, orgLocal, id, randomUUID(), 2, true, null]);
      const removal = b.query("select public.fn_extensions_remove_installation($1,$2,$3,$4) result", [actor, randomUUID(), id, 1]);
      const resultLocal = removal.then((r) => r.rows[0].result, (error: Error) => error.message);
      await waitLock(pidB);
      await a.query("commit");
      expect(await resultLocal).toMatchObject({ result: { organizations_disabled: [orgLocal] } });
    });
    expect(await link(orgLocal, id)).toMatchObject({ enabled: false, revision: 4 });
    expect(await activeInRemoved()).toBe(0);
  });
});
