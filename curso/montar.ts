import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { GRUPO_NO_RODAPE, NAV_CATALOG, NAV_GROUPS } from "../lib/navigation/catalogo";
import { Modulo, chaveDoPasso } from "./licao";
import { Nicho, validarJornadas } from "./jornada";
import { menuDoAdmin } from "./menu-do-admin";
import { pastaDaSaida } from "./configuracao";

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const OUTPUT = pastaDaSaida();
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

const onlyThese = process.argv.slice(2);
function screenOrder(href: string): number {
  const i = NAV_CATALOG.findIndex((d) => d.href === href);
  return i >= 0 ? i : NAV_CATALOG.length + menuDoAdmin().findIndex((d) => d.href === href);
}
const allModules = readdirSync(path.join(ROOT, "licoes"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => Modulo.parse(JSON.parse(read(path.join("licoes", f)))))
  .sort((a, b) => screenOrder(a.tela) - screenOrder(b.tela));

const modules = allModules.filter((m) => onlyThese.length === 0 || onlyThese.includes(m.id));

const ADMIN = menuDoAdmin();
const screens = new Set<string>([...NAV_CATALOG.map((d) => d.href), ...ADMIN.map((i) => i.href)]);
for (const m of modules) {
  if (!screens.has(m.tela))
    throw new Error(`módulo ${m.id}: a tela ${m.tela} não existe no catálogo nem no menu do Admin`);
}

const captureFile = path.join(OUTPUT, "capturas.json");
if (!existsSync(captureFile))
  throw new Error("falta curso/saida/capturas.json — rode curso/capturar.ts antes");
const {
  largura: width,
  altura: height,
  capturas: manifest,
  falhas: failures = [],
} = JSON.parse(readFileSync(captureFile, "utf8"));

const failedModules = modules
  .filter((m) => {
    const keys = new Set(m.licoes.flatMap((l) => l.passos.map((p) => chaveDoPasso(m.id, l.id, p.id))));
    return failures.some((failure: string) => keys.has(failure)
      || failure.startsWith(`${m.id}/`) || failure.startsWith(`${m.id}:`));
  })
  .map((m) => m.id);
if (failedModules.length) {
  throw new Error(
    `capturas com falha nos módulos selecionados: ${failedModules.join(", ")} — capture novamente antes de montar`,
  );
}

const journeysDirectory = path.join(ROOT, "demonstracoes");
const allNiches = existsSync(journeysDirectory)
  ? readdirSync(journeysDirectory)
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => Nicho.parse(JSON.parse(readFileSync(path.join(journeysDirectory, f), "utf8"))))
  : [];
const niches = allNiches
  .map((n) => ({
    ...n,
    jornadas: n.jornadas.filter((j) =>
      j.montagem.every((ref) => modules.some((m) => m.id === ref.modulo)),
    ),
  }))
  .filter((n) => n.jornadas.length > 0);
validarJornadas(onlyThese.length === 0 ? allNiches : niches, allModules, manifest);
const pendingScenes = niches.flatMap((n) =>
  n.jornadas.flatMap((j) =>
    j.cenas.filter((c) => failures.includes(c.captura)).map((c) => c.captura),
  ),
);
if (pendingScenes.length) {
  throw new Error(
    `capturas pendentes nas jornadas publicadas: ${pendingScenes.join(", ")} — recapture antes de montar`,
  );
}
const referenced = new Set([
  ...modules.flatMap((m) =>
    m.licoes.flatMap((l) => l.passos.map((p) => chaveDoPasso(m.id, l.id, p.id))),
  ),
  ...niches.flatMap((n) => n.jornadas.flatMap((j) => j.cenas.map((c) => c.captura))),
]);
const captures = Object.fromEntries(
  [...referenced].filter((key) => manifest[key]).map((key) => [key, manifest[key]]),
);
for (const [key, capture] of Object.entries(captures)) {
  const photo = (capture as { foto?: unknown }).foto;
  if (
    typeof photo !== "string" ||
    !/^(?:fotos|capturas)\/[a-zA-Z0-9_./-]+\.(png|webp|jpe?g)$/.test(photo) ||
    photo.split("/").includes("..") ||
    !existsSync(path.join(OUTPUT, photo))
  ) {
    throw new Error(`foto ausente ou inválida: ${key}`);
  }
}

