import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** Subpastas reais de `evidence/` — o discriminador do caminho relativo. */
const SUBPASTAS = new Set(
  fs
    .readdirSync(path.join(RAIZ, "evidence"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name),
);

/** Tudo que o git ENTREGA — não o que o disco tem. */
function versionados(padrao: string): string[] {
  // NUL conserva nomes reais com acentos, espaços ou quebra de linha. Sem -z,
  // core.quotepath pode devolver aspas/escapes que não são caminhos do disco.
  return execFileSync("git", ["ls-files", "-z", "--", padrao], { cwd: RAIZ, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

const EXT = /\.(?:png|jpe?g|gif|webp|webm|svg)$/i;

function semCodigo(texto: string): string {
  return texto.replace(/```[\s\S]*?```/g, "");
}

function referenciasBrutas(texto: string): string[] {
  const limpo = semCodigo(texto);
  const achados: string[] = [];
  // Sintaxe de link/imagem: a intenção de CITAR é explícita, então vale para
  // qualquer caminho.
  for (const m of limpo.matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)) achados.push(m[1]!);

  for (const m of limpo.matchAll(/`([^`\n]+)`/g)) {
    const r = m[1]!;
    if (r.startsWith("evidence/") || !r.includes("/") || SUBPASTAS.has(r.split("/")[0]!))
      achados.push(r);
  }
  return achados.filter(
    (r) =>
      EXT.test(r) &&
      !r.includes("://") &&
      !/[<>*?{}]/.test(r) &&
      !/(^|\/)\.[a-z0-9]+$/i.test(r),
  );
}

const DOCS = versionados("*.md").filter(
  (d) => referenciasBrutas(fs.readFileSync(path.join(RAIZ, d), "utf8")).length > 0,
);


const LEGADO = new Set([
  "docs/handoffs/HANDOFF-inbox-multimodal.md",
  "docs/handoffs/HANDOFF-operacao-visivel.md",
  "docs/handoffs/HANDOFF.md",
  "docs/superpowers/plans/2026-07-21-onda0-fundacao-midia.md",
  "docs/superpowers/plans/2026-07-24-harness-fase2-skills.md",
  "loop/checkpoints/G2-report.md",
  "loop/checkpoints/G4-report.md",
  "loop/checkpoints/G5-report.md",
]);

function refsNormalizadas(doc: string): string[] {
  const texto = fs.readFileSync(path.join(RAIZ, doc), "utf8");
  const dir = path.posix.dirname(doc);
  const refs = referenciasBrutas(texto);
  return [
    ...new Set(
      refs.map((ref) => {
        const limpa = ref.replace(/^\.\//, "");
        const base = dir === "." || dir === "docs/handoffs" ? "evidence" : dir;
        // Sem diretório → resolve contra a pasta do documento.
        if (!limpa.includes("/")) return path.posix.join(base, limpa);
        if (SUBPASTAS.has(limpa.split("/")[0]!)) return path.posix.join("evidence", limpa);
        // Caminho próprio (fora de evidence/): respeita como está.
        return limpa;
      }),
    ),
  ];
}

describe("evidência citada", () => {
  it("a quarentena não guarda documento que saiu da cobertura", () => {
    const fantasmas = [...LEGADO].filter((d) => !DOCS.includes(d));
    expect(
      fantasmas,
      `estes estão em LEGADO e não são mais alcançados pelo teste — REMOVA-OS:\n` +
        fantasmas.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("nenhuma imagem versionada fica sem documento que a justifique", () => {
    const citadas = new Set(DOCS.flatMap((d) => refsNormalizadas(d)));
    const orfas = versionados("evidence/")
      .filter((f) => EXT.test(f))
      .filter((f) => !citadas.has(f));
    expect(
      orfas,
      "estas imagens estão versionadas e nenhum documento as cita — ou cite, ou não versione:\n" +
        orfas.map((o) => `  ${o}`).join("\n"),
    ).toEqual([]);
  });

  it("a descoberta de documentos não pode vir vazia", () => {
    // Sem esta guarda, um erro no `git ls-files` ou no filtro faria a suíte
    // inteira passar sem verificar nada — verde vácuo no nível do arquivo.
    expect(DOCS.length, "nenhum documento versionado citando imagem foi encontrado").toBeGreaterThan(
      0,
    );
  });

  for (const doc of DOCS) {
    it(`${doc} não cita imagem fora do versionamento`, () => {
      const caminho = path.join(RAIZ, doc);
      expect(fs.existsSync(caminho), `${doc} está em git ls-files e não existe no disco`).toBe(true);

      const entregues = new Set(versionados("."));
      const mortas = refsNormalizadas(doc).filter((ref) => !entregues.has(ref));

      if (LEGADO.has(doc)) {
        // Quarentena auto-limpante: se este documento ficou limpo, ele PRECISA
        // sair da lista — senão a exceção sobrevive ao motivo que a criou.
        expect(
          mortas.length,
          `${doc} está em LEGADO e já não tem referência morta — REMOVA-O da lista`,
        ).toBeGreaterThan(0);
        return;
      }

      expect(
        mortas,
        `${doc} aponta para arquivo que não está em git ls-files — quem clonar acha o vazio:\n` +
          mortas.map((m) => `  ${m}`).join("\n"),
      ).toEqual([]);
    });
  }
});
