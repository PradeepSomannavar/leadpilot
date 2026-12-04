// @vitest-environment node
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Captura } from "./capturar";

const root = process.cwd();
const temporary: string[] = [];
const first = "demo-clinicas-primeira-consulta--historia--chegada";
const action = "demo-clinicas-primeira-consulta--historia--acao";
const outsideOfSlice = "demo-seguros-renovacao--historia--acao";
const selected = [first, "demo-clinicas-primeira-consulta--historia--qualificacao", action, "demo-clinicas-primeira-consulta--historia--continuidade"];
const lessonFailures = ["inbox/erro-de-captura: falha anterior", "api-tokens: revogação pendente"];
type Manifest = { largura: number; altura: number; capturas: Record<string, Captura>; falhas?: string[] };
const readManifest = (file: string): Manifest => JSON.parse(readFileSync(file, "utf8"));

function fixture() {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "curso-manifesto-")));
  temporary.push(directory);
  cpSync(path.join(root, "curso"), path.join(directory, "curso"), {
    recursive: true,
    filter: (file) => file !== path.join(root, "curso/saida") && !file.endsWith(".test.ts"),
  });
  symlinkSync(path.join(root, "lib"), path.join(directory, "lib"), "dir");
  symlinkSync(path.join(root, "components"), path.join(directory, "components"), "dir");
  symlinkSync(path.join(root, "node_modules"), path.join(directory, "node_modules"), "dir");
  writeFileSync(path.join(directory, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths: { "@/*": [`${root}/*`] } } }));
  const output = path.join(directory, "curso/saida");
  mkdirSync(path.join(output, "capturas"), { recursive: true });
  const manifest: Manifest = { largura: 1440, altura: 900, capturas: {} };
  const insert = (key: string) => {
    const photo = `capturas/${key}.jpg`;
    manifest.capturas[key] = { foto: photo, clicar: null, destaques: [], versao: "1.0.0", capturado_em: "2026-01-01T00:00:00.000Z" };
    writeFileSync(path.join(output, photo), "arquivo anterior da fixture local");
  };
  for (const name of readdirSync(path.join(directory, "curso/licoes"))) {
    const m = JSON.parse(readFileSync(path.join(directory, "curso/licoes", name), "utf8"));
    for (const l of m.licoes) for (const p of l.passos) insert(`${m.id}--${l.id}--${p.id}`);
  }
  for (const name of readdirSync(path.join(directory, "curso/demonstracoes"))) {
    const n = JSON.parse(readFileSync(path.join(directory, "curso/demonstracoes", name), "utf8"));
    for (const j of n.jornadas) for (const c of j.cenas) insert(c.captura);
  }
  const file = path.join(output, "capturas.json");
  const save = (m: Manifest) => writeFileSync(file, JSON.stringify(m));
  save(manifest);
  const cli = (name: string, ...args: string[]) => spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(directory, "curso", name), ...args], {
    cwd: directory, encoding: "utf8", timeout: 20_000,
    env: { PATH: process.env.PATH, NODE_ENV: "test", CURSO_BASE: "/curso/", CURSO_URL: "http://127.0.0.1:1", CURSO_VERSAO_FOTOS: "2.0.0", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "fixture-sem-credencial" },
  });
  return { pasta: directory, saida: output, arquivo: file, manifesto: manifest, salvar: save, cli };
}

afterEach(() => { for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });

