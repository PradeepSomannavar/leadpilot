import { createHash, randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { code?: string; message?: string } | null };

function fakeClient(tables: Record<string, Row[]>, rpcs: Record<string, (args: Row) => Result> = {}) {
  const inCalls: Array<{ table: string; size: number }> = [];
  return {
    inCalls,
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const builder = {
        select: () => builder,


        or: (filter: string) => {
          const matches = (row: Row, clause: string) => {
            const [column, op, ...rest] = clause.split(".");
            const value = rest.join(".");
            return op === "is" ? (row[column!] ?? null) === null : row[column!] === value;
          };
          const groups = filter.startsWith("and(")
            ? filter.slice(4, -1).split("),and(").map((group) => group.split(","))
            : filter.split(",").map((clause) => [clause]);
          rows = rows.filter((row) => groups.some((groupLocal) => groupLocal.every((clause) => matches(row, clause))));
          return builder;
        },
        order: () => builder,
        eq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] === value)), builder),
        neq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] !== value)), builder),
        is: (column: string, value: unknown) =>
          ((rows = rows.filter((row) => (row[column] ?? null) === value)), builder),
        not: (column: string, operator: string, value: unknown) => {
          if (operator === "in") {
            const excluded = String(value).replace(/^\(|\)$/g, "").split(",");
            rows = rows.filter((row) => !excluded.includes(String(row[column])));
          } else {
            rows = rows.filter((row) => (row[column] ?? null) !== value);
          }
          return builder;
        },
        in: (column: string, values: unknown[]) => {
          inCalls.push({ table, size: values.length });
          rows = rows.filter((row) => values.includes(row[column]));
          return builder;
        },
        limit: (count: number) => ((rows = rows.slice(0, count)), builder),
        maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        single: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
        then: (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) =>
          Promise.resolve({ data: rows, error: null }).then(resolve, reject),
      };
      return builder;
    },
    rpcCalls: [] as Array<{ name: string; args: Row }>,
    rpc(name: string, args: Row) {
      this.rpcCalls.push({ name, args });
      return Promise.resolve(rpcs[name]?.(args) ?? { data: [], error: null });
    },
  };
}

