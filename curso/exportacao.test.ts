// @vitest-environment node
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { exportarCapturas, lerIdsEsperados, type ManifestoExportavel } from "./exportacao";

const temporary: string[] = [];
const root = process.cwd();
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==", "base64");
const PREVIOUS_JPEG = Buffer.concat([JPEG.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 5, 111, 108, 100]), JPEG.subarray(2)]);

function portrait(directory: string): Record<string, string> {
  const files: Record<string, string> = {};
  const visit = (relative: string) => {
    const file = path.join(directory, relative);
    const info = fs.lstatSync(file);
    if (info.isSymbolicLink()) files[relative] = `link:${fs.readlinkSync(file)}`;
    else if (info.isDirectory()) {
      files[relative] = "diretório";
      for (const name of fs.readdirSync(file).sort()) visit(path.join(relative, name));
    } else files[relative] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  };
  visit("");
  return files;
}

function fixture(previous = false) {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), "curso-exportar-")));
  temporary.push(directory);
  const course = path.join(directory, "curso");
  const output = path.join(directory, "saida");
  const site = path.join(directory, "site");
  const write = (file: string, bytes: string | Buffer) => {
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
  };
  const mod = {
    id: "agenda", tela: "/app/agenda", titulo: "Calendar", resumo: "Os compromissos da clínica.",
    licoes: [{ id: "ver", titulo: "Ver a agenda", objetivo: "Reconhecer os compromissos.", papel: "admin", busca: [],
      passos: ["p1", "p2"].map((id) => ({ id, titulo: "Abrir agenda", texto: "Veja o compromisso.", rota: "/app/agenda", antes: [], destaques: [] })) }],
  };
  const niche = {
    id: "clinicas", titulo: "Clínicas", resumo: "Demonstração da clínica.", jornadas: [{
      id: "clinicas-consulta", titulo: "Marcar consulta", empresa: "Clínica fictícia", contexto: "Um pedido de consulta.",
      resultado: "Consulta registrada.", tipo: "roteiro-demonstrativo", nota: "Dados fictícios.", dependencias: "Agenda.",
      montagem: [{ modulo: "agenda", licao: "ver", porque: "Mostra o compromisso." }],
      cenas: [{ id: "chegada", titulo: "Chegada", cliente: "Pede um horário.", operacao: "Abre a agenda.", valor: "Consulta registrada.", captura: "demo-clinicas-consulta--historia--chegada" }],
    }],
  };
  write(path.join(course, "licoes/agenda.json"), JSON.stringify(mod));
  write(path.join(course, "demonstracoes/clinicas.json"), JSON.stringify(niche));
  const ids = lerIdsEsperados(course);
  const manifest: ManifestoExportavel = {
    largura: 1, altura: 1, idioma: "es", commit_fonte: "a".repeat(40), versao: "1.89.0", gerado_em: "2026-10-27T12:00:00.123Z", falhas: [],
    capturas: Object.fromEntries(ids.map((id, i) => [id, {
      foto: `capturas/${id}.jpg`, idioma: "es" as const, commit_fonte: (i ? "a" : "b").repeat(40),
      versao: i ? "1.89.0" : "1.88.0", capturado_em: i ? "2026-10-27T12:00:00.123Z" : "2026-10-26",
      destaques: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.5, rotulo: " Zona del compromiso ", tipo: ["caixa", "seta", "numero"][i] as "caixa" | "seta" | "numero" }],
      clicar: i ? null : { x: 0, y: 0, w: 1, h: 1 },
    }])),
  };
  const save = () => write(path.join(output, "capturas.json"), JSON.stringify(manifest));
  save();
  for (const id of ids) write(path.join(output, "capturas", `${id}.jpg`), JPEG);
  const canonical = path.join(site, "public/curso/index.html");
  write(canonical, `<html><script id="dados" type="application/json">${JSON.stringify({ modulos: [mod], nichos: [niche] })}</script></html>`);
  write(path.join(site, "conteudo/outro-guia.txt"), "trabalho de outra sessão\n");
  const photosDestination = path.join(site, "public/curso/capturas/es");
  const manifestDestination = path.join(site, "conteudo/curso/es/capturas.json");
  if (previous) {
    const old = { ...manifest, versao: "1.87.0", capturas: Object.fromEntries(ids.map((id) => [id, { ...manifest.capturas[id]!, foto: `/curso/capturas/es/${id}.jpg` }])) };
    write(manifestDestination, JSON.stringify(old));
    for (const id of ids) write(path.join(photosDestination, `${id}.jpg`), PREVIOUS_JPEG);
  }
  const exportArtifacts = () => exportarCapturas({ idioma: "es", saida: output, site, curso: course });
  return { pasta: directory, curso: course, saida: output, site, ids, manifesto: manifest, salvar: save, escrever: write, canonico: canonical, destinoFotos: photosDestination, destinoManifesto: manifestDestination, exportar: exportArtifacts };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of temporary.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe("exporting real captures to the site", () => {
  it("copies the complete set preserving bytes, metadata, measurements, and the PT course", () => {
    const f = fixture();
    const previousSource = portrait(f.saida);
    const ptBefore = fs.readFileSync(f.canonico);
    expect(f.ids).toEqual(["agenda--ver--p1", "agenda--ver--p2", "demo-clinicas-consulta--historia--chegada"]);
    expect(f.exportar()).toMatchObject({ idioma: "es", capturas: 3 });
    const exported = JSON.parse(fs.readFileSync(f.destinoManifesto, "utf8"));
    expect(exported).toEqual({ ...f.manifesto, capturas: Object.fromEntries(f.ids.map((id) => [id, { ...f.manifesto.capturas[id]!, foto: `/curso/capturas/es/${id}.jpg` }])) });
    expect(exported.capturas[f.ids[0]!]!.commit_fonte).not.toBe(exported.commit_fonte);
    for (const id of f.ids) expect(fs.readFileSync(path.join(f.destinoFotos, `${id}.jpg`))).toEqual(JPEG);
    expect(portrait(f.saida)).toEqual(previousSource);
    expect(fs.readFileSync(f.canonico)).toEqual(ptBefore);
    expect(fs.readFileSync(path.join(f.site, "conteudo/outro-guia.txt"), "utf8")).toBe("trabalho de outra sessão\n");
    const first = fs.readFileSync(f.destinoManifesto);
    f.exportar();
    expect(fs.readFileSync(f.destinoManifesto)).toEqual(first);
    expect(fs.readdirSync(f.site).some((n) => n.startsWith(".curso-exportar-"))).toBe(false);
  });

  it.each(["faltante", "extra", "falha", "traversal", "idioma", "commit", "data", "medidas", "campo-secreto"])("rejects invalid source (%s) before changing the destination", (caseItem) => {
    const f = fixture(true); const before = portrait(f.site); const id = f.ids[0]!;
    if (caseItem === "faltante") delete f.manifesto.capturas[id];
    if (caseItem === "extra") f.manifesto.capturas["foto-extra"] = { ...f.manifesto.capturas[id]! };
    if (caseItem === "falha") f.manifesto.falhas.push(id);
    if (caseItem === "traversal") f.manifesto.capturas[id]!.foto = "capturas/../../fora.jpg";
    if (caseItem === "idioma") Object.assign(f.manifesto.capturas[id]!, { idioma: "pt-BR" });
    if (caseItem === "commit") f.manifesto.commit_fonte = "HEAD";
    if (caseItem === "data") f.manifesto.gerado_em = "2026-02-30T12:00:00Z";
    if (caseItem === "medidas") f.manifesto.capturas[id]!.clicar = { x: 1, y: 0, w: 1, h: 1 };
    if (caseItem === "campo-secreto") Object.assign(f.manifesto, { debug: "SEGREDO_INERTE_NAO_EXPORTAR" });
    f.salvar();
    expect(f.exportar).toThrow();
    expect(portrait(f.site)).toEqual(before);
  });

  it.each(["ausente", "vazio", "texto", "symlink"])("rejects JPEG %s and preserves the destination", (caseItem) => {
    const f = fixture(true); const before = portrait(f.site);
    const file = path.join(f.saida, "capturas", `${f.ids[0]}.jpg`);
    fs.unlinkSync(file);
    if (caseItem === "vazio") fs.writeFileSync(file, "");
    if (caseItem === "texto") fs.writeFileSync(file, "não é uma fotografia");
    if (caseItem === "symlink") {
      const outside = path.join(f.pasta, "fora.jpg"); fs.writeFileSync(outside, JPEG); fs.symlinkSync(outside, file);
    }
    expect(f.exportar).toThrow(/JPEG|fotografia/);
    expect(portrait(f.site)).toEqual(before);
  });

  it("rejects a source photo directory redirected by symlink", () => {
    const f = fixture(true); const before = portrait(f.site);
    fs.renameSync(path.join(f.saida, "capturas"), path.join(f.pasta, "fotos-fora"));
    fs.symlinkSync(path.join(f.pasta, "fotos-fora"), path.join(f.saida, "capturas"), "dir");
    expect(f.exportar).toThrow(/link/);
    expect(portrait(f.site)).toEqual(before);
  });

  it("does not delete unrelated files from the previous photo directory", () => {
    const f = fixture(true);
    f.escrever(path.join(f.destinoFotos, "anotacao.txt"), "trabalho alheio");
    const before = portrait(f.site);
    expect(f.exportar).toThrow(/sem vínculo/);
    expect(portrait(f.site)).toEqual(before);
  });

  it("rejects partial destinations or redirected directories", () => {
    const f = fixture(true);
    fs.unlinkSync(f.destinoManifesto);
    let before = portrait(f.site);
    expect(f.exportar).toThrow(/parcial/);
    expect(portrait(f.site)).toEqual(before);
    fs.rmSync(f.destinoFotos, { recursive: true });
    fs.rmdirSync(path.join(f.site, "conteudo/curso/es"));
    fs.mkdirSync(path.join(f.pasta, "destino-alheio"));
    fs.symlinkSync(path.join(f.pasta, "destino-alheio"), path.join(f.site, "conteudo/curso/es"), "dir");
    before = portrait(f.site);
    expect(f.exportar).toThrow(/link/);
    expect(portrait(f.site)).toEqual(before);
  });

  it("requires matching IDs in the canonical course without rewriting it", () => {
    const f = fixture(true);
    const text = fs.readFileSync(f.canonico, "utf8").replace('"id":"p2"', '"id":"passo-antigo"');
    fs.writeFileSync(f.canonico, text);
    const before = portrait(f.site);
    expect(f.exportar).toThrow(/catálogo do site difere/);
    expect(portrait(f.site)).toEqual(before);
  });

  it("an error copying the second photo leaves previous assets and manifest untouched", () => {
    const f = fixture(true); const before = portrait(f.site); const previousSource = portrait(f.saida);
    const write = fs.writeFileSync; let copies = 0;
    vi.spyOn(fs, "writeFileSync").mockImplementation((file, data, options) => {
      if (String(file).includes(".curso-exportar-es-") && String(file).endsWith(".jpg") && ++copies === 2) throw new Error("disco da fixture sem espaço");
      write(file, data, options);
    });
    expect(f.exportar).toThrow(/falha ao preparar/);
    expect(portrait(f.site)).toEqual(before);
    expect(portrait(f.saida)).toEqual(previousSource);
  });

  it.each([true, false])("a manifest replacement failure preserves the destination (previous publication: %s)", (previous) => {
    const f = fixture(previous); const before = portrait(f.site);
    const enable = fs.linkSync;
    vi.spyOn(fs, "linkSync").mockImplementation((origin, destination) => {
      if (path.basename(String(origin)) === "novo-capturas.json") throw new Error("troca recusada na fixture");
      enable(origin, destination);
    });
    expect(f.exportar).toThrow(/destino anterior restaurado/);
    expect(portrait(f.site)).toEqual(before);
    if (previous) for (const id of f.ids) expect(fs.readFileSync(path.join(f.destinoFotos, `${id}.jpg`))).toEqual(PREVIOUS_JPEG);
  });

  it("EEXIST before manifest publication preserves the other session's file and backups", () => {
    const f = fixture(true);
    const old = fs.readFileSync(f.destinoManifesto);
    const other = Buffer.from("MANIFESTO DA OUTRA SESSÃO\n");
    const enable = fs.linkSync;
    vi.spyOn(fs, "linkSync").mockImplementation((origin, destination) => {
      if (path.basename(String(origin)) === "novo-capturas.json") fs.writeFileSync(destination, other);
      enable(origin, destination);
    });
    expect(f.exportar).toThrow(/publicação bloqueada/);
    expect(fs.readFileSync(f.destinoManifesto)).toEqual(other);
    const stage = path.join(f.site, fs.readdirSync(f.site).find((n) => n.startsWith(".curso-exportar-es-"))!);
    expect(fs.readFileSync(path.join(stage, "manifesto-anterior.json"))).toEqual(old);
    for (const id of f.ids) expect(fs.readFileSync(path.join(stage, "capturas-anteriores", `${id}.jpg`))).toEqual(PREVIOUS_JPEG);
    expect(fs.existsSync(path.join(f.site, ".curso-exportar-es.lock"))).toBe(true);
  });

  it("an edit during rollback acquisition remains in staging instead of being deleted", () => {
    const f = fixture(true);
    const other = Buffer.from("FOTO EDITADA PELA OUTRA SESSÃO DURANTE O ROLLBACK\n");
    const enable = fs.linkSync; const rename = fs.renameSync;
    vi.spyOn(fs, "linkSync").mockImplementation((origin, destination) => {
      if (path.basename(String(origin)) === "novo-capturas.json") throw new Error("troca recusada na fixture");
      enable(origin, destination);
    });
    vi.spyOn(fs, "renameSync").mockImplementation((origin, destination) => {
      rename(origin, destination);
      if (path.basename(String(destination)) === "fotos-retiradas") fs.writeFileSync(path.join(String(destination), `${f.ids[0]}.jpg`), other);
    });
    expect(f.exportar).toThrow(/publicação bloqueada/);
    const stage = path.join(f.site, fs.readdirSync(f.site).find((n) => n.startsWith(".curso-exportar-es-"))!);
    expect(fs.readFileSync(path.join(stage, "fotos-retiradas", `${f.ids[0]}.jpg`))).toEqual(other);
    expect(fs.readFileSync(path.join(stage, "capturas-anteriores", `${f.ids[0]}.jpg`))).toEqual(PREVIOUS_JPEG);
    expect(fs.readFileSync(path.join(f.saida, "capturas", `${f.ids[0]}.jpg`))).toEqual(JPEG);
    expect(fs.existsSync(path.join(f.site, ".curso-exportar-es.lock"))).toBe(true);
  });

  it("checks the backup after acquisition and preserves an unrelated file added in that window", () => {
    const f = fixture(true);
    const other = Buffer.from("ANOTAÇÃO CONCORRENTE\n");
    const rename = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((origin, destination) => {
      rename(origin, destination);
      if (path.basename(String(destination)) === "capturas-anteriores") fs.writeFileSync(path.join(String(destination), "anotacao-alheia.txt"), other);
    });
    expect(f.exportar).toThrow(/publicação bloqueada/);
    const stage = path.join(f.site, fs.readdirSync(f.site).find((n) => n.startsWith(".curso-exportar-es-"))!);
    expect(fs.readFileSync(path.join(stage, "capturas-anteriores/anotacao-alheia.txt"))).toEqual(other);
    expect(fs.existsSync(path.join(stage, "manifesto-anterior.json"))).toBe(true);
  });

  it("exclusive restoration also preserves a manifest created by another session", () => {
    const f = fixture(true);
    const other = Buffer.from("MANIFESTO CRIADO DURANTE A RESTAURAÇÃO\n");
    const enable = fs.linkSync;
    vi.spyOn(fs, "linkSync").mockImplementation((origin, destination) => {
      if (path.basename(String(origin)) === "novo-capturas.json") throw new Error("troca recusada na fixture");
      if (path.basename(String(origin)) === "manifesto-anterior.json") fs.writeFileSync(destination, other);
      enable(origin, destination);
    });
    expect(f.exportar).toThrow(/publicação bloqueada/);
    expect(fs.readFileSync(f.destinoManifesto)).toEqual(other);
    const stage = path.join(f.site, fs.readdirSync(f.site).find((n) => n.startsWith(".curso-exportar-es-"))!);
    expect(fs.existsSync(path.join(stage, "manifesto-anterior.json"))).toBe(true);
  });

  it("respects another session's reservation", () => {
    const f = fixture(true);
    f.escrever(path.join(f.site, ".curso-exportar-es.lock/anotacao.txt"), "outra sessão");
    const before = portrait(f.site);
    expect(f.exportar).toThrow(/já reservada/);
    expect(portrait(f.site)).toEqual(before);
  });

  it("the real CLI provides help without requiring files and rejects unsupported languages", () => {
    const f = fixture();
    const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), path.join(root, "curso/exportar-capturas.ts"), ...args], {
      cwd: f.pasta, env: { PATH: process.env.PATH, NODE_ENV: "test" }, encoding: "utf8", timeout: 20_000,
    });
    const help = cli("--help"); expect(help.status).toBe(0); expect(help.stdout).toContain("--idioma es");
    const before = portrait(f.site);
    const invalid = cli("--idioma", "pt-BR", "--saida", f.saida, "--site", f.site);
    expect(invalid.status).toBe(1); expect(invalid.stdout).toBe(""); expect(invalid.stderr).toContain("informe --idioma es");
    expect(portrait(f.site)).toEqual(before);
  });
});
