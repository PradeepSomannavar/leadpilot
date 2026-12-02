import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Nicho } from "./jornada";
import { Modulo, chaveDoPasso } from "./licao";

const SHA = /^[a-f0-9]{40}$/i;
const VERSION = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
function validDate(value: string, instant = false): boolean {
  if (!(INSTANT.test(value) || (!instant && /^\d{4}-\d{2}-\d{2}$/.test(value)))) return false;
  const data = new Date(value);
  return Number.isFinite(data.getTime()) && data.toISOString().slice(0, 10) === value.slice(0, 10);
}
const Rectangle = z.strictObject({ x: z.number().finite(), y: z.number().finite(), w: z.number().finite().positive(), h: z.number().finite().positive() });
const Capture = z.strictObject({
  foto: z.string(), idioma: z.literal("es"), commit_fonte: z.string().regex(SHA),
  versao: z.string().regex(VERSION), capturado_em: z.string().refine((v) => validDate(v)),
  destaques: z.array(Rectangle.extend({ rotulo: z.string().refine((v) => Boolean(v.trim())), tipo: z.enum(["caixa", "seta", "numero"]) })),
  clicar: Rectangle.nullable(),
});
const Manifest = z.strictObject({
  largura: z.number().int().positive().safe(), altura: z.number().int().positive().safe(),
  idioma: z.literal("es"), commit_fonte: z.string().regex(SHA), versao: z.string().regex(VERSION),
  gerado_em: z.string().refine((v) => validDate(v, true)), falhas: z.array(z.string()).length(0),
  capturas: z.record(z.string().regex(/^[a-z0-9-]+$/), Capture),
});
export type ManifestoExportavel = z.infer<typeof Manifest>;
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const inside = (root: string, file: string) => file === root || file.startsWith(`${root}${path.sep}`);

function statistics(file: string): fs.Stats | null {
  try { return fs.lstatSync(file); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("não foi possível inspecionar um caminho da exportação");
  }
}

function readRegular(file: string, context: string): Buffer {
  const info = statistics(file);
  if (!info?.isFile() || !info.size) throw new Error(`${context}: arquivo regular não vazio esperado`);
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const current = fs.fstatSync(fd);
    if (!current.isFile() || !current.size) throw new Error();
    return fs.readFileSync(fd);
  } catch { throw new Error(`${context}: não foi possível ler o arquivo regular`); }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function readJson(file: string, context: string): unknown {
  try { return JSON.parse(readRegular(file, context).toString("utf8")); }
  catch { throw new Error(`${context}: JSON regular ausente ou inválido`); }
}

function directories(root: string, relative: string): void {
  let current = root;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = statistics(current);
    if (info && !info.isDirectory()) throw new Error("diretório da exportação é arquivo ou link; destino preservado");
  }
}

function realRoot(directory: string, context: string): string {
  try {
    const real = fs.realpathSync(directory);
    if (!fs.lstatSync(real).isDirectory()) throw new Error();
    return real;
  } catch { throw new Error(`${context}: diretório local ausente ou inválido`); }
}

function dataIds(dataLocal: { modulos: Modulo[]; nichos: Nicho[] }): string[] {
  const ids = dataLocal.modulos.flatMap((m) => m.licoes.flatMap((l) => l.passos.map((p) => chaveDoPasso(m.id, l.id, p.id))));
  for (const n of dataLocal.nichos) for (const j of n.jornadas) for (const c of j.cenas) ids.push(c.captura);
  if (ids.some((id) => !/^[a-z0-9-]+$/.test(id))) throw new Error("catálogo contém ID de captura inválido");
  return [...new Set(ids)].sort();
}

export function lerIdsEsperados(courseDirectory: string): string[] {
  const load = <T>(directory: string, schema: z.ZodType<T>): T[] => {
    directories(courseDirectory, directory);
    let names: string[];
    try { names = fs.readdirSync(path.join(courseDirectory, directory)).filter((n) => n.endsWith(".json")).sort(); }
    catch { throw new Error(`catálogo local ausente: ${directory}`); }
    return names.map((name) => {
      const result = schema.safeParse(readJson(path.join(courseDirectory, directory, name), `catálogo ${directory}/${name}`));
      if (!result.success) throw new Error(`catálogo local inválido: ${directory}/${name}`);
      return result.data;
    });
  };
  const modules = load("licoes", Modulo);
  const niches = load("demonstracoes", Nicho);
  if (!modules.length || !niches.length) throw new Error("catálogo local incompleto: módulos e jornadas são obrigatórios");
  return dataIds({ modulos: modules, nichos: niches });
}