const mocks = vi.hoisted(() => ({
  admin: null as unknown,
  session: null as unknown,
  audit: vi.fn(),
  auditForOrganizations: vi.fn(),
  warn: vi.fn(),
  platform: vi.fn(),
}));
vi.mock("@/lib/env", () => ({
  env: { EXTENSIONS_LOCAL_CATALOG_ORIGIN: "", NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.session }));
vi.mock("@/lib/audit", () => ({
  audit: mocks.audit,
  auditForOrganizations: mocks.auditForOrganizations,
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: mocks.warn, error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(),
  isMfaOutstanding: vi.fn(),
  sessionAal: vi.fn(),
}));
vi.mock("./http", async (importOriginal) => ({
  ...(await importOriginal<typeof HttpModule>()),
  requireExtensionPlatformFor: () => mocks.platform(),
}));

import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

import type * as HttpModule from "./http";

import { UNREADABLE_PACKAGE_REASON } from "./instalada";
import {
  configureExtension,
  listExtensions,
  loadCrmExtensions,
  readExtensionOperation,
  removeExtension,
  revertExtension,
} from "./service";

const ORG_A = randomUUID();
const ORG_B = randomUUID();
const ACTOR = randomUUID();
const CATALOG = randomUUID();
const USER = { id: ACTOR, is_platform_admin: true, support: null } as unknown as AuthUser;
const ORG = { orgId: ORG_A, role: "admin" } as unknown as ActiveOrg;

function artifact(name: string, version = "1.0.0"): Row {
  const manifest = {
    format_version: 1,
    profile: "declarative",
    publisher: "acme",
    name,
    version,
    license: "MIT",
    host_api: { min: 1, max: 2 },
    permissions: ["navigation.tasks"],
    dependencies: [],
    data: { mode: "none" },
    display: {
      title: { "pt-BR": `Guia ${name}` },
      summary: { "pt-BR": "Orientações para o trabalho." },
      category: "productivity",
      icon: "ListChecks",
    },
    configuration: { density: "comfortable", show_description: true },
    contributions: {
      crm_cards: [
        {
          id: "primeiros-passos",
          title: { "pt-BR": "Primeiros passos" },
          description: { "pt-BR": "Abra a lista de tarefas." },
          icon: "BookOpen",
          blocks: [{ heading: { "pt-BR": "Comece" }, body: { "pt-BR": "Revise as tarefas." } }],
          action: { label: { "pt-BR": "Abrir tarefas" }, capability: "tasks.open" },
        },
      ],
    },
  };
  const document = JSON.stringify(manifest);
  return {
    id: randomUUID(),
    sha256: createHash("sha256").update(document).digest("hex"),
    byte_length: Buffer.byteLength(document),
    manifest,
    document,
  };
}

function installationRow(artifactRow: Row, overrides: Row = {}): Row {
  return {
    id: randomUUID(),
    catalog_id: CATALOG,
    artifact_id: artifactRow.id,
    previous_artifact_id: null,
    publisher: "acme",
    name: (artifactRow.manifest as { name: string }).name,
    version: (artifactRow.manifest as { version: string }).version,
    revision: 1,
    removed_at: null,
    ...overrides,
  };
}

function operationRow(overrides: Row = {}): Row {
  return {
    id: randomUUID(),
    kind: "install",
    status: "completed",
    actor_id: ACTOR,
    organization_id: null,
    catalog_id: CATALOG,
    installation_id: null,
    publisher: "acme",
    name: "guia",
    version: "1.0.0",
    entry: null,
    result: null,
    error_code: null,
    created_at: "2026-09-16T10:00:00.000Z",
    updated_at: "2026-09-16T10:00:00.000Z",
    ...overrides,
  };
}

const catalogRow = {
  id: CATALOG,
  origin: "https://catalogo.example",
  revision: 1,
  digest: "a".repeat(64),
  snapshot: { format_version: 1, origin: "https://catalogo.example", revision: 1, entries: [] },
  admitted_at: "2026-09-16T09:00:00.000Z",
};

beforeEach(() => {
  mocks.audit.mockReset();
  mocks.auditForOrganizations.mockReset();
  mocks.warn.mockReset();
  mocks.platform.mockReset();
  mocks.platform.mockResolvedValue({ ok: true });
  mocks.session = fakeClient({});
});

describe("listExtensions", () => {
  it("over 128 recorded artifacts never make current installations unreadable", async () => {


    const old = Array.from({ length: 60 }, (_, index) => artifact(`antigo-${index}`));
    const current = Array.from({ length: 70 }, (_, index) => artifact(`guia-${index}`, "1.1.0"));
    const previousLocal = artifact("guia-0", "1.0.0");
    const installations = current.map((row, index) =>
      installationRow(row, index === 0 ? { previous_artifact_id: previousLocal.id, revision: 2 } : {}),
    );
    const admin = fakeClient({
      extension_catalogs: [catalogRow],
      extension_artifacts: [...old, previousLocal, ...current],
      extension_installations: installations,
      extension_operations: [],
    });
    mocks.admin = admin;

    const view = await listExtensions(USER, ORG);

    expect(view.installations).toHaveLength(70);
    expect(view.installations.filter((item) => !item.compatible)).toEqual([]);
    expect(view.installations.some((item) => item.compatibility_reason === UNREADABLE_PACKAGE_REASON)).toBe(false);

    expect(admin.rpcCalls).toContainEqual({
      name: "fn_extensions_installation_counts",
      args: { p_actor: ACTOR },
    });
    expect(view.installations[0]).toMatchObject({
      installation_revision: 2,
      previous: { version: "1.0.0", compatible: true, in_catalog: false },
      active_organizations: 0,
    });
    const artifactReads = admin.inCalls.filter((call) => call.table === "extension_artifacts");
    expect(artifactReads.length).toBeGreaterThan(1);
    expect(Math.max(...artifactReads.map((call) => call.size))).toBeLessThanOrEqual(64);
  });

  it("unknown receipt types leave the list without breaking management", async () => {
    const known = operationRow();
    const future = operationRow({ kind: "migration" });
    mocks.admin = fakeClient({
      extension_catalogs: [catalogRow],
      extension_artifacts: [],
      extension_installations: [],
      extension_operations: [future, known],
    });

    const view = await listExtensions(USER, ORG);

    expect(view.operations.map((item) => item.id)).toEqual([known.id]);
    expect(mocks.warn).toHaveBeenCalledWith("[extensions] recibo de versão mais nova", {
      operation_id: future.id,
    });
  });

  it("installation admins read platform and active-organization receipts, never another organization's", async () => {
    const fromPlatform = operationRow({ kind: "removal" });
    const fromActive = operationRow({ kind: "configure", organization_id: ORG_A });
    const ofOther = operationRow({ kind: "configure", organization_id: ORG_B });
    mocks.admin = fakeClient({ extension_operations: [fromPlatform, fromActive, ofOther] });

    expect((await readExtensionOperation(fromPlatform.id as string, ORG_A, true)).id).toBe(fromPlatform.id);
    expect((await readExtensionOperation(fromActive.id as string, ORG_A, true)).id).toBe(fromActive.id);
    await expect(readExtensionOperation(ofOther.id as string, ORG_A, true)).rejects.toMatchObject({
      code: "extension_operation_not_found",
      status: 404,
    });
  });

  it("direct receipt reads return readable 409, not validation 422", async () => {
    const futureLocal = operationRow({ status: "rolled_back" });
    mocks.admin = fakeClient({ extension_operations: [futureLocal] });

    await expect(readExtensionOperation(futureLocal.id as string, null, true)).rejects.toMatchObject({
      code: "extension_operation_unreadable",
      status: 409,
    });
  });
});

describe("listExtensions: removed installations and platform verification", () => {
  it("old removed packages remain reinstallable; searches by catalog identities, not recency", async () => {
    const removed = Array.from({ length: 150 }, (_, index) =>
      installationRow(artifact(`removida-${index}`), {
        revision: 3,
        removed_at: new Date(Date.UTC(2026, 8, 16, 12, 0, 0) - index * 60_000).toISOString(),
      }),
    );
    const listed = artifact("removida-149");
    const manifestLocal = listed.manifest as Record<string, unknown>;
    const input = {
      publisher: manifestLocal.publisher,
      name: manifestLocal.name,
      version: manifestLocal.version,
      license: manifestLocal.license,
      host_api: manifestLocal.host_api,
      display: manifestLocal.display,
      permissions: manifestLocal.permissions,
      sha256: listed.sha256,
      byte_length: listed.byte_length,
    };
    mocks.admin = fakeClient({
      extension_catalogs: [{ ...catalogRow, snapshot: { ...catalogRow.snapshot, entries: [input] } }],
      extension_artifacts: [],
      extension_installations: removed,
      extension_operations: [],
    });

    const view = await listExtensions(USER, ORG);

    expect(view.catalogs[0]?.entries).toHaveLength(1);
    expect(view.removed_installations).toEqual([
      expect.objectContaining({ id: removed[149]!.id, name: "removida-149", revision: 3 }),
    ]);
  });

  it("reinstalled packages do not consume the organization's Removed-card cap", async () => {


    const active = Array.from({ length: 10 }, (_, index) => installationRow(artifact(`ativa-${index}`)));
    const removedLocal = Array.from({ length: 120 }, (_, index) =>
      installationRow(artifact(`fora-${index}`), { revision: 2, removed_at: "2026-09-10T10:00:00.000Z" }),
    );
    const mark = (installation: Row) => ({
      organization_id: ORG_A,
      installation_id: installation.id,
      enabled: false,
      configuration: { density: "comfortable", show_description: true },
      revision: 2,
      deactivated_by_removal_at: "2026-09-10T10:00:00.000Z",
    });
    mocks.admin = fakeClient({
      extension_catalogs: [catalogRow],
      extension_artifacts: [],
      extension_installations: [...active, ...removedLocal],
      extension_operations: [],
    });
    mocks.session = fakeClient({ organization_extensions: [...active, ...removedLocal].map(mark) });

    const view = await listExtensions(USER, ORG);

    expect(view.installations.filter((item) => item.removed_at !== null)).toHaveLength(120);
    expect(view.installations.filter((item) => item.removed_at === null)).toHaveLength(10);
  });

  it("versions of one identity across batches do not duplicate removed packages", async () => {
    const inputs = ["1.0.0", "1.1.0"].flatMap((version) =>
      Array.from({ length: 20 }, (_, index) => index).map((index) => {
        const item = artifact(`dupla-${index}`, version);
        const manifestLocal2 = item.manifest as Record<string, unknown>;
        return {
          publisher: manifestLocal2.publisher,
          name: manifestLocal2.name,
          version,
          license: manifestLocal2.license,
          host_api: manifestLocal2.host_api,
          display: manifestLocal2.display,
          permissions: manifestLocal2.permissions,
          sha256: item.sha256,
          byte_length: item.byte_length,
        };
      }),
    );
    const removedLocal2 = installationRow(artifact("dupla-7"), { revision: 3, removed_at: "2026-09-10T10:00:00.000Z" });
    const admin = fakeClient({
      extension_catalogs: [{ ...catalogRow, snapshot: { ...catalogRow.snapshot, entries: inputs } }],
      extension_artifacts: [],
      extension_installations: [removedLocal2],
      extension_operations: [],
    });
    mocks.admin = admin;

    const view = await listExtensions(USER, ORG);

    expect(view.removed_installations.map((item) => item.id)).toEqual([removedLocal2.id]);
  });

  it("failed platform verification is an error, not ordinary-member management", async () => {
    mocks.admin = fakeClient({ extension_catalogs: [catalogRow] });
    mocks.platform.mockResolvedValue({ ok: false, response: new Response(null, { status: 503 }) });
    await expect(listExtensions(USER, ORG)).rejects.toMatchObject({
      code: "upstream_unavailable",
      status: 503,
    });

    mocks.platform.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await listExtensions(USER, ORG)).can_install).toBe(false);
  });
});

