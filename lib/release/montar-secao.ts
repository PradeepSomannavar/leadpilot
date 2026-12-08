import type { Fragment, Section } from "./fragmento";

const HEADING_ATTENTION = "### ⚠️ Requer atenção";

const ORDER: readonly Section[] = ["adicionado", "alterado", "corrigido"];

const TITLE_OF_SECTION: Record<Section, string> = {
  adicionado: "### Adicionado",
  alterado: "### Alterado",
  corrigido: "### Corrigido",
};

function item(f: Fragment): string {
  const [first, ...rest] = f.corpo.split("\n");
  const continuation = rest.map((l) => (l.trim() === "" ? "" : `  ${l}`));
  return [`- **${f.titulo}** ${first ?? ""}`.trimEnd(), ...continuation].join("\n");
}

export interface RenderedSection {
  versao: string;
  texto: string;
}

export function buildSection(
  fragments: readonly Fragment[],
  version: string,
  data: string,
): RenderedSection {
  if (fragments.length === 0) {
    throw new Error("montarSecao sem fragmento: não há seção a escrever");
  }

  const parts: string[] = [`## [${version}] — ${data}`, ""];

  const notices = fragments.filter((f) => f.atencao);
  if (notices.length > 0) {
    parts.push(HEADING_ATTENTION, "");
    for (const f of notices) {
      parts.push(`- **${f.titulo}** ${f.atencao?.split("\n")[0] ?? ""}`.trimEnd());
      const restLocal = (f.atencao ?? "").split("\n").slice(1);
      for (const l of restLocal) parts.push(l.trim() === "" ? "" : `  ${l}`);
    }
    parts.push("");
  }

  for (const section of ORDER) {
    const ofSection = fragments.filter((f) => f.secao === section);
    if (ofSection.length === 0) continue;
    parts.push(TITLE_OF_SECTION[section], "");
    for (const f of ofSection) {
      parts.push(item(f), "");
    }
  }

  return { versao: version, texto: parts.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() };
}

const ANCHOR = /^##\s+\[Não lançado\].*$/m;

export function applyToChangelog(
  raw: string,
  sectionLocal: RenderedSection,
  previous: string,
  compareUrl: (of: string, to: string) => string,
): string {
  if (!ANCHOR.test(raw)) {
    throw new Error("CHANGELOG.md sem `## [Não lançado]`: não sei onde inserir a seção");
  }

  let output = raw.replace(ANCHOR, (anchor) => `${anchor}\n\n${sectionLocal.texto}`);

  const refNew = `[${sectionLocal.versao}]: ${compareUrl(`v${previous}`, `v${sectionLocal.versao}`)}`;
  const refNotReleased = `[Não lançado]: ${compareUrl(`v${sectionLocal.versao}`, "HEAD")}`;

  if (/^\[Não lançado\]:\s+\S+$/m.test(output)) {
    output = output.replace(/^\[Não lançado\]:\s+\S+$/m, () => `${refNotReleased}\n${refNew}`);
  } else {
    output = `${output.trimEnd()}\n\n${refNotReleased}\n${refNew}\n`;
  }

  return output.endsWith("\n") ? output : `${output}\n`;
}
