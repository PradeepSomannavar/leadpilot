import { beforeEach, describe, expect, it, vi } from "vitest";

import { DELETION_ROOTS } from "@/lib/settings/apagar-dados-operacionais";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER = "11111111-1111-4111-8111-111111111111";
const NAME_OF_ORG = "Clínica Bem Viver";

interface Deletion {
  tabela: string;
  filtros: Record<string, unknown>;
}

const deletions: Deletion[] = [];
const auditadas: Array<Record<string, unknown>> = [];

let role = "admin";
let isPlatformAdmin = false;
let scope: string | null = "full";
let mfaPending = false;
let nameInDatabase: string | null = NAME_OF_ORG;

let tableThatFailure: string | null = null;

const rowsByTable: Record<string, number> = {};

let filesInBucket: Array<{ name: string }> = [];
const removedDoBucket: string[][] = [];
let listingBucketFailure = false;

vi.mock("next/headers", () => ({
  headers: async () => new Map<string, string>([["x-request-id", "req-teste"]]),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (e: Record<string, unknown>) => {
    auditadas.push(e);
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: USER, is_platform_admin: isPlatformAdmin, platform_admin_scope: isPlatformAdmin ? scope : null })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: NAME_OF_ORG, role: role })),
  isMfaOutstanding: vi.fn(async () => mfaPending),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse() }));

function customerFalse() {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const functionObjectnativecode = {
        eq(column: string, value: unknown) {
          filters[column] = value;
          return functionObjectnativecode;
        },
        delete(optionsLocal?: { count?: string }) {
          const target = {
            eq(column: string, value: unknown) {
              filters[column] = value;
              return target;
            },
            then(resolve: (r: unknown) => void) {
              deletions.push({ tabela: table, filtros: { ...filters } });
              if (tableThatFailure === table) {
                resolve({ count: null, error: { code: "23503", message: `falhou em ${table}` } });
                return;
              }
              resolve({ count: rowsByTable[table] ?? 0, error: null });
            },
          };
          return target;
        },
        select(columns: string) {
          return functionObjectnativecode;
        },
        async maybeSingle() {
          if (table !== "organizations") return { data: null, error: null };
          if (filters.id !== ORG) return { data: null, error: null };
          return {
            data: nameInDatabase === null ? null : { display_name: nameInDatabase },
            error: null,
          };
        },
      };
      return functionObjectnativecode;
    },
    storage: {
      from(bucket: string) {
        if (bucket !== "propostas") throw new Error(`bucket inesperado: ${bucket}`);
        return {
          async list(folder: string, options?: { limit?: number }) {
            if (listingBucketFailure) return { data: null, error: { message: "falhou" } };
            if (folder !== ORG) return { data: [], error: null };
            const limit = options?.limit ?? 100;
            return { data: filesInBucket.slice(0, limit), error: null };
          },
          async remove(paths: string[]) {
            removedDoBucket.push(paths);
            const names = new Set(paths.map((c) => c.split("/").pop()));
            filesInBucket = filesInBucket.filter((a) => !names.has(a.name));
            return { data: null, error: null };
          },
        };
      },
    },
  };
}

import { deleteOrganizationOperationalDataAction } from "@/app/actions/settings/apagarDadosOperacionaisDaOrganizacao";

beforeEach(() => {
  deletions.length = 0;
  auditadas.length = 0;
  role = "admin";
  isPlatformAdmin = false;
  scope = "full";
  mfaPending = false;
  nameInDatabase = NAME_OF_ORG;
  tableThatFailure = null;
  for (const k of Object.keys(rowsByTable)) delete rowsByTable[k];
  filesInBucket = [];
  removedDoBucket.length = 0;
  listingBucketFailure = false;
});

describe("danger zone: erasure does not leave the organization itself", () => {
  it("every DELETE issued carries organization_id = that of the SESSION", async () => {
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(true);

    expect(deletions.length).toBe(DELETION_ROOTS.length);
    expect(deletions.length).toBeGreaterThan(0);

    const withoutFilter = deletions.filter((d) => d.filtros.organization_id !== ORG);
    expect(withoutFilter.map((d) => d.tabela)).toEqual([]);
  });

  it("no DELETE uses another organization, not even due to variable error", async () => {
    await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    for (const d of deletions) {
      expect(d.filtros.organization_id).not.toBe(OTHER_ORG);
      expect(d.filtros.organization_id).toBeTruthy();
    }
  });

  it("erases exactly the seven declared roots — no more table, no less", async () => {
    await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    expect(deletions.map((d) => d.tabela)).toEqual([
      "messages",
      "conversations",
      "calendar_appointments",
      "orders",
      "crm_proposals",
      "crm_leads",
      "contacts",
    ]);
  });

  it("contacts comes out last: the three RESTRICT FKs come before it", async () => {
    await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    const order = deletions.map((d) => d.tabela);
    const postContacts = order.indexOf("contacts");
    expect(postContacts).toBeGreaterThan(-1);
    for (const restricted of ["messages", "conversations", "calendar_appointments"]) {
      expect(order.indexOf(restricted)).toBeGreaterThan(-1);
      expect(order.indexOf(restricted)).toBeLessThan(postContacts);
    }
  });

  it("no table that the feature promises to PRESERVE appears on deletion", async () => {
    await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    const deleted = new Set(deletions.map((d) => d.tabela));
    for (const preserved of [
      "organizations",
      "user_organizations",
      "crm_pipelines",
      "crm_stages",
      "ai_agents",
      "ai_provider_credentials",
      "channel_sessions",
      "api_tokens",
      "api_audit_log",
      "lgpd_requests",
    ]) {
      expect(deleted.has(preserved)).toBe(false);
    }
  });
});

