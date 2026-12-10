import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import pg from "pg";
import { describe, expect, it } from "vitest";

import { NAV_CATALOG } from "@/lib/navigation/catalogo";

import { LESSON_FILE_OF_MODULE, Module, stepKey } from "./lesson";
import { boxInScreenshot } from "./geometria";
import { adminMenu } from "./menu-do-admin";
import { requireLocalDatabase, validateExtraOrganizations } from "./seguranca";

const DIRECTORY = path.join(__dirname, "lessons");
const files = readdirSync(DIRECTORY).filter((f) => f.endsWith(".json"));

describe("illustrated course lessons", () => {
  it("never measures a target outside the photo and clips intersection at all four edges", () => {
    expect(() => boxInScreenshot({ x: 288, y: 1743, width: 71, height: 40 }, 1440, 900)).toThrow("fora da foto");
    expect(() => boxInScreenshot({ x: -100, y: 0, width: 50, height: 10 }, 1440, 900)).toThrow("fora da foto");
    expect(boxInScreenshot({ x: -10, y: -20, width: 50, height: 60 }, 1440, 900)).toEqual({ x: 0, y: 0, w: 40, h: 40 });
    expect(boxInScreenshot({ x: 1400, y: 880, width: 60, height: 40 }, 1440, 900)).toEqual({ x: 1400, y: 880, w: 40, h: 20 });
  });

  it("never includes the primary organization or an unknown company in cleanup", () => {
    const example = "a7d00000-0000-4000-8000-000000000001";
    expect(() => validateExtraOrganizations("principal", [{ id: example }])).not.toThrow();
    expect(() => validateExtraOrganizations(example, [{ id: example }])).toThrow("principal");
    expect(() => validateExtraOrganizations("principal", [{ id: "empresa-real" }])).toThrow("fora das sementes");
  });

  it("direct Postgres also rejects remote servers without exposing the password", () => {
    expect(requireLocalDatabase("postgresql://teste:segredo@127.0.0.1:54322/postgres")).toContain("127.0.0.1");
    expect(() => requireLocalDatabase("postgresql://teste:segredo@db.externo.test/postgres")).toThrow("precisa ser local");
    expect(() => requireLocalDatabase("senha secreta inválida")).toThrow("SUPABASE_DB_URL inválida; conexão recusada");
    expect(() => requireLocalDatabase(undefined)).toThrow("SUPABASE_DB_URL");
  });

  it("rejects a local URL that the real pg parser would redirect to a remote host", () => {
    const deviation = "postgresql://local@127.0.0.1:5432/course?host=remote.example&port=6543";
    expect(new URL(deviation).hostname).toBe("127.0.0.1");
    const withoutGuard = new pg.Client({ connectionString: deviation });
    expect(withoutGuard.host).toBe("remote.example");
    expect(withoutGuard.port).toBe(6543);
    expect(() => requireLocalDatabase(deviation)).toThrow("parâmetros de conexão");
    const local = new pg.Client({ connectionString: requireLocalDatabase("postgresql://local@127.0.0.1:5432/course?sslmode=disable") });
    expect(local.host).toBe("127.0.0.1");
    expect(local.port).toBe(5432);
  });

  it.each([
    "host=remote.example", "%68ost=remote.example", "HOST=remote.example", "hostaddr=203.0.113.1",
    "port=6543", "connectionString=postgresql%3A%2F%2Fremote.example%2Fcourse", "service=externo", "servicefile=externo",
  ])("rejects destination parameters, including encoded or variant forms: %s", (parameter) => {
    expect(() => requireLocalDatabase(`postgresql://local@localhost:5432/course?${parameter}`)).toThrow("parâmetros de conexão");
  });
  it("at least one module exists", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)("%s follows the contract and teaches a screen from the menu", (file) => {
    const mod = Module.parse(JSON.parse(readFileSync(path.join(DIRECTORY, file), "utf8")));
    expect([...NAV_CATALOG.map((d) => d.href), ...adminMenu().map((i) => i.href)]).toContain(mod.tela);
    expect(`${LESSON_FILE_OF_MODULE[mod.id] ?? mod.id}.json`).toBe(file);
  });

  it("keeps one English file per renamed module id, without orphan mappings", () => {
    const idsByFile = new Map(files.map((file) => [file, Module.parse(JSON.parse(readFileSync(path.join(DIRECTORY, file), "utf8"))).id]));
    for (const [id, nome] of Object.entries(LESSON_FILE_OF_MODULE)) {
      expect(idsByFile.get(`${nome}.json`)).toBe(id);
    }
    expect(new Set(Object.values(LESSON_FILE_OF_MODULE)).size).toBe(Object.keys(LESSON_FILE_OF_MODULE).length);
  });

  it("no module photo shares another module's photo name (lesson IDs repeat between modules)", () => {
    const keys = files.flatMap((file) => {
      const m = Module.parse(JSON.parse(readFileSync(path.join(DIRECTORY, file), "utf8")));
      return m.licoes.flatMap((l) => l.passos.map((p) => stepKey(m.id, l.id, p.id)));
    });
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("reads the Admin menu from the component (empty list means the format changed)", () => {
    const items = adminMenu();
    expect(items.map((i) => i.href)).toContain("/admin/dashboard");
    expect(items.length).toBeGreaterThan(10);
  });

  it("rejects a target with two strategies (the capture strategy would be ambiguous)", () => {
    const step = { id: "p", titulo: "t", texto: "x", rota: "/app/inbox", clicar: { testid: "a", texto: "b" } };
    const r = Module.safeParse({
      id: "m", titulo: "M", tela: "/app/inbox", resumo: "r",
      licoes: [{ id: "l", titulo: "L", objetivo: "o", papel: "admin", passos: [step] }],
    });
    expect(r.success).toBe(false);
  });
});
