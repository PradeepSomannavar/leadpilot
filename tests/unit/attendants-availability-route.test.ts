import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  isServiceRoleConfigured: vi.fn(() => true),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "99999999-9999-4999-8999-999999999999";
const VIEWER = "77777777-7777-4777-8777-777777777777";
const CARLA = "33333333-3333-4333-8333-333333333333";

function sessao(papel: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: papel }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[papel] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: papel } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

/** Dublê do admin client: responde por tabela e serve o auth.admin do nome. */
function fazerAdmin(porTabela: Record<string, unknown[]>) {
  const from = (tabela: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      in: () => chain,
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve({ data: porTabela[tabela] ?? [], error: null }).then(res),
    };
    return chain;
  };
  return {
    from,
    auth: {
      admin: {
        getUserById: (id: string) =>
          Promise.resolve({
            data: {
              user: {
                id,
                email: `${id.slice(0, 4)}@example.com`,
                user_metadata: { full_name: `Nome ${id.slice(0, 4)}` },
              },
            },
          }),
      },
    },
  };
}

const EQUIPE = {
  user_organizations: [
    { user_id: ANA, role: "agent" },
    { user_id: BRUNO, role: "manager" },
    { user_id: CARLA, role: "agent" },
    { user_id: VIEWER, role: "viewer" },
  ],
  attendant_availability: [
    {
      user_id: ANA,
      is_available: true,
      capacity: 5,
      schedule: { timezone: "America/Sao_Paulo", windows: [] },
      updated_at: "2026-08-04T12:00:00Z",
      // Sinal de presença FRESCO: a Ana tem a tela aberta agora.
      last_heartbeat_at: new Date().toISOString(),
    },
    {
      user_id: BRUNO,
      is_available: true,
      capacity: 5,
      schedule: { timezone: "America/Sao_Paulo", windows: [] },
      updated_at: "2026-08-04T12:00:00Z",
      last_heartbeat_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    },
  ],
  conversations: [{ assigned_to_user_id: ANA }, { assigned_to_user_id: ANA }],
};

async function chamar() {
  const { GET } = await import("@/app/api/v1/attendants/availability/route");
  return GET(new NextRequest("http://localhost/api/v1/attendants/availability"));
}

describe("GET /api/v1/attendants/availability", () => {
  it("devolve exatamente os campos que o painel de atendimento consome", async () => {
    sessao("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      fazerAdmin(EQUIPE) as unknown as ReturnType<typeof createAdminClient>,
    );

    const res = await chamar();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<Record<string, unknown>> };

    expect(Object.keys(body.data[0] ?? {}).sort()).toEqual(
      [
        "capacity",
        "current_load",
        "email",
        "is_available",
        "last_heartbeat_at",
        "name",
        "present",
        "role",
        "schedule",
        "sector_id",
        "sector_ids",
        "updated_at",
        "user_id",
      ].sort(),
    );
  });

  it("presença é derivada na leitura, e NÃO mexe na decisão de plantão", async () => {
    sessao("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      fazerAdmin(EQUIPE) as unknown as ReturnType<typeof createAdminClient>,
    );

    const body = (await (await chamar()).json()) as {
      data: Array<{
        user_id: string;
        present: boolean;
        is_available: boolean;
        last_heartbeat_at: string | null;
      }>;
    };

    const ana = body.data.find((r) => r.user_id === ANA);
    const bruno = body.data.find((r) => r.user_id === BRUNO);
    const carla = body.data.find((r) => r.user_id === CARLA);

    expect(ana?.present).toBe(true);
    expect(bruno?.present).toBe(false);

    expect(bruno?.is_available).toBe(true);
    expect(ana?.is_available).toBe(true);

    // Quem nunca abriu a tela logado não tem carimbo nenhum: `null`, e não uma
    // data inventada. A tela mostra isso como "sem sinal de tela".
    expect(carla?.last_heartbeat_at).toBeNull();
    expect(carla?.present).toBe(false);
  });

  it("viewer não é atendente e some do roster; a carga é contada por dono", async () => {
    sessao("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      fazerAdmin(EQUIPE) as unknown as ReturnType<typeof createAdminClient>,
    );

    const body = (await (await chamar()).json()) as {
      data: Array<{ user_id: string; current_load: number; capacity: number | null }>;
    };
    expect(body.data.map((r) => r.user_id).sort()).toEqual([ANA, BRUNO, CARLA].sort());

    const ana = body.data.find((r) => r.user_id === ANA);
    expect(ana?.current_load).toBe(2);
    // Quem nunca configurou disponibilidade vem com capacidade null — é "não
    // configurado", não "capacidade zero", e a tela mostra os dois diferente.
    expect(body.data.find((r) => r.user_id === CARLA)?.capacity).toBeNull();
  });

  it("viewer é barrado antes de qualquer consulta", async () => {
    sessao("viewer");
    const admin = fazerAdmin(EQUIPE);
    vi.mocked(createAdminClient).mockReturnValue(
      admin as unknown as ReturnType<typeof createAdminClient>,
    );
    const res = await chamar();
    expect(res.status).toBe(403);
  });

  it("sem service role em dev, degrada em vez de estourar", async () => {
    sessao("agent");
    vi.mocked(isServiceRoleConfigured).mockReturnValueOnce(false);
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValue(
      fazerAdmin({
        attendant_availability: EQUIPE.attendant_availability,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
    );

    const res = await chamar();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ name: string | null }> };
    // Degrada com nome nulo — o painel mostra a linha sem nome em vez de sumir.
    expect(body.data[0]?.name).toBeNull();
  });
});
