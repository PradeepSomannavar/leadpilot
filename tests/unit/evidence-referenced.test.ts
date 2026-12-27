import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/** Real subfolders of `evidence/` — the relative-path discriminator. */
const SUBPASTAS = new Set(
  fs
    .readdirSync(path.join(ROOT, "evidence"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name),
);


function versionados(pattern: string): string[] {


  return execFileSync("git", ["ls-files", "-z", "--", pattern], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

const EXT = /\.(?:png|jpe?g|gif|webp|webm|svg)$/i;

function withoutCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "");
}

function referencesRaw(text: string): string[] {
  const limpo = withoutCode(text);
  const achados: string[] = [];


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
  (d) => referencesRaw(fs.readFileSync(path.join(ROOT, d), "utf8")).length > 0,
);


const LEGACY = new Set([
  "docs/handoffs/HANDOFF-inbox-multimodal.md",
  "docs/handoffs/HANDOFF-visible-operations.md",
  "docs/handoffs/HANDOFF.md",
  "docs/superpowers/plans/2026-07-21-onda0-fundacao-media.md",
  "docs/superpowers/plans/2026-07-24-harness-phase2-skills.md",
  "loop/checkpoints/G2-report.md",
  "loop/checkpoints/G4-report.md",
  "loop/checkpoints/G5-report.md",
]);

function refsStandardized(doc: string): string[] {
  const text = fs.readFileSync(path.join(ROOT, doc), "utf8");
  const dir = path.posix.dirname(doc);
  const refs = referencesRaw(text);
  return [
    ...new Set(
      refs.map((ref) => {
        const cleans = ref.replace(/^\.\//, "");
        const base = dir === "." || dir === "docs/handoffs" ? "evidence" : dir;

        if (!cleans.includes("/")) return path.posix.join(base, cleans);
        if (SUBPASTAS.has(cleans.split("/")[0]!)) return path.posix.join("evidence", cleans);

        return cleans;
      }),
    ),
  ];
}

describe("cited evidence", () => {
  it("the quarantine does not keep documents that left the coverage", () => {
    const fantasmas = [...LEGACY].filter((d) => !DOCS.includes(d));
    expect(
      fantasmas,
      `estes estão em LEGADO e não são mais alcançados pelo teste — REMOVA-OS:\n` +
        fantasmas.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("No versioned image is left without documentation justifying it", () => {
    const citadas = new Set(DOCS.flatMap((d) => refsStandardized(d)));
    const orfas = versionados("evidence/")
      .filter((f) => EXT.test(f))
      .filter((f) => !citadas.has(f));
    expect(
      orfas,
      "estas imagens estão versionadas e nenhum documento as cita — ou cite, ou não versione:\n" +
        orfas.map((o) => `  ${o}`).join("\n"),
    ).toEqual([]);
  });

  it("document discovery cannot come empty", () => {


    expect(DOCS.length, "nenhum documento versionado citando imagem foi encontrado").toBeGreaterThan(
      0,
    );
  });

  for (const doc of DOCS) {
    it(`${doc} does not cite image outside of versioning`, () => {
      const pathLocal = path.join(ROOT, doc);
      expect(fs.existsSync(pathLocal), `${doc} está em git ls-files e não existe no disco`).toBe(true);

      const delivered = new Set(versionados("."));
      const mortas = refsStandardized(doc).filter((ref) => !delivered.has(ref));

      if (LEGACY.has(doc)) {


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
