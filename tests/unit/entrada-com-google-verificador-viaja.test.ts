import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";
import { CAMINHO_DO_RETORNO_DO_GOOGLE, urlDeRetornoDoGoogle } from "@/lib/auth/entrada-com-google";

const FONTE_DO_CLIENTE = readFileSync("lib/supabase/server.ts", "utf8");
const FONTE_DA_ACTION = readFileSync("app/actions/auth/signInWithGoogle.ts", "utf8");
const FONTE_DO_CALLBACK = readFileSync("app/auth/callback/route.ts", "utf8");

describe("o verificador de PKCE da entrada com Google viaja de volta", () => {
  it("o cliente da ida grava com sameSite Lax — Strict não viaja na volta do Google", () => {
    // A função existe e é ela que usa lax.
    expect(FONTE_DO_CLIENTE).toMatch(/export async function createClientDeEntradaComGoogle/);
    const corpo = FONTE_DO_CLIENTE.slice(
      FONTE_DO_CLIENTE.indexOf("export async function createClientDeEntradaComGoogle"),
    );
    expect(corpo, "o cliente da entrada com Google precisa gravar com `lax`").toMatch(
      /clienteDeServidor\(\s*"lax"\s*\)/,
    );
    // E o cliente de sempre continua Strict: o que fica frouxo é o verificador
    // de uso único, nunca o cookie de sessão.
    expect(FONTE_DO_CLIENTE).toMatch(
      /export async function createClient\(\)[\s\S]{0,120}?"strict"/,
    );
  });

  it("a action de ida usa esse cliente — e não o de sessão", () => {
    expect(FONTE_DA_ACTION).toMatch(/await createClientDeEntradaComGoogle\(\)/);
    expect(
      FONTE_DA_ACTION,
      "a ida com o `createClient` de sempre grava o verificador em cookie Strict e a volta falha sempre",
    ).not.toMatch(/await createClient\(\)/);
  });

  it("a volta troca o code por sessão NO SERVIDOR, com o cliente de sessão", () => {
    expect(FONTE_DO_CALLBACK).toMatch(/auth\.exchangeCodeForSession\(/);
    expect(FONTE_DO_CALLBACK).toMatch(/await createClient\(\)/);
  });

  it("`/auth/callback` é alcançável sem cookie de sessão", () => {
    // Sem isto o `proxy` responde 307 para `/login` antes de a rota existir, e
    // o fluxo nunca completa — medido em produção com o callback da agenda.
    expect(isPublicPath(CAMINHO_DO_RETORNO_DO_GOOGLE)).toBe(true);
  });

  it("os destinos que EXIGEM sessão saem pela ponte, nunca por 302 — e o cookie segue Strict", () => {
    const saidasPorRedirect = [
      ...FONTE_DO_CALLBACK.matchAll(/return\s+redirectTo\(([^;]*?)\);/gs),
    ].map((m) => m[1]!);
    expect(
      saidasPorRedirect.length,
      "nenhum `return redirectTo(...)` encontrado — o regex quebrou, e um caso que mede o vazio passa",
    ).toBeGreaterThan(0);
    for (const argumento of saidasPorRedirect) {
      expect(
        argumento,
        `\`redirectTo(${argumento})\` sai da volta do Google por 302. Se o destino EXIGE ` +
          "sessão, o salto continua na cadeia cross-site do provedor e o cookie Strict " +
          "não viaja: use `paraTelaAutenticada(...)`, que entrega a ponte same-origin " +
          "(issue #1646).",
      ).toMatch(/\/(login|team\/accept-invite)/);
    }

    expect(FONTE_DO_CALLBACK).toMatch(/paraTelaAutenticada\(safeNext\(next, "\/app"\)\)/);
    expect(FONTE_DO_CALLBACK).toMatch(/respostaDePonte\(/);
    expect(
      FONTE_DO_CALLBACK,
      "a volta autenticada não afrouxa cookie nenhum: quem precisa viajar é o initiator, não o cookie",
    ).not.toMatch(/sameSite:\s*"lax"/);
  });
});

describe("o redirectTo da ida", () => {
  const APP = "https://crm.exemplo.com.br";

  it("é absoluto, no domínio da instalação, e aponta para o callback", () => {
    expect(urlDeRetornoDoGoogle(APP)).toBe(`${APP}/auth/callback`);
  });

  it("leva o `next` pedido — é o único canal que sobrevive ao pulo pelo Google", () => {
    const url = new URL(urlDeRetornoDoGoogle(APP, { next: "/app/inbox" }));
    expect(url.searchParams.get("next")).toBe("/app/inbox");
  });

  it("descarta `next` externo — quem o aplica é `safeNext`, e a URL é nossa", () => {
    const url = new URL(urlDeRetornoDoGoogle(APP, { next: "https://evil.exemplo.com" }));
    expect(url.searchParams.get("next")).toBeNull();
    expect(url.host).toBe("crm.exemplo.com.br");
  });

  it("leva o convite quando há, e nada quando não há", () => {
    expect(
      new URL(urlDeRetornoDoGoogle(APP, { convite: " tok " })).searchParams.get("convite"),
    ).toBe("tok");
    expect(
      new URL(urlDeRetornoDoGoogle(APP, { convite: "   " })).searchParams.get("convite"),
    ).toBeNull();
  });
});
