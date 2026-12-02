import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MODELOS_DE_PORTA, caminhoDoModelo, type ModeloDePorta } from "@/lib/auth/portas-de-token";
import { isPublicPath } from "@/lib/auth/public-paths";

const ROOT = process.cwd();
const BASE = path.join(ROOT, "app/api/v1");

export const SO_SESSAO_POR_DESENHO: Record<string, string> = {
  "app/api/v1/prospecting/importar/route.ts":
    "recusa token de propósito (403), como reanalisar_site; ver o comentário da rota",
  "app/api/v1/tabelas-de-valores/route.ts":
    "fatia 1 só de tela: a escrita recusa token com 403 no handler e a leitura fica atrás do proxy; a do agente vem por ferramenta própria",
  "app/api/v1/tabelas-de-valores/[id]/importar/route.ts":
    "importar planilha exige a tela (403 para token), como a importação de prospecção",
};

const UUID_OF_SAMPLE = "00000000-0000-4000-8000-000000000000";

function templateOfFolder(folder: string): ModeloDePorta | undefined {
  return MODELOS_DE_PORTA.find((m) => caminhoDoModelo(m) === folder);
}

export function caminhoDaRota(rel: string): string {
  const folder = "/" + rel.replace(/\\/g, "/").replace(/^app\//, "").replace(/\/route\.ts$/, "");
  const template = templateOfFolder(folder);
  const amostras = template && typeof template !== "string" ? template.amostras : {};
  return folder
    .split("/")
    .map((part) => {
      const dynamic = /^\[(?:\.\.\.)?(.+)\]$/.exec(part);
      if (!dynamic) return part;
      const name = dynamic[1] ?? "";
      return amostras[name] ?? UUID_OF_SAMPLE;
    })
    .join("/");
}

const routesBearer = (readdirSync(BASE, { recursive: true }) as string[])
  .filter((rel) => path.basename(rel) === "route.ts")
  .map((rel) => path.posix.join("app/api/v1", rel.split(path.sep).join("/")))
  .filter((rel) => readFileSync(path.join(ROOT, rel), "utf8").includes("resolveAuthDual("))
  .sort();

describe("routes with resolveAuthDual have port on proxy", () => {
  it("the scan finds the routes (vacuity control)", () => {


    expect(routesBearer.length).toBeGreaterThanOrEqual(20);
  });

  it("pathOfRoute assembles the path that the proxy sees", () => {
    expect(caminhoDaRota("app/api/v1/conversations/[id]/drafts/consume/route.ts")).toBe(
      `/api/v1/conversations/${UUID_OF_SAMPLE}/drafts/consume`,
    );
    expect(caminhoDaRota("app/api/v1/agenda/servicos/atualizar/route.ts")).toBe(
      "/api/v1/agenda/servicos/atualizar",
    );
  });

  it.each(routesBearer.filter((rel) => !(rel in SO_SESSAO_POR_DESENHO)))("%s has port on proxy", (rel) => {
    expect(
      isPublicPath(caminhoDaRota(rel)),
      `${rel}: chama resolveAuthDual mas o proxy recusa o token antes do handler — acrescente a porta (lib/auth/portas-de-token/) ou justifique em SO_SESSAO_POR_DESENHO`,
    ).toBe(true);
  });

  it.each(Object.entries(SO_SESSAO_POR_DESENHO))("%s follows only one session per drawing (%s)", (rel) => {
    expect(readFileSync(path.join(ROOT, rel), "utf8"), `${rel} não chama mais resolveAuthDual: tire da lista`).toContain(
      "resolveAuthDual(",
    );
    expect(isPublicPath(caminhoDaRota(rel)), `${rel} tem porta: a justificativa mente`).toBe(false);
  });
});

describe("token port templates", () => {
  const paths = MODELOS_DE_PORTA.map(caminhoDoModelo);

  it("the model list is read", () => {
    expect(Array.isArray(MODELOS_DE_PORTA)).toBe(true);
  });

  it("no door model is repeated", () => {
    expect(paths.filter((c, i) => paths.indexOf(c) !== i)).toEqual([]);
  });

  it("every port has a route with a token", () => {
    const withoutRoute = paths.filter((c) => {
      const file = path.join(ROOT, "app", ...c.split("/").filter(Boolean), "route.ts");
      return !existsSync(file) || !readFileSync(file, "utf8").includes("resolveAuthDual(");
    });
    expect(withoutRoute, "porta sem rota com token: tire o modelo ou converta a rota").toEqual([]);
  });
});

describe("PUBLIC_PATHS — as portas da R0", () => {
  const UUID = UUID_OF_SAMPLE;

  it.each([
    "/api/v1/agenda/servicos/atualizar",
    `/api/v1/conversations/${UUID}/drafts/consume`,
    `/api/v1/conversations/${UUID}/notes/media`,
  ])("releases %s to Bearer", (pathLocal) => {
    expect(isPublicPath(pathLocal)).toBe(true);
  });

  it.each([
    "/api/v1/agenda/servicos/atualizar/x",
    "/api/v1/conversations/abc/drafts/consume",
    `/api/v1/conversations/${UUID}/drafts/consume/x`,
    `/api/v1/conversations/${UUID}/notes`,
    "/api/v1/conversations/abc/notes/media",
    `/api/v1/conversations/${UUID}/notes/media/x`,
  ])("does not release %s", (pathLocal) => {
    expect(isPublicPath(pathLocal)).toBe(false);
  });

  it("the level brothers continue as they were", () => {
    expect(isPublicPath("/api/v1/agenda/servicos")).toBe(true);
    expect(isPublicPath(`/api/v1/conversations/${UUID}/drafts`)).toBe(true);
  });
});
