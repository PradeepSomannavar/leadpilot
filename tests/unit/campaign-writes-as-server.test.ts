import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "app", "api", "v1", "campaigns");
const MUTANTES = ["POST", "PUT", "PATCH", "DELETE"];

function routes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory()
      ? routes(join(dir, item.name))
      : item.name === "route.ts"
        ? [join(dir, item.name)]
        : [],
  );
}


function handlersMutantes(source: string): Array<[string, string]> {
  const achados: Array<[string, string]> = [];
  for (const metodo of MUTANTES) {
    const brand = `export async function ${metodo}(`;
    const i = source.indexOf(brand);
    if (i === -1) continue;


    const rest = source.slice(i + brand.length);
    const end = rest.indexOf("\nexport async function ");
    achados.push([metodo, end === -1 ? rest : rest.slice(0, end)]);
  }
  return achados;
}

describe("campaign: the server writes", () => {
  it("CONTROL: scan finds routes — zero files would be green due to dead instrument", () => {
    const found = routes(ROOT);
    expect(found.length).toBeGreaterThanOrEqual(4);
    expect(found.some((p) => p.endsWith(join("campaigns", "route.ts")))).toBe(true);
  });

  it("every handler that MUTA uses the admin client, never the user session", () => {
    const infratores: string[] = [];
    for (const path of routes(ROOT)) {
      const source = readFileSync(path, "utf8");
      for (const [metodo, body] of handlersMutantes(source)) {
        if (!body.includes("createAdminClient(")) {
          infratores.push(`${path.replace(process.cwd() + "/", "")}:${metodo}`);
        }
      }
    }
    expect(
      infratores,
      "Handler de campanha que escreve com a sessão do usuário. O papel " +
        "`authenticated` só tem SELECT (migration 0375), então o banco recusa com " +
        '"permission denied for table campaigns" e o operador vê "Erro interno". ' +
        "Use `createAdminClient()` e filtre `organization_id` à mão, resolvido do " +
        "`requireRole()` — nunca do corpo da requisição.",
    ).toEqual([]);
  });

  it("every handler that MUTA continues filtering the organization by hand", () => {


    const withoutFilter: string[] = [];
    for (const path of routes(ROOT)) {
      const source = readFileSync(path, "utf8");
      for (const [metodo, body] of handlersMutantes(source)) {
        if (!body.includes("createAdminClient(")) continue;
        const filters =
          body.includes("organization_id") || body.includes("authz.org.orgId") || body.includes("org.orgId");
        if (!filters) withoutFilter.push(`${path.replace(process.cwd() + "/", "")}:${metodo}`);
      }
    }
    expect(withoutFilter).toEqual([]);
  });
});
