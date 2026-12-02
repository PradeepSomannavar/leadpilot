import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";
import { CAMINHO_DO_RETORNO_DO_GOOGLE, urlDeRetornoDoGoogle } from "@/lib/auth/entrada-com-google";

const SOURCE_CUSTOMER = readFileSync("lib/supabase/server.ts", "utf8");
const SOURCE_OF_ACTION = readFileSync("app/actions/auth/signInWithGoogle.ts", "utf8");
const SOURCE_CALLBACK = readFileSync("app/auth/callback/route.ts", "utf8");

describe("input PKCE checker with Google travel back", () => {
  it("the outbound client writes with sameSite Lax — Strict does not travel on the way back from Google", () => {

    expect(SOURCE_CUSTOMER).toMatch(/export async function createClientDeEntradaComGoogle/);
    const body = SOURCE_CUSTOMER.slice(
      SOURCE_CUSTOMER.indexOf("export async function createClientDeEntradaComGoogle"),
    );
    expect(body, "o cliente da entrada com Google precisa gravar com `lax`").toMatch(
      /clienteDeServidor\(\s*"lax"\s*\)/,
    );


    expect(SOURCE_CUSTOMER).toMatch(
      /export async function createClient\(\)[\s\S]{0,120}?"strict"/,
    );
  });

  it("the ida action uses this client — not the session one", () => {
    expect(SOURCE_OF_ACTION).toMatch(/await createClientDeEntradaComGoogle\(\)/);
    expect(
      SOURCE_OF_ACTION,
      "a ida com o `createClient` de sempre grava o verificador em cookie Strict e a volta falha sempre",
    ).not.toMatch(/await createClient\(\)/);
  });

  it("the return changes the code per session ON THE SERVER, with the session client", () => {
    expect(SOURCE_CALLBACK).toMatch(/auth\.exchangeCodeForSession\(/);
    expect(SOURCE_CALLBACK).toMatch(/await createClient\(\)/);
  });

  it("`/auth/callback` is reachable without session cookie", () => {


    expect(isPublicPath(CAMINHO_DO_RETORNO_DO_GOOGLE)).toBe(true);
  });

  it("destinations that REQUIRE a session leave via the bridge, never via 302 — and the cookie follows Strict", () => {
    const exitsByRedirect = [
      ...SOURCE_CALLBACK.matchAll(/return\s+redirectTo\(([^;]*?)\);/gs),
    ].map((m) => m[1]!);
    expect(
      exitsByRedirect.length,
      "nenhum `return redirectTo(...)` encontrado — o regex quebrou, e um caso que mede o vazio passa",
    ).toBeGreaterThan(0);
    for (const argument of exitsByRedirect) {
      expect(
        argument,
        `\`redirectTo(${argument})\` sai da volta do Google por 302. Se o destino EXIGE ` +
          "sessão, o salto continua na cadeia cross-site do provedor e o cookie Strict " +
          "não viaja: use `paraTelaAutenticada(...)`, que entrega a ponte same-origin " +
          "(issue #1646).",
      ).toMatch(/\/(login|team\/accept-invite)/);
    }

    expect(SOURCE_CALLBACK).toMatch(/paraTelaAutenticada\(safeNext\(next, "\/app"\)\)/);
    expect(SOURCE_CALLBACK).toMatch(/respostaDePonte\(/);
    expect(
      SOURCE_CALLBACK,
      "a volta autenticada não afrouxa cookie nenhum: quem precisa viajar é o initiator, não o cookie",
    ).not.toMatch(/sameSite:\s*"lax"/);
  });
});

describe("o redirectTo da ida", () => {
  const APP = "https://crm.exemplo.com.br";

  it("is absolute, in the installation domain, and points to the callback", () => {
    expect(urlDeRetornoDoGoogle(APP)).toBe(`${APP}/auth/callback`);
  });

  it("takes the `next` request — it's the only channel that survives the jump by Google", () => {
    const url = new URL(urlDeRetornoDoGoogle(APP, { next: "/app/inbox" }));
    expect(url.searchParams.get("next")).toBe("/app/inbox");
  });

  it("discards external `next` — `safeNext` applies it, and the URL is ours", () => {
    const url = new URL(urlDeRetornoDoGoogle(APP, { next: "https://evil.exemplo.com" }));
    expect(url.searchParams.get("next")).toBeNull();
    expect(url.host).toBe("crm.exemplo.com.br");
  });

  it("takes the invitation when there is, and nothing when there is not", () => {
    expect(
      new URL(urlDeRetornoDoGoogle(APP, { convite: " tok " })).searchParams.get("convite"),
    ).toBe("tok");
    expect(
      new URL(urlDeRetornoDoGoogle(APP, { convite: "   " })).searchParams.get("convite"),
    ).toBeNull();
  });
});
