import type { Fragmento } from "./fragmento";
import { montarSecao } from "./montar-secao";
import { extractChangelogRange, extractChangelogSection } from "../system/changelog";

const VERSION_SIMULATED = "9.9.9";

export function tetoDoAgente(agentSh: string): number {
  const m = /git show\s+"?\$\{?LATEST_TAG\}?"?:CHANGELOG\.md[^\n]*head -c (\d+)/.exec(agentSh);
  if (!m) {
    throw new Error(
      "não achei o corte do CHANGELOG em agent.sh — se o mecanismo mudou, esta medição precisa " +
        "acompanhar em vez de ser apagada: o contrato de tamanho continua existindo.",
    );
  }
  return Number(m[1]);
}

export function rotuloDeParadaDoAgente(agentSh: string): (version: string) => string {
  const m = /awk -v cur="([^"]*)"/.exec(agentSh);
  if (!m?.[1]?.includes("${CURRENT#v}")) {
    throw new Error(
      "não achei o `-v cur=` do awk em agent.sh — se o corte deixou de parar no cabeçalho da " +
        "versão instalada, esta medição precisa acompanhar em vez de ser apagada.",
    );
  }
  return (versionLocal: string) => m[1]!.replace("${CURRENT#v}", versionLocal);
}

interface Section {
  versao: string | null;
  texto: string;
}

