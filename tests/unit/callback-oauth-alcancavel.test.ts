import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { isPublicPath } from "@/lib/auth/public-paths";

const NAO_E_RETORNO_DE_NAVEGADOR: Record<string, string> = {};

function rotasDeCallback(): string[] {
  const saida = execFileSync("git", ["ls-files", "app/**/callback/route.ts"], {
    encoding: "utf8",
  });
  return saida.split("\n").filter(Boolean);
}

/** `app/api/v1/x/callback/route.ts` → `/api/v1/x/callback` */
function caminhoDaRota(arquivo: string): string {
  return "/" + arquivo.replace(/^app\//, "").replace(/\/route\.ts$/, "");
}

describe("todo callback de OAuth é alcançável sem cookie de sessão", () => {
  const arquivos = rotasDeCallback();

  it("a varredura enxerga alguma coisa (senão ela mede o vazio e passa)", () => {
    expect(
      arquivos.length,
      "nenhum `app/api/**/callback/route.ts` encontrado — o glob quebrou, não o repositório ficou limpo",
    ).toBeGreaterThan(0);
  });

  it.each(arquivos)("%s está em PUBLIC_PATHS (ou tem motivo escrito)", (arquivo) => {
    const rota = caminhoDaRota(arquivo);
    const dispensado = NAO_E_RETORNO_DE_NAVEGADOR[rota];
    if (dispensado) {
      expect(dispensado.length, `a dispensa de ${rota} está sem motivo escrito`).toBeGreaterThan(20);
      return;
    }
    expect(
      isPublicPath(rota),
      `${rota} recebe o NAVEGADOR de volta de um provedor externo, e o cookie de sessão é ` +
        `sameSite=strict — ele não viaja nessa navegação. Sem entrada em ` +
        `lib/auth/public-paths.ts o proxy responde 401 e o fluxo nunca completa. ` +
        `Acrescente a rota lá (ancorada com $) ou declare aqui, com o motivo, por que ela ` +
        `não é retorno de navegador.`,
    ).toBe(true);
  });

  it("o vínculo do Google não usa sameSite strict — seria o mesmo defeito de novo", () => {
    const fonte = readFileSync("app/api/v1/agenda/google/connect/route.ts", "utf8");
    expect(fonte).toMatch(/sameSite:\s*"lax"/);
    expect(fonte, "o cookie de vínculo não pode ser strict").not.toMatch(
      /NOME_DO_VINCULO[\s\S]{0,400}?sameSite:\s*"strict"/,
    );
  });

  it("o `secure` do vínculo é derivado, nunca `true` literal", () => {
    const fonte = readFileSync("app/api/v1/agenda/google/connect/route.ts", "utf8");
    expect(fonte).toMatch(/secure:\s*cookieSecure\(\)/);
  });

  it("o vínculo é conferido ANTES de o nonce ser queimado", () => {
    const fonte = readFileSync("app/api/v1/agenda/google/callback/route.ts", "utf8");
    const confere = fonte.indexOf("if (!vinculoConfere(");
    const queima = fonte.indexOf("calendar_oauth_nonces");
    expect(confere, "a CHAMADA `if (!vinculoConfere(` sumiu do callback").toBeGreaterThan(-1);
    expect(queima, "a queima do nonce sumiu do callback").toBeGreaterThan(-1);
    expect(
      confere,
      "o vínculo passou a ser conferido DEPOIS da queima do nonce — um `state` vazado " +
        "vira negação de serviço contra o dono legítimo",
    ).toBeLessThan(queima);
  });
});