export function validarManifestoExportavel(value: unknown, ids: string[], published = false): ManifestoExportavel {
  const result = Manifest.safeParse(value);
  if (!result.success) throw new Error("manifesto incompleto ou inválido: confira idioma es, procedência, dimensões, medidas e falhas vazias");
  const manifest = result.data;
  const present = Object.keys(manifest.capturas).sort();
  if (JSON.stringify(present) !== JSON.stringify(ids)) throw new Error("manifesto com capturas ausentes ou extras em relação ao catálogo completo");
  const rectangle = (r: z.infer<typeof Rectangle>) => r.x >= 0 && r.y >= 0
    && r.x + r.w <= manifest.largura + 0.000001 && r.y + r.h <= manifest.altura + 0.000001;
  for (const id of ids) {
    const capture = manifest.capturas[id]!;
    const photo = published ? `/curso/capturas/es/${id}.jpg` : `capturas/${id}.jpg`;
    if (capture.foto !== photo) throw new Error(`foto fora do caminho permitido: ${id}`);
    if (capture.destaques.some((d) => !rectangle(d)) || (capture.clicar !== null && !rectangle(capture.clicar))) {
      throw new Error(`retângulo fora da fotografia: ${id}`);
    }
  }
  return manifest;
}

function readJpeg(file: string, id: string): Buffer {
  const bytes = readRegular(file, `JPEG ${id}`);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff
    || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new Error(`fotografia não é um JPEG válido: ${id}`);
  }
  return bytes;
}

const ASSETS = path.join("public", "curso", "capturas", "es");
const FILE = path.join("conteudo", "curso", "es", "capturas.json");
type DestinationState = { existe: boolean; assinatura: string };

function readDestinationState(site: string): DestinationState {
  directories(site, path.dirname(ASSETS)); directories(site, path.dirname(FILE));
  return readArtifactState(path.join(site, ASSETS), path.join(site, FILE));
}

function readArtifactState(photosDirectory: string, manifest: string): DestinationState {
  const photos = statistics(photosDirectory);
  const file = statistics(manifest);
  if (!photos && !file) return { existe: false, assinatura: "ausente" };
  if (!photos?.isDirectory() || !file?.isFile()) throw new Error("destino parcial ou sem propriedade comprovada: fotos e manifesto anteriores precisam existir juntos");
  const bytes = readRegular(manifest, "manifesto anterior do site");
  let raw: unknown;
  try { raw = JSON.parse(bytes.toString("utf8")); } catch { throw new Error("manifesto anterior do site inválido; destino preservado"); }
  const parse = Manifest.safeParse(raw);
  if (!parse.success) throw new Error("manifesto anterior do site inválido; destino preservado");
  const ids = Object.keys(parse.data.capturas).sort();
  if (!ids.length) throw new Error("manifesto anterior do site vazio; destino preservado");
  validarManifestoExportavel(raw, ids, true);
  const names = fs.readdirSync(photosDirectory).sort();
  if (JSON.stringify(names) !== JSON.stringify(ids.map((id) => `${id}.jpg`).sort())) {
    throw new Error("pasta de fotos do site contém arquivos sem vínculo com o manifesto anterior; destino preservado");
  }
  const hashes = ids.map((id) => hash(readJpeg(path.join(photosDirectory, `${id}.jpg`), id)));
  return { existe: true, assinatura: hash(JSON.stringify([hash(bytes), names, hashes])) };
}

const identity = (info: fs.Stats | null) => info ? `${info.dev}:${info.ino}` : "ausente";
function fileSignature(file: string): string {
  return `${identity(statistics(file))}:${hash(readRegular(file, "arquivo da exportação"))}`;
}
function checkDirectory(directory: string, owner: string, files: Map<string, string>): boolean {
  const info = statistics(directory);
  return Boolean(info?.isDirectory()) && identity(info) === owner
    && JSON.stringify(fs.readdirSync(directory).sort()) === JSON.stringify([...files.keys()].sort())
    && [...files].every(([name, signature]) => fileSignature(path.join(directory, name)) === signature);
}

