import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const ORG = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({ emDivida: true, clientes: 0 }));


const PASSOU = "passou-do-portao";
function customerThatAcusa(): never {
  h.clientes += 1;
  throw new Error(PASSOU);
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error(PASSOU);
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({
  supportWriteError: () => null,
  authenticatedSessionId: async () => "sessao",
}));
vi.mock("@/lib/auth/server", () => ({


  loadAuthUser: async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    is_platform_admin: true,
    platform_admin_scope: "full",
    support: null,
    idioma: "pt-BR",
  }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: "agent" }),
  isMfaOutstanding: async () => h.emDivida,
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: customerThatAcusa }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerThatAcusa() }));

vi.mock("@/lib/nuvemshop/config", () => ({ getConfig: () => ({ appId: "1" }) }));
vi.mock("@/lib/nuvemshop/state", () => ({ issueState: () => "estado" }));
vi.mock("@/lib/nuvemshop/oauth", () => ({ buildAuthorizeUrl: () => "https://exemplo.test" }));

import { connectNuvemshop } from "@/app/actions/integrations/connectNuvemshop";
import { disconnectNuvemshop } from "@/app/actions/integrations/disconnectNuvemshop";
import {
  atualizarBloqueioAteAssumir,
  atualizarInterfaceDaEmpresa,
} from "@/app/actions/settings/atualizarInterfaceDaEmpresa";
import { atualizarLembreteDeCasoParado } from "@/app/actions/settings/atualizarLembreteDeCasoParado";
import { conectarLoginCodex, desconectarLoginCodexAgora } from "@/app/actions/settings/conectarLoginCodex";
import { updatePipelineConfig } from "@/app/actions/settings/updatePipelineConfig";
import { updateTenant } from "@/app/actions/settings/updateTenant";

const ACTIONS: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
  ["connectNuvemshop", () => connectNuvemshop()],
  ["disconnectNuvemshop", () => disconnectNuvemshop()],
  ["atualizarInterfaceDaEmpresa", () => atualizarInterfaceDaEmpresa({ preset: "completa" })],
  ["atualizarBloqueioAteAssumir", () => atualizarBloqueioAteAssumir(true)],
  ["atualizarLembreteDeCasoParado", () => atualizarLembreteDeCasoParado({ ligado: true, intervaloHoras: 24, teto: 3 })],
  ["conectarLoginCodex", () => conectarLoginCodex({ codigo: "x", codeVerifier: "v".repeat(43) })],
  ["desconectarLoginCodexAgora", () => desconectarLoginCodexAgora()],
  ["updatePipelineConfig", () => updatePipelineConfig("ffffffff-0000-4000-8000-00000000000f", {})],
  [
    "updateTenant",
    () =>
      updateTenant({
        display_name: "Store",
        legal_name: "Loja SA",
        cnpj: null,
        timezone: "America/Sao_Paulo",
        locale: "en",
        currency: "BRL",
        media_retention_days: 365,
        media_retention_enforced: true,
        dpo_email: null,
        privacy_policy_url: null,
      } as never),
  ],
];


async function outcome(action: () => Promise<{ ok: boolean; error?: string }>): Promise<string> {
  try {
    const r = await action();
    return r.ok ? "ok" : String(r.error);
  } catch (e) {
    return e instanceof Error && e.message === PASSOU ? PASSOU : `lançou: ${String(e)}`;
  }
}

beforeEach(() => {
  h.clientes = 0;
});

describe("platform admin owing the code in this session", () => {
  it.each(ACTIONS)("%s returns mfa_required without opening a bank client", async (name, action) => {
    h.emDivida = true;
    expect(await outcome(action)).toBe("mfa_required");
    expect(h.clientes).toBe(0);
  });



  it.each(ACTIONS)("CONTROL: %s, with the session up to date, passes the gate", async (name, action) => {
    h.emDivida = false;
    const r = await outcome(action);
    expect(r).not.toBe("mfa_required");
    expect(r).not.toMatch(/^lançou|forbidden|unauthenticated|auth_required/);
  });
});

describe("scanning: every action authorized by PodeAdministrarEmpresa charges mfaEmDebt", () => {
  const actions = arquivosDeCodigo(["app/actions"]);

  it("the scan sees the actions (positive control)", () => {
    const withShortcut = actions.filter((f) => readFileSync(f, "utf8").includes("podeAdministrarEmpresa("));
    expect(withShortcut.length).toBeGreaterThanOrEqual(15);
  });

  it("no action calls podeAdministrarEmpresa( without calling isMfaOutstanding(", () => {
    const withoutRule = actions
      .filter((f) => {
        const code = readFileSync(f, "utf8");
        return code.includes("podeAdministrarEmpresa(") && !code.includes("isMfaOutstanding(");
      })
      .map(caminhoRelativo);
    expect(withoutRule).toEqual([]);
  });
});