describe("database failure without a known code", () => {
  it("records database cause without logging expected domain errors as noise", async () => {
    let reply: Result = {
      data: null,
      error: { code: "42P01", message: 'relation "public.extension_installations" does not exist' },
    };
    mocks.admin = fakeClient({}, { fn_extensions_remove_installation: () => reply });

    await expect(
      removeExtension(ACTOR, randomUUID(), randomUUID(), { expected_installation_revision: 1 }),
    ).rejects.toMatchObject({ code: "upstream_unavailable", status: 503 });
    expect(mocks.warn).toHaveBeenCalledWith("[extensions] falha do banco sem código conhecido", {
      db_code: "42P01",
      detail: 'relation "public.extension_installations" does not exist',
    });


    mocks.warn.mockReset();
    reply = { data: null, error: { code: "P0001", message: "extension_removed" } };
    await expect(
      removeExtension(ACTOR, randomUUID(), randomUUID(), { expected_installation_revision: 1 }),
    ).rejects.toMatchObject({ code: "extension_removed", status: 410 });
    expect(mocks.warn).not.toHaveBeenCalled();
  });
});

describe("audits only actual transitions", () => {
  it("removal records instance and each disabled organization; retries record nothing", async () => {
    const installation = randomUUID();
    let applied = true;
    mocks.admin = fakeClient({}, {
      fn_extensions_remove_installation: () => ({
        data: {
          ...operationRow({
            kind: "removal",
            installation_id: installation,
            result: {
              from_revision: 3,
              from_version: "1.0.0",
              organizations_disabled: [ORG_A, ORG_B],
              organizations_disabled_count: 2,
            },
          }),
          applied_now: applied,
        },
        error: null,
      }),
    });

    const receipt = await removeExtension(ACTOR, randomUUID(), installation, {
      expected_installation_revision: 3,
    });
    expect(receipt).toMatchObject({ kind: "removal", organizations_affected: 2, from_revision: 3 });
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "extension.removed",
        metadata: expect.objectContaining({ organizations_disabled_count: 2 }),
      }),
    );
    expect(mocks.auditForOrganizations).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "extension.deactivated_by_removal",
        metadata: expect.objectContaining({ reason: "installation_removed" }),
      }),
      [ORG_A, ORG_B],
    );

    applied = false;
    mocks.audit.mockReset();
    mocks.auditForOrganizations.mockReset();
    await removeExtension(ACTOR, randomUUID(), installation, { expected_installation_revision: 3 });
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.auditForOrganizations).not.toHaveBeenCalled();
  });

  it("undo projects active-organization count into receipt and audit, including zero", async () => {
    const installation = randomUUID();
    for (const activeLocal of [3, 0]) {
      mocks.audit.mockReset();
      mocks.admin = fakeClient({}, {
        fn_extensions_revert_install: () => ({
          data: {
            ...operationRow({
              kind: "revert",
              installation_id: installation,
              result: { from_revision: 2, from_version: "1.1.0", to_version: "1.0.0", organizations_active: activeLocal },
            }),
            applied_now: true,
          },
          error: null,
        }),
      });
      const receiptLocal = await revertExtension(ACTOR, randomUUID(), installation, { expected_installation_revision: 2 });
      expect(receiptLocal).toMatchObject({ kind: "revert", organizations_affected: activeLocal, to_version: "1.0.0" });
      expect(mocks.audit).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "extension.reverted",
          metadata: expect.objectContaining({ organizations_active: activeLocal }),
        }),
      );
    }
  });

  it("repeated configuration with the same key writes no second row", async () => {
    const installation = randomUUID();
    mocks.admin = fakeClient({}, {
      fn_extensions_configure: () => ({
        data: {
          ...operationRow({ kind: "configure", organization_id: ORG_A, installation_id: installation }),
          applied_now: false,
        },
        error: null,
      }),
    });

    await configureExtension(ACTOR, ORG_A, installation, randomUUID(), {
      expected_revision: 1,
      enabled: false,
      configuration: { density: "compact", show_description: true },
    });
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("loadCrmExtensions", () => {
  it("hub preserves installation order, not database key order", async () => {
    const [a, b, c] = ["fase-1", "fase-2", "fase-3"].map((name) => artifact(name));
    const [ai, ib, ic] = [
      installationRow(a!, { installed_at: "2026-10-28T15:32:40.456564+00:00" }),
      installationRow(b!, { installed_at: "2026-10-28T15:32:41.8+00:00" }),
      installationRow(c!, { installed_at: "2026-10-28T15:32:43.368924+00:00" }),
    ];
    const link = (installation: Row): Row => ({
      organization_id: ORG_A,
      installation_id: installation.id,
      enabled: true,
      configuration: { density: "comfortable", show_description: true },
      revision: 1,
      deactivated_by_removal_at: null,
    });
    mocks.admin = fakeClient({
      extension_installations: [ic!, ai!, ib!],
      extension_artifacts: [a!, b!, c!],
    });

    mocks.session = fakeClient({ organization_extensions: [link(ic!), link(ai!), link(ib!)] });

    const guides = await loadCrmExtensions(ORG_A);

    expect(guides.map((guide) => guide.manifest.name)).toEqual(["fase-1", "fase-2", "fase-3"]);
  });
});