describe("danger zone: who can pull the trigger", () => {
  for (const roleWithoutPower of ["agent", "viewer", "manager"]) {
    it(`${roleWithoutPower} receives forbidden_role and issues no DELETE`, async () => {
      role = roleWithoutPower;
      const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
      expect(r).toEqual({ ok: false, error: "forbidden_role" });
      expect(deletions).toEqual([]);
      expect(auditadas).toEqual([]);
    });
  }

  it("session with pending MFA factor does not delete anything", async () => {
    mfaPending = true;
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    expect(r).toEqual({ ok: false, error: "mfa_required" });
    expect(deletions).toEqual([]);
  });

  it("platform admin passes even without admin role in the tenant", async () => {
    role = "viewer";
    isPlatformAdmin = true;
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    expect(r.ok).toBe(true);
    expect(deletions.length).toBe(DELETION_ROOTS.length);
  });

  it("platform admin READ ONLY who is a viewer in the company does not delete anything", async () => {
    role = "viewer";
    isPlatformAdmin = true;
    scope = "support_readonly";
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    expect(r).toEqual({ ok: false, error: "forbidden_role" });
    expect(deletions).toEqual([]);
    expect(auditadas).toEqual([]);
  });
});

describe("danger zone: confirmation is checked on the SERVER", () => {
  it("Wrong name doesn't delete anything, even with admin role", async () => {
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: "Clinica Bem Viver" });
    expect(r).toEqual({ ok: false, error: "confirmacao_nao_confere" });
    expect(deletions).toEqual([]);
  });

  it("empty string is rejected before touching the bank", async () => {
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: "   " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("confirmacao_nao_confere");
    expect(deletions).toEqual([]);
  });

  it("the name checked is that of the BANK — changing it there overturns the old confirmation", async () => {
    nameInDatabase = "Outro Nome Ltda";
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });
    expect(r).toEqual({ ok: false, error: "confirmacao_nao_confere" });
    expect(deletions).toEqual([]);

    const right = await deleteOrganizationOperationalDataAction({ confirmNome: "Outro Nome Ltda" });
    expect(right.ok).toBe(true);
  });
});

describe("danger zone: erasure leaves a trace", () => {
  it("audits org.dados_operacionais_erased with counts", async () => {
    rowsByTable.messages = 12;
    rowsByTable.contacts = 3;
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(true);
    if (r.ok) expect(r.counts).toMatchObject({ messages: 12, contacts: 3 });
    expect(auditadas.length).toBe(1);
    expect(auditadas[0]).toMatchObject({
      action: "org.dados_operacionais_apagados",
      organizationId: ORG,
      actorUserId: USER,
      bypassedRls: true,
    });
    expect((auditadas[0]!.metadata as { counts: Record<string, number> }).counts.messages).toBe(12);
  });

  it("stop in the middle audits what has ALREADY been deleted — it does not disappear with the partial count", async () => {
    rowsByTable.messages = 7;
    rowsByTable.conversations = 2;
    tableThatFailure = "crm_leads";

    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("db_error");


    expect(deletions.map((d) => d.tabela)).not.toContain("contacts");
    expect(auditadas.length).toBe(1);
    const meta = auditadas[0]!.metadata as { counts: Record<string, number>; falhou_em?: string };
    expect(meta.counts.messages).toBe(7);
    expect(meta.falhou_em).toBe("crm_leads");
  });
});

describe("danger zone: D10 — proposal PDFs disappear together (bucket `propostas`)", () => {
  it("cleans the organization folder in the bucket and audits the count", async () => {
    filesInBucket = [{ name: "p1.pdf" }, { name: "p2.pdf" }];
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(true);
    expect(removedDoBucket).toEqual([[`${ORG}/p1.pdf`, `${ORG}/p2.pdf`]]);
    const meta = auditadas[0]!.metadata as { pdfs_removidos: number };
    expect(meta.pdfs_removidos).toBe(2);
  });

  it("more than 100 files: page the list and remove ALL (I7)", async () => {
    filesInBucket = Array.from({ length: 137 }, (_, i) => ({ name: `p${i}.pdf` }));
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(true);
    const totalRemoved = removedDoBucket.flat().length;
    expect(totalRemoved).toBe(137);
    const meta = auditadas[0]!.metadata as { pdfs_removidos: number };
    expect(meta.pdfs_removidos).toBe(137);
  });

  it("empty folder: does not call remove, pdfs_removidos = 0", async () => {
    filesInBucket = [];
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(true);
    expect(removedDoBucket).toEqual([]);
    const meta = auditadas[0]!.metadata as { pdfs_removidos: number };
    expect(meta.pdfs_removidos).toBe(0);
  });

  it("bucket listing fails: data reset does not fail because of this", async () => {
    filesInBucket = [{ name: "p1.pdf" }];
    listingBucketFailure = true;
    const r = await deleteOrganizationOperationalDataAction({ confirmNome: NAME_OF_ORG });

    expect(r.ok).toBe(true);
    expect(removedDoBucket).toEqual([]);
  });
});
