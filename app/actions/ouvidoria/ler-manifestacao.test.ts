import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), resolveActiveOrg: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
const { moduloLigado: isModuleEnabled } = vi.hoisted(() => ({ moduloLigado: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: isModuleEnabled }));

import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { OUTRA_ORG, ORG_ID, USER_ID, makeDb } from "@/tests/helpers/stages-db-double";

const REPORT = {
  id: "66666666-6666-4666-8666-666666666666",
  organization_id: ORG_ID,
  protocolo: "OUV-20261028-ABCD1234",
  canal: "whatsapp",
  texto: "Relato sigiloso.",
  contact_id: null,
  status: "recebida",
  created_at: "2026-10-28T12:00:00.000Z",
  updated_at: "2026-10-28T12:00:00.000Z",
};

function session(role: "admin" | "manager" | "agent" | "viewer") {
  vi.mocked(loadAuthUser).mockResolvedValue({ id: USER_ID } as never);
  vi.mocked(resolveActiveOrg).mockResolvedValue({
    orgId: ORG_ID,
    name: "Org",
    role,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  isModuleEnabled.mockResolvedValue(true);
});

describe("lerManifestacaoDaOuvidoria", () => {
  it("without a session: returns unauthenticated without touching the database", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(null);
    const db = makeDb({ manifestacoes: [REPORT] });
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    await expect(readOmbudsmanReport(REPORT.id)).resolves.toEqual({
      ok: false,
      error: "unauthenticated",
    });
    expect(db.escritas).toHaveLength(0);
    expect(resolveActiveOrg).not.toHaveBeenCalled();
  });

  it("⭐ a read-only support session cannot read the confidential report", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({
      id: USER_ID,
      support: {
        id: "77777777-7777-4777-8777-777777777777",
        organization_id: ORG_ID,
        actor_user_id: USER_ID,
        auth_session_id: "88888888-8888-4888-8888-888888888888",
        previous_organization_id: null,
        expires_at: "2030-01-01T00:00:00.000Z",
        name: "Suporte",
        locale: null,
        access_mode: "support_readonly",
        status: "active",
      },
    } as never);
    makeDb({ manifestacoes: [REPORT] });
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    await expect(readOmbudsmanReport(REPORT.id)).resolves.toEqual({
      ok: false,
      error: "forbidden_role",
    });
    // The guard runs before any tenant resolution.
    expect(resolveActiveOrg).not.toHaveBeenCalled();
  });

  it("returns forbidden_tenant for a user without an active organization", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue({ id: USER_ID } as never);
    vi.mocked(resolveActiveOrg).mockResolvedValue(null);
    makeDb({ manifestacoes: [REPORT] });
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    await expect(readOmbudsmanReport(REPORT.id)).resolves.toEqual({
      ok: false,
      error: "forbidden_tenant",
    });
  });

  it("⭐ roles below admin (agent, manager, viewer) cannot read the report", async () => {
    makeDb({ manifestacoes: [REPORT] });
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    for (const role of ["agent", "manager", "viewer"] as const) {
      session(role);
      await expect(readOmbudsmanReport(REPORT.id)).resolves.toEqual({
        ok: false,
        error: "forbidden_role",
      });
    }
  });

  it("⭐ an organization admin can read their own company's report", async () => {
    session("admin");
    makeDb({ manifestacoes: [REPORT] });
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    const result = await readOmbudsmanReport(REPORT.id);

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.manifestacao.protocolo).toBe("OUV-20261028-ABCD1234");
  });

  it("⭐ an admin from ANOTHER company gets not_found, not the other tenant's row", async () => {
    session("admin");
    makeDb({ manifestacoes: [{ ...REPORT, organization_id: OUTRA_ORG }] });
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    await expect(readOmbudsmanReport(REPORT.id)).resolves.toEqual({
      ok: false,
      error: "not_found",
    });
  });

  it("⭐ returns not_found without reading the table when the module is NOT installed", async () => {
    session("admin");
    isModuleEnabled.mockResolvedValue(false);
    makeDb({ manifestacoes: [REPORT] });
    vi.mocked(createClient).mockClear();
    const { lerManifestacaoDaOuvidoria: readOmbudsmanReport } = await import("./ler-manifestacao");

    await expect(readOmbudsmanReport(REPORT.id)).resolves.toEqual({
      ok: false,
      error: "not_found",
    });
    expect(isModuleEnabled).toHaveBeenCalledWith(expect.anything(), "ouvidoria");
    expect(createClient).not.toHaveBeenCalled();
  });
});