function validateCatalogOfSite(site: string, ids: string[]): string {
  directories(site, path.join("public", "curso"));
  const bytes = readRegular(path.join(site, "public", "curso", "index.html"), "curso canônico do site");
  const block = /<script id="dados" type="application\/json">([\s\S]*?)<\/script>/.exec(bytes.toString("utf8"));
  let dataLocal: unknown;
  try { dataLocal = JSON.parse(block?.[1] ?? ""); } catch { throw new Error("curso canônico do site sem catálogo JSON válido"); }
  const result = z.object({ modulos: z.array(Modulo).min(1), nichos: z.array(Nicho).min(1) }).safeParse(dataLocal);
  if (!result.success || JSON.stringify(dataIds(result.data)) !== JSON.stringify(ids)) {
    throw new Error("catálogo do site difere da fonte local; sincronize o conteúdo PT antes de exportar as fotos");
  }
  return hash(bytes);
}

export function exportarCapturas(options: { idioma: "es"; saida: string; site: string; curso?: string }): { idioma: "es"; capturas: number; manifesto: string; assets: string } {
  if (options.idioma !== "es") throw new Error("o exportador aceita somente --idioma es; o curso PT canônico não é alterado");
  const output = realRoot(options.saida, "origem das capturas");
  const site = realRoot(options.site, "clone do site");
  if (inside(output, site) || inside(site, output)) throw new Error("origem e site precisam estar em árvores separadas");
  const course = realRoot(options.curso ?? fileURLToPath(new URL(".", import.meta.url)), "catálogo do curso");
  const ids = lerIdsEsperados(course);
  directories(output, "capturas");
  const sourceFile = path.join(output, "capturas.json");
  const sourceBytes = readRegular(sourceFile, "manifesto da origem");
  let raw: unknown;
  try { raw = JSON.parse(sourceBytes.toString("utf8")); } catch { throw new Error("manifesto da origem não contém JSON válido"); }
  const source = validarManifestoExportavel(raw, ids);
  const hashes = new Map(ids.map((id) => [id, hash(readJpeg(path.join(output, "capturas", `${id}.jpg`), id))]));
  const siteCatalog = validateCatalogOfSite(site, ids);
  const previous = readDestinationState(site);
  const published = { ...source, capturas: Object.fromEntries(ids.map((id) => [id, { ...source.capturas[id]!, foto: `/curso/capturas/es/${id}.jpg` }])) };
  validarManifestoExportavel(published, ids, true);
  const json = `${JSON.stringify(published, null, 2)}\n`;
  const lock = path.join(site, ".curso-exportar-es.lock");
  try { fs.mkdirSync(lock); } catch { throw new Error("exportação ES já reservada ou clone sem permissão; confira a sessão responsável pelo lock"); }
  let stage: string | undefined;
  let preserve = false;
  const created: string[] = [];
  try {
    stage = fs.mkdtempSync(path.join(site, ".curso-exportar-es-"));
    const newValues = path.join(stage, "novas-capturas");
    const newManifest = path.join(stage, "novo-capturas.json");
    fs.mkdirSync(newValues);
    for (const id of ids) {
      directories(output, "capturas");
      const bytes = readJpeg(path.join(output, "capturas", `${id}.jpg`), id);
      if (hash(bytes) !== hashes.get(id)) throw new Error("captura mudou durante a preparação; repita quando a fonte estiver estável");
      fs.writeFileSync(path.join(newValues, `${id}.jpg`), bytes, { flag: "wx" });
      if (hash(readJpeg(path.join(newValues, `${id}.jpg`), id)) !== hashes.get(id)) throw new Error("cópia da fotografia não confere");
    }
    fs.writeFileSync(newManifest, json, { flag: "wx" });
    directories(output, "capturas");
    if (hash(readRegular(sourceFile, "manifesto da origem")) !== hash(sourceBytes)
      || JSON.stringify(lerIdsEsperados(course)) !== JSON.stringify(ids)
      || ids.some((id) => hash(readJpeg(path.join(output, "capturas", `${id}.jpg`), id)) !== hashes.get(id))
      || validateCatalogOfSite(site, ids) !== siteCatalog || readDestinationState(site).assinatura !== previous.assinatura) {
      throw new Error("fonte ou destino mudou durante a preparação; trabalho concorrente preservado");
    }
    for (const relative of [path.dirname(ASSETS), path.dirname(FILE)]) {
      let current = site;
      for (const part of relative.split(path.sep)) {
        current = path.join(current, part);
        const info = statistics(current);
        if (info && !info.isDirectory()) throw new Error("diretório de destino mudou durante a preparação");
        if (!info) { fs.mkdirSync(current); created.push(current); }
      }
    }
    const photosDestination = path.join(site, ASSETS);
    const manifestDestination = path.join(site, FILE);
    const old = path.join(stage, "capturas-anteriores");
    const oldManifest = path.join(stage, "manifesto-anterior.json");
    let savedPhotos = false; let savedManifest = false;
    let installedPhotos = false; let installedManifest = false;
    let ownerOfPhotos = "";
    const installedFiles = new Map<string, string>();
    const manifestSignature = fileSignature(newManifest);
    const removedPhotos = path.join(stage, "fotos-retiradas");
    const removedManifest = path.join(stage, "manifesto-retirado.json");
    let removedPhotosLocal = false; let removedManifestLocal = false;
    const recovery = () => {
      preserve = true;
      return new Error(`alteração concorrente ou falha de restauração; publicação bloqueada, recupere os arquivos preservados em ${path.basename(stage!)}`);
    };
    const checkPrevious = () => !previous.existe || readArtifactState(
      savedPhotos ? old : photosDestination, savedManifest ? oldManifest : manifestDestination,
    ).assinatura === previous.assinatura;
    const checkInstalled = () => {
      const photosMatch = installedPhotos ? checkDirectory(photosDestination, ownerOfPhotos, installedFiles)
        : previous.existe && !savedPhotos || !statistics(photosDestination);
      const manifestMatches = installedManifest ? fileSignature(manifestDestination) === manifestSignature
        : previous.existe && !savedManifest || !statistics(manifestDestination);
      return photosMatch && manifestMatches;
    };
    try {
      if (previous.existe) {
        fs.renameSync(photosDestination, old); savedPhotos = true;
        fs.renameSync(manifestDestination, oldManifest); savedManifest = true;
        if (!checkPrevious()) throw recovery();
      }
      fs.mkdirSync(photosDestination); installedPhotos = true;
      ownerOfPhotos = identity(statistics(photosDestination));
      for (const id of ids) {
        const name = `${id}.jpg`;
        const signature = fileSignature(path.join(newValues, name));
        fs.linkSync(path.join(newValues, name), path.join(photosDestination, name));
        installedFiles.set(name, signature);
      }
      fs.linkSync(newManifest, manifestDestination); installedManifest = true;
      if (!checkPrevious() || !checkInstalled()) throw recovery();
    } catch {
      if (preserve) throw recovery();
      try {
        if (!checkPrevious() || !checkInstalled()) throw recovery();
        if (installedManifest) {
          fs.renameSync(manifestDestination, removedManifest); removedManifestLocal = true;
          if (fileSignature(removedManifest) !== manifestSignature) throw recovery();
        }
        if (installedPhotos) {
          fs.renameSync(photosDestination, removedPhotos); removedPhotosLocal = true;
          if (!checkDirectory(removedPhotos, ownerOfPhotos, installedFiles)) throw recovery();
        }
        if (!checkPrevious()) throw recovery();
        if (savedPhotos) {
          fs.mkdirSync(photosDestination);
          for (const name of fs.readdirSync(old)) fs.linkSync(path.join(old, name), path.join(photosDestination, name));
        }
        if (savedManifest) fs.linkSync(oldManifest, manifestDestination);
        if (readDestinationState(site).assinatura !== previous.assinatura
          || (removedManifestLocal && fileSignature(removedManifest) !== manifestSignature)
          || (removedPhotosLocal && !checkDirectory(removedPhotos, ownerOfPhotos, installedFiles))) throw recovery();
      } catch {
        throw recovery();
      }
      throw new Error("falha na troca dos arquivos; destino anterior restaurado");
    }
    return { idioma: "es", capturas: ids.length, manifesto: "conteudo/curso/es/capturas.json", assets: "public/curso/capturas/es/" };
  } catch (error) {
    if (error instanceof Error && /restaurad|recupere|mudou durante/.test(error.message)) throw error;
    throw new Error("falha ao preparar a exportação; destino anterior preservado, confira espaço e permissões");
  } finally {
    if (!preserve) {
      try {
        if (stage) fs.rmSync(stage, { recursive: true, force: true });
        for (const directory of created.reverse()) {
          try { fs.rmdirSync(directory); } catch { /* Só remove diretórios criados pela sessão que continuem vazios. */ }
        }
        fs.rmdirSync(lock);
      } catch {
        throw new Error("não foi possível limpar o stage da exportação; confira os artefatos e a reserva antes de publicar");
      }
    }
  }
}
