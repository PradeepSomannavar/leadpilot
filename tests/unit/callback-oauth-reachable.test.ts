import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

const NOT_E_RETURN_OF_BROWSER: Record<string, string> = {};

function routesOfCallback(): string[] {
  const output = execFileSync("git", ["ls-files", "app/**/callback/route.ts"], {
    encoding: "utf8",
  });
  return output.split("\n").filter(Boolean);
}


function pathOfRoute(file: string): string {
  return "/" + file.replace(/^app\//, "").replace(/\/route\.ts$/, "");
}

describe("every OAuth callback is reachable without session cookie", () => {
  const files = routesOfCallback();

  it("the scan sees something (otherwise it measures the void and passes)", () => {
    expect(
      files.length,
      "nenhum `app/api/**/callback/route.ts` encontrado — o glob quebrou, não o repositório ficou limpo",
    ).toBeGreaterThan(0);
  });

  it.each(files)("%s is in PUBLIC_PATHS (or has a written reason)", (file) => {
    const route = pathOfRoute(file);
    const dispensado = NOT_E_RETURN_OF_BROWSER[route];
    if (dispensado) {
      expect(dispensado.length, `a dispensa de ${route} está sem motivo escrito`).toBeGreaterThan(20);
      return;
    }
    expect(
      isPublicPath(route),
      `${route} recebe o NAVEGADOR de volta de um provedor externo, e o cookie de sessão é ` +
        `sameSite=strict — ele não viaja nessa navegação. Sem entrada em ` +
        `lib/auth/public-paths.ts o proxy responde 401 e o fluxo nunca completa. ` +
        `Acrescente a rota lá (ancorada com $) ou declare aqui, com o motivo, por que ela ` +
        `não é retorno de navegador.`,
    ).toBe(true);
  });

  it("Google link doesn't use sameSite strict — it would be the same defect again", () => {
    const source = readFileSync("app/api/v1/agenda/google/connect/route.ts", "utf8");
    expect(source).toMatch(/sameSite:\s*"lax"/);
    expect(source, "o cookie de vínculo não pode ser strict").not.toMatch(
      /NOME_DO_VINCULO[\s\S]{0,400}?sameSite:\s*"strict"/,
    );
  });

  it("the `secure` of the link is derived, never literal `true`", () => {
    const source = readFileSync("app/api/v1/agenda/google/connect/route.ts", "utf8");
    expect(source).toMatch(/secure:\s*cookieSecure\(\)/);
  });

  it("the link is checked BEFORE the nonce is burned", () => {
    const source = readFileSync("app/api/v1/agenda/google/callback/route.ts", "utf8");
    const checks = source.indexOf("if (!isBindingValid(");
    const burns = source.indexOf("calendar_oauth_nonces");
    expect(checks, "a CHAMADA `if (!vinculoConfere(` sumiu do callback").toBeGreaterThan(-1);
    expect(burns, "a queima do nonce sumiu do callback").toBeGreaterThan(-1);
    expect(
      checks,
      "o vínculo passou a ser conferido DEPOIS da queima do nonce — um `state` vazado " +
        "vira negação de serviço contra o dono legítimo",
    ).toBeLessThan(burns);
  });
});
