import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { applyInvitation } from "@/lib/auth/aplicar-convite";
import { decideSignupInvitation } from "@/lib/auth/convite-no-signup";
import { ensureTenantForUser, activeLink } from "@/lib/auth/provision";
import { signupMode } from "@/lib/auth/politica-de-cadastro";
import { wasAccessRevoked } from "@/lib/auth/vinculo-revogado";
import { recognizeTrustedDevice } from "@/lib/auth/dispositivo-confiavel";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/dispositivo-confiavel", () => ({ recognizeTrustedDevice: vi.fn(async () => false) }));
vi.mock("@/lib/auth/aplicar-convite", () => ({ applyInvitation: vi.fn() }));
vi.mock("@/lib/auth/convite-no-signup", () => ({ decideSignupInvitation: vi.fn() }));
vi.mock("@/lib/auth/provision", () => ({
  ensureTenantForUser: vi.fn(async () => ({ provisioned: true })),
  activeLink: vi.fn(async () => null),
}));
vi.mock("@/lib/auth/politica-de-cadastro", () => ({ signupMode: vi.fn(async () => "aberto") }));
vi.mock("@/lib/auth/vinculo-revogado", () => ({ wasAccessRevoked: vi.fn(async () => false) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
// A marca da ponte vem do banco (instalação → `.env` → padrão). Aqui é fixa:
// o caso é da PONTE, e sem o mock cada teste esperava a leitura que não responde.
vi.mock("@/lib/branding/saida", () => ({
  outputBranding: vi.fn(async () => ({ nome: "Central de Teste" })),
}));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "http://localhost:3000" } }));

const USUARIO = { id: "11111111-1111-4111-8111-111111111111", email: "convidado@example.com" };
const PAYLOAD = {
  invite_id: "22222222-2222-4222-8222-222222222222",
  email: "convidado@example.com",
  organization_id: "33333333-3333-4333-8333-333333333333",
  role: "manager",
  exp: Math.floor(Date.now() / 1000) + 3600,
};

interface Cenario {
  /** o que `exchangeCodeForSession` devolve */
  troca: { data: { user: unknown; session?: { access_token: string } } | null; error: { message: string } | null };
  /** fatores TOTP que a conta já tem verificados */
  fatores?: { id: string; status: string }[];
}

function stubSupabase(c: Cenario) {
  return {
    auth: {
      exchangeCodeForSession: vi.fn(async () => c.troca),
      mfa: {
        listFactors: vi.fn(async () => ({ data: { totp: c.fatores ?? [] } })),
      },
    },
  };
}

function requisicao(qs: string) {
  return new NextRequest(`http://localhost:3000/auth/callback?${qs}`);
}

async function destino(res: Response): Promise<string> {
  const location = res.headers.get("location");
  if (location) {
    const url = new URL(location);
    return url.pathname + url.search;
  }
  const script = (await res.clone().text()).match(/<script>(.*?)<\/script>/)![1]!;
  return JSON.parse(
    script.replace(/^window\.location\.replace\(/, "").replace(/\);$/, ""),
  ) as string;
}