describe("journey recapture with a previous manifest", () => {
  it("the CLI persists the entire niche before failing for missing accounts, retaining prior photos and failures", () => {
    const f = fixture();
    f.manifesto.falhas = [...lessonFailures, outsideOfSlice];
    f.salvar(f.manifesto);
    const previousPhoto = readFileSync(path.join(f.saida, f.manifesto.capturas[action]!.foto));
    const result = f.cli("capturar-jornadas.ts", "clinicas");
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    const after = readManifest(f.arquivo);
    expect(after.falhas).toEqual([...lessonFailures, outsideOfSlice, ...selected,
      "demo-clinicas-remarcar-sessao--historia--chegada", "demo-clinicas-remarcar-sessao--historia--qualificacao",
      "demo-clinicas-remarcar-sessao--historia--acao", "demo-clinicas-remarcar-sessao--historia--continuidade",
      "demo-clinicas-duvida-preparo--historia--chegada", "demo-clinicas-duvida-preparo--historia--qualificacao",
      "demo-clinicas-duvida-preparo--historia--acao", "demo-clinicas-duvida-preparo--historia--continuidade"]);
    expect(after.falhas).toHaveLength(15);
    expect(after.capturas).toEqual(f.manifesto.capturas);
    expect(readFileSync(path.join(f.saida, f.manifesto.capturas[action]!.foto))).toEqual(previousPhoto);
    expect(result.stderr).not.toMatch(/ENOENT|fixture-sem-credencial|contas\.json/);
  });

  it("a CLI failure invalidates subsequent assembly even with the old photo and entry present", () => {
    const f = fixture();
    const before = f.cli("montar.ts");
    expect(before.status).toBe(0);
    const previousIndex = readFileSync(path.join(f.saida, "index.html"));
    const capture = f.cli("capturar-jornadas.ts", "clinicas-primeira-consulta");
    expect(capture.status).toBe(1);
    const assembly = f.cli("montar.ts");
    expect(assembly.status).toBe(1);
    expect(assembly.stderr).toMatch(/pendente.*demo-clinicas-primeira-consulta/s);
    expect(readFileSync(path.join(f.saida, "index.html")).equals(previousIndex), "o índice anterior mudou").toBe(true);
    const partial = f.cli("montar.ts", "inbox");
    expect(partial.status).toBe(0);
    const html = readFileSync(path.join(f.saida, "index.html"), "utf8");
    const data = JSON.parse(html.match(/<script[^>]+id="dados"[^>]*>(.*?)<\/script>/s)![1]!);
    expect(data.nichos.flatMap((n: { jornadas: { id: string }[] }) => n.jornadas).map((j: { id: string }) => j.id)).not.toContain("clinicas-primeira-consulta");
    expect(data.capturas).not.toHaveProperty(action);
    const withoutPreviousEntry = readManifest(f.arquivo);
    delete withoutPreviousEntry.capturas[action]; f.salvar(withoutPreviousEntry);
    const withoutJourney = f.cli("montar.ts", "inbox");
    expect(withoutJourney.status).toBe(0);
  });

  it.each(lessonFailures)("assembly retains inherited refusal: %s", (failure) => {
    const f = fixture();
    f.manifesto.falhas = [failure]; f.salvar(f.manifesto);
    writeFileSync(path.join(f.saida, "index.html"), "índice anterior");
    const assembly = f.cli("montar.ts");
    expect(assembly.status).toBe(1);
    expect(assembly.stderr).toMatch(/falha nos módulos selecionados/);
    expect(readFileSync(path.join(f.saida, "index.html"), "utf8")).toBe("índice anterior");
  });

  it("assembly rejects a pending raw key with a previous photo and preserves unaffected scope", () => {
    const f = fixture();
    const key = "agenda--conhecendo-a-agenda--p1";
    expect(f.manifesto.capturas[key]).toBeDefined();
    const photo = path.join(f.saida, f.manifesto.capturas[key]!.foto);
    const previousPhoto = readFileSync(photo);
    expect(f.cli("montar.ts", "agenda").status).toBe(0);
    const previousIndex = readFileSync(path.join(f.saida, "index.html"));
    f.manifesto.falhas = [key]; f.salvar(f.manifesto);
    const assembly = f.cli("montar.ts", "agenda");
    expect(assembly.status).toBe(1);
    expect(assembly.stderr).toMatch(/capturas com falha nos módulos selecionados: agenda/);
    expect(readFileSync(photo)).toEqual(previousPhoto);
    expect(readFileSync(path.join(f.saida, "index.html")).equals(previousIndex), "o índice anterior mudou").toBe(true);
    const otherSlice = f.cli("montar.ts", "inbox");
    expect(otherSlice.status).toBe(0);
    const html = readFileSync(path.join(f.saida, "index.html"), "utf8");
    const data = JSON.parse(html.match(/<script[^>]+id="dados"[^>]*>(.*?)<\/script>/s)![1]!);
    expect(data.modulos.map((m: { id: string }) => m.id)).toEqual(["inbox"]);
    expect(data.capturas).not.toHaveProperty(key);
    expect(readManifest(f.arquivo).falhas).toEqual([key]);
  });

  it("only releases the completed scene; the next failure blocks assembly until recapture completes", async () => {
    const f = fixture();
    f.manifesto.falhas = [outsideOfSlice]; f.salvar(f.manifesto);
    const { abrirManifestoDaRodada: openRunManifest } = await import("./capturar-jornadas");
    const register = openRunManifest(f.arquivo, selected);
    const newValue = { ...f.manifesto.capturas[first]!, versao: "2.0.0", capturado_em: "2026-10-26T18:00:00.000Z" };
    await register(first, async () => {
      expect(readManifest(f.arquivo).falhas).toEqual([outsideOfSlice, ...selected]);
      writeFileSync(path.join(f.saida, newValue.foto), "nova foto concluída da fixture");
      return newValue;
    });
    const after = readManifest(f.arquivo);
    expect(after.capturas[first]).toEqual(newValue);
    expect(after.falhas).toEqual([outsideOfSlice, ...selected.slice(1)]);
    expect(after.capturas[action]).toEqual(f.manifesto.capturas[action]);
    for (const stage of ["medição", "screenshot", "metadados"]) {
      await expect(register(action, async () => { throw new Error(`falha local de ${stage}`); })).rejects.toThrow(stage);
      expect(readManifest(f.arquivo)).toEqual(after);
    }
    writeFileSync(path.join(f.saida, "index.html"), "índice anterior à falha da segunda cena");
    expect(f.cli("montar.ts").status).toBe(1);
    expect(readFileSync(path.join(f.saida, "index.html"), "utf8")).toBe("índice anterior à falha da segunda cena");
    for (const key of selected.slice(1)) await register(key, async () => ({ ...f.manifesto.capturas[key]!, versao: "2.0.0" }));
    expect(readManifest(f.arquivo).falhas).toEqual([outsideOfSlice]);
    const clinics = JSON.parse(readFileSync(path.join(f.pasta, "curso/demonstracoes/clinicas.json"), "utf8"));
    const story = clinics.jornadas.find((j: { id: string }) => j.id === "clinicas-primeira-consulta");
    const assembly = f.cli("montar.ts", ...story.montagem.map((r: { modulo: string }) => r.modulo));
    expect(assembly.status).toBe(0);
    f.salvar({ ...readManifest(f.arquivo), falhas: [...lessonFailures, outsideOfSlice] });
    const otherRun = openRunManifest(f.arquivo, [first]);
    await otherRun(first, async () => newValue);
    expect(readManifest(f.arquivo).falhas).toEqual([...lessonFailures, outsideOfSlice]);
  });

  it("the lesson writer retains pending journeys without changing its own run's failures", async () => {
    const f = fixture();
    f.manifesto.falhas = [...lessonFailures, outsideOfSlice]; f.salvar(f.manifesto);
    const { abrirManifestoDaRodada: openRunManifest } = await import("./capturar-jornadas");
    openRunManifest(f.arquivo, selected);
    const { salvarManifestoDasLicoes: saveLessonManifest } = await import("./capturar");
    const runFailures: string[] = [];
    saveLessonManifest(f.arquivo, readManifest(f.arquivo).capturas, runFailures);
    expect(runFailures).toEqual([]);
    expect(readManifest(f.arquivo).falhas).toEqual([outsideOfSlice, ...selected]);
    writeFileSync(path.join(f.saida, "index.html"), "índice antes da rodada de lições");
    const assembly = f.cli("montar.ts");
    expect(assembly.status).toBe(1);
    expect(assembly.stderr).toMatch(/pendente.*demo-clinicas-primeira-consulta/s);
    expect(readFileSync(path.join(f.saida, "index.html"), "utf8")).toBe("índice antes da rodada de lições");
    const runRevocation = ["api-tokens: revogação da rodada falhou"];
    saveLessonManifest(f.arquivo, readManifest(f.arquivo).capturas, runRevocation);
    expect(runRevocation).toEqual(["api-tokens: revogação da rodada falhou"]);
    expect(readManifest(f.arquivo).falhas).toEqual([outsideOfSlice, ...selected, "api-tokens: revogação da rodada falhou"]);
  });
});