function sliceLocal(raw: string): { cabecalho: string; secoes: Section[] } {
  const rows = raw.split("\n");
  const cuts: number[] = [];
  rows.forEach((row, i) => {
    if (/^##\s+\[/.test(row)) cuts.push(i);
  });
  if (cuts.length === 0) throw new Error("nenhuma seção `## [...]` no CHANGELOG.md");

  const header = rows.slice(0, cuts[0]!).join("\n") + "\n";
  const sections: Section[] = cuts.map((start, i) => {
    const end = cuts[i + 1] ?? rows.length;
    const m = /^##\s+\[([^\]]+)\]/.exec(rows[start]!);
    const label = m?.[1] ?? "";
    return {
      versao: /^\d+\.\d+\.\d+$/.test(label) ? label : null,
      texto: rows.slice(start, end).join("\n") + (end < rows.length ? "\n" : ""),
    };
  });
  return { cabecalho: header, secoes: sections };
}

function asStaysInTag(raw: string, versionFuture: string): string {
  const { cabecalho: headerLocal, secoes: sectionsLocal } = sliceLocal(raw);
  const notReleased = sectionsLocal.find((s) => s.versao === null);
  const numbered = sectionsLocal.filter((s) => s.versao !== null);
  const body = notReleased ? notReleased.texto.split("\n").slice(1).join("\n").replace(/^\n+/, "") : "";
  return (
    headerLocal +
    "## [Não lançado]\n\n" +
    `## [${versionFuture}] — 2099-01-01\n\n` +
    body +
    numbered.map((s) => s.texto).join("")
  );
}

function withSectionAssembled(raw: string, fragments: readonly Fragmento[]): string {
  const { cabecalho: headerLocal2, secoes: sectionsLocal2 } = sliceLocal(raw);
  const numberedLocal = sectionsLocal2.filter((s) => s.versao !== null);
  return (
    headerLocal2 +
    "## [Não lançado]\n\n" +
    montarSecao(fragments, VERSION_SIMULATED, "2099-01-01").texto +
    "\n\n" +
    numberedLocal.map((s) => s.texto).join("")
  );
}

function asArrivesInVps(text: string, limit: number): string {
  return Buffer.from(text, "utf8").subarray(0, limit).toString("utf8");
}

function versionNext(textLocal: string, versionLocal2: string): string | null {
  const { secoes: sectionsLocal3 } = sliceLocal(textLocal);
  const i = sectionsLocal3.findIndex((s) => s.versao === versionLocal2);
  if (i === -1) return null;
  return sectionsLocal3[i + 1]?.versao ?? null;
}

function asTheAgentEmits(tagged: string, installed: string, limitLocal: number, agentSh: string): string {
  const stopped = rotuloDeParadaDoAgente(agentSh)(installed);
  const output: string[] = [];
  for (const rowLocal of tagged.split("\n")) {
    output.push(rowLocal);
    if (rowLocal.startsWith(stopped)) break;
  }
  return Buffer.from(output.join("\n") + "\n", "utf8").subarray(0, limitLocal).toString("utf8");
}

function endOfSection(textLocal2: string, versionLocal3: string): number {
  const { cabecalho: headerLocal3, secoes: sectionsLocal4 } = sliceLocal(textLocal2);
  let offset = Buffer.byteLength(headerLocal3, "utf8");
  for (const s of sectionsLocal4) {
    const size = Buffer.byteLength(s.texto, "utf8");
    if (s.versao === versionLocal3) return offset + size;
    offset += size;
  }
  throw new Error(`seção [${versionLocal3}] não encontrada`);
}

export interface Candidata {
  nome: string;
  versao: string;
  texto: string;
  conserto: string;
}

export function candidatasDoPr(raw: string): Candidata[] {
  const candidates: Candidata[] = [];
  const { secoes: sectionsLocal5 } = sliceLocal(raw);

  const moreNew = sectionsLocal5.find((s) => s.versao !== null);
  if (moreNew) {
    candidates.push({
      nome: `a seção numerada mais nova [${moreNew.versao}]`,
      versao: moreNew.versao!,
      texto: raw,
      conserto:
        "Se a tag desta versão ainda NÃO foi cortada, enxugue a seção. Se já foi, o texto " +
        "congelou na tag e o conserto é uma versão nova — editar aqui não alcança quem já leu.",
    });
  }

  const notReleasedLocal = sectionsLocal5.find((s) => s.versao === null);
  const hasContent =
    notReleasedLocal !== undefined && notReleasedLocal.texto.split("\n").slice(1).join("").trim().length > 0;
  if (hasContent) {
    candidates.push({
      nome: "o [Não lançado], como ele sairá na PRÓXIMA release",
      versao: VERSION_SIMULATED,
      texto: asStaysInTag(raw, VERSION_SIMULATED),
      conserto: "Enxugue os itens de [Não lançado].",
    });
  }

  return candidates;
}

export function candidataDoAcervo(raw: string, fragmentsLocal: readonly Fragmento[]): Candidata | null {
  if (fragmentsLocal.length === 0) return null;
  return {
    nome: `a seção que os ${fragmentsLocal.length} fragmento(s) de .changes/ vão produzir`,
    versao: VERSION_SIMULATED,
    texto: withSectionAssembled(raw, fragmentsLocal),
    conserto:
      "O acervo é dívida da casa, não do PR: o conserto é CORTAR RELEASE (`pnpm release:cortar`), " +
      "que consome os fragmentos. Enxugar fragmento de terceiro é trabalho de quem não o escreveu.",
  };
}

export interface Medida {
  nome: string;
  conserto: string;
  /** O `head -c` do `agent.sh`. */
  teto: number;
  fim: number;
  folga: number;
  tamanhoDaSecao: number;
  cabe: boolean;
  completa: boolean | null;
  avisoSobrevive: boolean | null;
}

export function medir(candidate: Candidata, agentSh: string): Medida {
  const { nome: name, conserto: fix, versao: versionLocal4, texto: textLocal3 } = candidate;
  const limitLocal2 = tetoDoAgente(agentSh);
  const endLocal = endOfSection(textLocal3, versionLocal4);

  const { secoes: sectionsLocal6 } = sliceLocal(textLocal3);
  const section = sectionsLocal6.find((s) => s.versao === versionLocal4);
  const sizeOfSection = Buffer.byteLength(section?.texto ?? "", "utf8");

  const installedLocal = versionNext(textLocal3, versionLocal4);
  const complete =
    installedLocal === null
      ? null
      : extractChangelogRange(asTheAgentEmits(textLocal3, installedLocal, limitLocal2, agentSh), versionLocal4, installedLocal)
          .completa;

  const whole = extractChangelogSection(textLocal3, versionLocal4);
  if (whole === null) throw new Error(`a seção [${versionLocal4}] não foi extraída do arquivo completo`);
  const noticeSurvives =
    whole.requiresAttention === null
      ? null
      : extractChangelogSection(asArrivesInVps(textLocal3, limitLocal2), versionLocal4)?.requiresAttention != null;

  return {
    nome: name,
    conserto: fix,
    teto: limitLocal2,
    fim: endLocal,
    folga: limitLocal2 - endLocal,
    tamanhoDaSecao: sizeOfSection,
    cabe: endLocal <= limitLocal2,
    completa: complete,
    avisoSobrevive: noticeSurvives,
  };
}

export interface VereditoDoAcervo {
  reprova: boolean;
  avisa: boolean;
}

export function vereditoDoAcervo(m: Medida): VereditoDoAcervo {
  const rejects = !m.cabe || m.completa === false || m.avisoSobrevive === false;
  return { reprova: rejects, avisa: !rejects && m.folga < m.tamanhoDaSecao };
}