async function comSupabase(c: Cenario) {
  vi.mocked(createClient).mockResolvedValue(
    stubSupabase(c) as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  return await import("./route");
}

describe("GET /auth/callback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(applyInvitation).mockResolvedValue({ ok: true, membershipId: "m1", mudou: true });
    vi.mocked(decideSignupInvitation).mockReturnValue({ tipo: "provisionar" });
    vi.mocked(activeLink).mockResolvedValue(null);
    vi.mocked(signupMode).mockResolvedValue("aberto");
    vi.mocked(wasAccessRevoked).mockResolvedValue(false);
  });

  it("new account with an invitation in the URL: saves membership and enters the app without a new company", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(decideSignupInvitation).mockReturnValue({
      tipo: "convite",
      token: "tok",
      payload: PAYLOAD,
    } as ReturnType<typeof decideSignupInvitation>);

    const res = await GET(requisicao("code=abc&convite=tok"));

    // O convite da URL precisa CHEGAR à decisão: sem isto, quem foi convidado
    // e entrou com Google ganha uma organização própria.
    expect(vi.mocked(decideSignupInvitation)).toHaveBeenCalledWith(USUARIO, "tok");
    expect(vi.mocked(applyInvitation)).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USUARIO.id, payload: PAYLOAD }),
    );
    expect(await destino(res)).toBe("/app");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("an EXISTING member enters: goes to the requested destination, outside signup-policy restrictions", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(activeLink).mockResolvedValue("org-existente");
    // Instalação fechada: quem já é de casa continua entrando.
    vi.mocked(signupMode).mockResolvedValue("so_convite");

    const res = await GET(requisicao("code=abc&next=%2Fapp%2Finbox"));

    expect(await destino(res)).toBe("/app/inbox");
    expect(vi.mocked(decideSignupInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("new account without an invitation on a so_convite installation: policy rejects without provisioning", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(signupMode).mockResolvedValue("so_convite");

    const res = await GET(requisicao("code=abc"));

    expect(await destino(res)).toBe("/login?error=cadastro_por_convite");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("new account without an invitation on a com_aprovacao installation: requests the company without provisioning", async () => {
    // Recorte do PR #714 (migration 0383). A empresa nasce só na aprovação do
    // administrador da instalação; a volta do Google não pode ser o atalho.
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(signupMode).mockResolvedValue("com_aprovacao");

    const res = await GET(requisicao("code=abc"));

    expect(await destino(res)).toBe("/get-started");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("invalid invitation: FAILS CLOSED — does not provision and explains why", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(decideSignupInvitation).mockReturnValue({
      tipo: "recusar",
      motivo: "email_divergente",
    });

    const res = await GET(requisicao("code=abc&convite=de-outra-pessoa"));

    expect(await destino(res)).toBe("/login?error=convite_invalido");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("new account without an invitation on an open installation: provisions and enters onboarding", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });

    const res = await GET(requisicao("code=abc"));

    // As pistas da empresa nova (idioma da tela, fuso) viajam na URL de volta;
    // sem elas na URL, vão nulas — e o `Accept-Language` do pedido junto.
    expect(vi.mocked(ensureTenantForUser)).toHaveBeenCalledWith(USUARIO, {
      source: "signup",
      pistas: { idioma: null, fuso: null, acceptLanguage: null },
    });
    expect(await destino(res)).toBe("/onboarding/welcome");
  });

  it("a user with verified TOTP cannot enter without the second factor", async () => {
    const { GET } = await comSupabase({
      troca: { data: { user: USUARIO }, error: null },
      fatores: [{ id: "factor-1", status: "verified" }],
    });

    const res = await GET(requisicao("code=abc&next=%2Fapp%2Finbox"));

    expect(await destino(res)).toBe("/login/mfa?factor=factor-1&next=%2Fapp%2Finbox");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("verified TOTP on a trusted device: enters without the code", async () => {
    vi.mocked(activeLink).mockResolvedValue("org-1");
    vi.mocked(recognizeTrustedDevice).mockResolvedValueOnce(true);
    const { GET } = await comSupabase({
      troca: { data: { user: USUARIO, session: { access_token: "jwt-da-troca" } }, error: null },
      fatores: [{ id: "factor-1", status: "verified" }],
    });

    const res = await GET(requisicao("code=abc&next=%2Fapp%2Finbox"));

    expect(vi.mocked(recognizeTrustedDevice)).toHaveBeenCalledWith(USUARIO.id, "factor-1", "jwt-da-troca");
    expect(await destino(res)).toBe("/app/inbox");
  });

  it("code that does not become a session: no provisioning, and the login screen explains", async () => {
    const { GET } = await comSupabase({
      troca: { data: null, error: { message: "PKCE code verifier not found in storage" } },
    });

    const res = await GET(requisicao("code=abc"));

    expect(await destino(res)).toBe("/login?error=entrada_com_google");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
    expect(vi.mocked(activeLink)).not.toHaveBeenCalled();
  });

  it("canceling at Google: dedicated message and no code exchange", async () => {
    const { GET } = await comSupabase({ troca: { data: null, error: null } });

    const res = await GET(requisicao("error=access_denied&error_description=denied"));

    expect(await destino(res)).toBe("/login?error=entrada_com_google_cancelada");
    expect(vi.mocked(createClient)).not.toHaveBeenCalled();
  });

  it("without any code: rejects instead of showing a blank screen", async () => {
    const { GET } = await comSupabase({ troca: { data: null, error: null } });

    const res = await GET(requisicao(""));

    expect(await destino(res)).toBe("/login?error=entrada_com_google");
    expect(vi.mocked(createClient)).not.toHaveBeenCalled();
  });

  it("database unavailable during provisioning: the session is ALREADY established, so sends to /get-started", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(ensureTenantForUser).mockRejectedValueOnce(new Error("sem banco"));

    const res = await GET(requisicao("code=abc"));

    expect(await destino(res)).toBe("/get-started");
  });

  it("a revoked member does not become a new tenant admin: stops at the entry and explains why", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(wasAccessRevoked).mockResolvedValue(true);

    const res = await GET(requisicao("code=abc"));

    expect(await destino(res)).toBe("/login?error=acesso_revogado");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
    expect(vi.mocked(applyInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.signup_provision_recusado",
        actorUserId: USUARIO.id,
        metadata: expect.objectContaining({ motivo: "acesso_revogado" }),
      }),
    );
  });

  it("the revoked-member guard comes BEFORE the invitation decision: the audited reason is the actual one", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(wasAccessRevoked).mockResolvedValue(true);

    const res = await GET(requisicao("code=abc&convite=de-outra-pessoa"));

    // Fora desta ordem a rota auditaria `convite_invalido` — motivo que não é a
    // verdade sobre o que aconteceu com quem foi revogado.
    expect(vi.mocked(decideSignupInvitation)).not.toHaveBeenCalled();
    expect(await destino(res)).toBe("/login?error=acesso_revogado");
  });

  it("membership read failed: FAILS CLOSED — no provisioning, and the screen explains why", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(activeLink).mockRejectedValueOnce(new Error("sem banco"));

    const res = await GET(requisicao("code=abc"));

    // "não consegui ler" não é "não há vínculo": a rota não pode seguir para o
    // provisionamento por causa de um tropeço de leitura.
    expect(await destino(res)).toBe("/login?error=entrada_com_google");
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
    expect(vi.mocked(decideSignupInvitation)).not.toHaveBeenCalled();
  });

  it("the anonymous branch writes no trace: without `code`, no audit row", async () => {
    const { GET } = await comSupabase({ troca: { data: null, error: null } });

    const res = await GET(requisicao(""));

    // Rota pública: um GET por requisição de qualquer anônimo não pode virar
    // escrita em `api_audit_log`.
    expect(await destino(res)).toBe("/login?error=entrada_com_google");
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("canceling at Google also writes no trace, even with huge raw URL text", async () => {
    const { GET } = await comSupabase({ troca: { data: null, error: null } });

    const res = await GET(requisicao(`error=access_denied&error_description=${"x".repeat(4000)}`));

    expect(await destino(res)).toBe("/login?error=entrada_com_google_cancelada");
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  const CENARIOS_AUTENTICADOS: Array<[string, () => void, string]> = [
    [
      "entrada de quem já tem vínculo",
      () => vi.mocked(activeLink).mockResolvedValue("org-existente"),
      "/app",
    ],
    [
      "convite aceito na volta",
      () =>
        vi.mocked(decideSignupInvitation).mockReturnValue({
          tipo: "convite",
          token: "tok",
          payload: PAYLOAD,
        } as ReturnType<typeof decideSignupInvitation>),
      "/app",
    ],
    [
      "cadastro com aprovação",
      () => vi.mocked(signupMode).mockResolvedValue("com_aprovacao"),
      "/get-started",
    ],
    ["cadastro provisionado", () => {}, "/onboarding/welcome"],
  ];

  it.each(CENARIOS_AUTENTICADOS)(
    "every destination REQUIRING a session returns through the same-origin bridge: %s",
    async (_nome, montar, esperado) => {
      montar();
      const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });

      const res = await GET(requisicao("code=abc"));

      expect(
        res.headers.get("location"),
        "302 para tela autenticada continua a cadeia cross-site do Google: o cookie Strict não viaja nela",
      ).toBeNull();
      expect(res.status).toBe(200);
      expect(await destino(res)).toBe(esperado);
    },
  );

  it("the bridge returns 200 with a matching CSP hash and no `Location`", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(activeLink).mockResolvedValue("org-existente");

    const res = await GET(requisicao("code=abc&next=%2Fapp%2Finbox"));
    const html = await res.clone().text();
    const script = html.match(/<script>(.*?)<\/script>/)![1]!;

    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(script).toBe('window.location.replace("/app/inbox");');
    // Hash que não bate = script bloqueado pelo CSP = pessoa presa no documento
    // em branco, que é pior do que o defeito original.
    expect(res.headers.get("content-security-policy")).toContain(
      createHash("sha256").update(script).digest("base64"),
    );
    expect(html).toContain('href="/app/inbox"');
  });

  it("the bridge does not reflect raw `next`: an external destination becomes /app and none of it enters the document", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(activeLink).mockResolvedValue("org-existente");

    const res = await GET(
      requisicao(`code=abc&next=${encodeURIComponent("https://evil.example/app")}`),
    );
    const html = await res.clone().text();

    expect(await destino(res)).toBe("/app");
    expect(html).not.toContain("evil.example");
    expect(res.headers.get("location")).toBeNull();
  });

  it("`next` containing `</script>` does not break the bridge: one script, with the value escaped", async () => {
    const { GET } = await comSupabase({ troca: { data: { user: USUARIO }, error: null } });
    vi.mocked(activeLink).mockResolvedValue("org-existente");
    const sujo = "/app/</script><script>alert(1)</script>";

    const res = await GET(requisicao(`code=abc&next=${encodeURIComponent(sujo)}`));
    const html = await res.clone().text();

    expect(await destino(res)).toBe(sujo);
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).not.toContain("</script><script>");
  });

  it("verified TOTP without a trusted device: the bridge leads to the code challenge with factor and next preserved", async () => {
    const { GET } = await comSupabase({
      troca: { data: { user: USUARIO }, error: null },
      fatores: [{ id: "factor-1", status: "verified" }],
    });

    const res = await GET(requisicao("code=abc&next=%2Fapp%2Finbox"));

    expect(
      res.headers.get("location"),
      "302 para /login/mfa continua a cadeia cross-site do Google: o cookie Strict não viaja e a tela manda de volta para /login",
    ).toBeNull();
    expect(res.status).toBe(200);
    expect(await destino(res)).toBe("/login/mfa?factor=factor-1&next=%2Fapp%2Finbox");
    // O fator é pedido ANTES de qualquer provisionamento: quem não passou pelo
    // segundo fator não é dono da conta ainda.
    expect(vi.mocked(ensureTenantForUser)).not.toHaveBeenCalled();
  });

  it("verified TOTP on a trusted device: follows the success destination, also through the bridge", async () => {
    vi.mocked(activeLink).mockResolvedValue("org-1");
    vi.mocked(recognizeTrustedDevice).mockResolvedValueOnce(true);
    const { GET } = await comSupabase({
      troca: { data: { user: USUARIO, session: { access_token: "jwt-da-troca" } }, error: null },
      fatores: [{ id: "factor-1", status: "verified" }],
    });

    const res = await GET(requisicao("code=abc&next=%2Fapp%2Finbox"));

    // A confiança do dispositivo pula o pedido do código — e o destino continua
    // sendo tela autenticada, logo ponte e não 302.
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).toBe(200);
    expect(await destino(res)).toBe("/app/inbox");
  });

  it.each([["//evil.com"], ["https://evil.com"]])(
    "hostile `next` (%s) cannot bypass the MFA bridge: the delivered parameter is /app",
    async (hostil) => {
      const { GET } = await comSupabase({
        troca: { data: { user: USUARIO }, error: null },
        fatores: [{ id: "factor-1", status: "verified" }],
      });

      const res = await GET(requisicao(`code=abc&next=${encodeURIComponent(hostil)}`));
      const html = await res.clone().text();

      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
      expect(await destino(res)).toBe("/login/mfa?factor=factor-1&next=%2Fapp");
      // Nem o valor cru nem o host do atacante entram no documento da ponte.
      expect(html).not.toContain("evil.com");
    },
  );

  it("rejections still return 302 to the login screen with the existing Strict-cookie-jar client", async () => {
    const { GET } = await comSupabase({
      troca: { data: null, error: { message: "PKCE code verifier not found in storage" } },
    });

    const res = await GET(requisicao("code=abc"));

    expect(res.headers.get("location")).toContain("/login?error=entrada_com_google");
    expect([301, 302, 303, 307, 308]).toContain(res.status);
    expect(vi.mocked(createClient)).toHaveBeenCalledTimes(1);
  });
});