const missing = modules.flatMap((m) =>
  m.licoes.flatMap((l) =>
    l.passos.map((p) => chaveDoPasso(m.id, l.id, p.id)).filter((k) => !captures[k]),
  ),
);
if (missing.length)
  throw new Error(`passos sem foto (o capturar falhou neles?): ${missing.join(", ")}`);

type MenuItem = { href: string; rotulo: string; descricao: string; modulo: string | null };
const menu: Array<{ grupo: string; itens: MenuItem[] }> = NAV_GROUPS.map((g) => ({
  grupo: g.id === GRUPO_NO_RODAPE && g.hub ? g.hub.label : g.label,
  itens: NAV_CATALOG.filter(
    (d) =>
      d.group === g.id && (("sidebar" in d && d.sidebar) || modules.some((m) => m.tela === d.href)),
  ).map((d) => ({
    href: d.href,
    rotulo: d.label,
    descricao: d.description,
    modulo: modules.find((m) => m.tela === d.href)?.id ?? null,
  })),
})).filter((g) => g.itens.length);
if (modules.some((m) => m.tela.startsWith("/admin/"))) {
  menu.push({
    grupo: "Platform admin",
    itens: ADMIN.map((i) => {
      const mod = modules.find((m) => m.tela === i.href);
      return {
        href: i.href,
        rotulo: i.rotulo,
        descricao: mod?.resumo ?? "",
        modulo: mod?.id ?? null,
      };
    }),
  });
}

const version = (() => {
  if (process.env.CURSO_VERSAO_FOTOS) return process.env.CURSO_VERSAO_FOTOS.replace(/^v/, "");
  const versions = [
    ...new Set(
      (Object.values(captures) as Array<{ versao?: string }>).map((c) => c.versao).filter(Boolean),
    ),
  ];
  if (versions.length) return versions.join(" / ");
  try {
    return execFileSync("git", ["describe", "--tags", "--abbrev=0"], {
      cwd: ROOT,
      encoding: "utf8",
    })
      .trim()
      .replace(/^v/, "");
  } catch {
    return "desconhecida";
  }
})();

const BASE = process.env.CURSO_BASE ?? "";
if (BASE && !/^\/.*\/$/.test(BASE))
  throw new Error(`CURSO_BASE precisa começar e terminar com "/" (veio "${BASE}")`);
for (const c of Object.values(captures) as Array<{ foto: string }>) c.foto = BASE + c.foto;

const data = {
  versao: version,
  gerado: process.env.CURSO_DATA_FOTOS ?? new Date().toISOString().slice(0, 10),
  datas_das_fotos: [
    ...new Set(
      (Object.values(captures) as Array<{ capturado_em?: string }>)
        .map((c) => c.capturado_em?.slice(0, 10))
        .filter(Boolean),
    ),
  ].sort(),
  largura: width,
  altura: height,
  modulos: modules,
  nichos: niches,
  capturas: captures,
  menu,
};

const json = JSON.stringify(data).replace(/</g, "\\u003c");
const html = read("site/pagina.html")
  .replace("/*ESTILO*/", () => read("site/estilo.css") + "\n" + read("site/demonstracoes.css"))
  .replace("/*DADOS*/", () => json)
  .replace("/*APP*/", () => read("site/demonstracoes.js") + "\n" + read("site/app.js"));
const DOCUMENT = `<!doctype html>
<html lang="pt-BR">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="description" content="Curso em imagens do DeskComm: cada tela do sistema com fotos reais, setas e um simulador para treinar.">
`;
writeFileSync(path.join(OUTPUT, "index.html"), BASE ? DOCUMENT + html : html);
console.info(
  `${path.relative(process.cwd(), path.join(OUTPUT, "index.html"))} — ${modules.length} módulo(s), ${Object.keys(captures).length} fotos, versão ${version}`,
);
