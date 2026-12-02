import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const WORKFLOW = ".github/workflows/publish-image.yml";
const yml = readFileSync(WORKFLOW, "utf8");

function cropJob(text: string, name: string): { antes: string; job: string; depois: string } {
  const rows = text.split("\n");
  const iJobs = rows.findIndex((l) => /^jobs:\s*$/.test(l));
  const i = rows.findIndex((l, n) => n > iJobs && l === `  ${name}:`);
  if (iJobs === -1 || i === -1) return { antes: text, job: "", depois: "" };
  const find = rows.findIndex((l, n) => n > i && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  const end = find === -1 ? rows.length : find;
  return {
    antes: rows.slice(0, i).join("\n"),
    job: rows.slice(i, end).join("\n"),
    depois: rows.slice(end).join("\n"),
  };
}

/** The recipes the `build-and-push` matrix publishes. */
function recipesPublished(text = yml): string[] {
  const { job } = cropJob(text, "build-and-push");
  return [...job.matchAll(/^\s+dockerfile:\s*(\S+)\s*$/gm)].flatMap((m) => (m[1] ? [m[1]] : []));
}

function recipesBuiltInPr(text = yml): string[] {
  const { antes: before, depois: after } = cropJob(text, "build-and-push");
  return [...`${before}\n${after}`.matchAll(/^\s+file:\s*(Dockerfile\S*)\s*$/gm)].flatMap((m) =>
    m[1] ? [m[1]] : [],
  );
}

type Combination = Record<string, string>;

function jobsOfMatriz(text = yml): Combination[] {
  const rows = cropJob(text, "build-and-push").job.split("\n");
  const iMatriz = rows.findIndex((l) => /^ {6}matrix:\s*$/.test(l));
  if (iMatriz === -1) return [];
  const eixos: Record<string, string[]> = {};
  const items: Combination[] = [];
  for (const l of rows.slice(iMatriz + 1)) {
    if (l.trim() === "" || l.trimStart().startsWith("#")) continue;
    if (!/^ {7,}/.test(l)) break;
    const eixo = /^ {8}([a-z_]+):\s*\[(.*)\]\s*$/.exec(l);
    const newItem = /^ {10}- ([a-z_]+):\s*(.+?)\s*$/.exec(l);
    const field = /^ {12}([a-z_]+):\s*(.+?)\s*$/.exec(l);
    if (eixo?.[1] && eixo[2] !== undefined) eixos[eixo[1]] = eixo[2].split(",").map((v) => v.trim());
    else if (newItem?.[1] && newItem[2]) items.push({ [newItem[1]]: newItem[2] });
    else if (field?.[1] && field[2] && items.length > 0) Object.assign(items[items.length - 1] ?? {}, { [field[1]]: field[2] });
  }
  const keys = Object.keys(eixos);
  let combinations: Combination[] = keys.length > 0 ? [{}] : [];
  for (const k of keys) {
    combinations = combinations.flatMap((c) => (eixos[k] ?? []).map((v) => ({ ...c, [k]: v })));
  }
  const originais = combinations.map((c) => ({ ...c }));
  for (const item of items) {
    let fit = false;
    combinations.forEach((c, n) => {
      const original = originais[n] ?? {};
      if (Object.entries(item).every(([k, v]) => !(k in original) || original[k] === v)) {
        Object.assign(c, item);
        fit = true;
      }
    });
    if (!fit) combinations.push({ ...item });
  }
  return combinations;
}

describe("every published image is built on PR", () => {
  it("the instrument finds what it needs to find (vacuity guard)", () => {


    expect(recipesPublished().length).toBeGreaterThanOrEqual(2);
    expect(recipesBuiltInPr().length).toBeGreaterThanOrEqual(2);
    expect(jobsOfMatriz().length).toBeGreaterThanOrEqual(2);
  });

  it("no recipe from the matrix is left without a build in PR", () => {
    const inPr = new Set(recipesBuiltInPr());
    const descobertas = recipesPublished().filter((r) => !inPr.has(r));

    expect(
      descobertas,
      `Estas receitas são PUBLICADAS e nunca construídas em PR: ${descobertas.join(", ")}.\n` +
        `O \`imagens-ok\` fica verde e o defeito só aparece na \`main\`, com a esteira de\n` +
        `publicação travada. Acrescente o build delas a um job que rode em PR\n` +
        `(\`imagem-do-app-sobe\` ou \`imagens-de-fundo-sobem\`) em ${WORKFLOW}.`,
    ).toEqual([]);
  });

  it("the voice agent is launched on both native runners, not just built", () => {
    const background = cropJob(yml, "imagens-de-fundo-sobem").job;
    expect(background).toContain("arch: amd64");
    expect(background).toContain("arch: arm64");
    expect(background).toContain("bash scripts/sonda-voice-agent-na-imagem.sh deskcomm-voice-agent:pr");
  });

  it("each mounted index is checked before promoting stable", () => {
    const join = cropJob(yml, "juntar-manifestos").job;
    const promover = cropJob(yml, "promover-stable").job;
    expect(join).toContain("source hostgator-setup-kit/_manifestos.sh");
    expect(join).toContain('manifesto_tem_plataforma "$tag" linux/amd64');
    expect(join).toContain('manifesto_tem_plataforma "$tag" linux/arm64');
    expect(promover).toContain("juntar-manifestos");
    expect(promover).toContain('manifesto_tem_plataforma "${REGISTRY}/${dono}/${img}:${numero}" linux/arm64');
  });

  it("the matrix generates one job per recipe AND per architecture — no include item swallows the previous one", () => {
    const jobs = jobsOfMatriz();
    const pairs = new Set(jobs.map((j) => `${j.dockerfile ?? "?"} ${j.arch ?? "?"}`));
    const expected = recipesPublished().flatMap((r) => ["amd64", "arm64"].map((a) => `${r} ${a}`));
    expect(
      [...pairs].sort(),
      "A matriz de build-and-push não gera todas as combinações imagem × arquitetura. Declare `name` e\n" +
        "`arch` como eixos e deixe o `include` só completar `dockerfile`/`title` casando pelo `name`.",
    ).toEqual(expected.sort());
    expect(jobs).toHaveLength(expected.length);
  });

  it("the instrument sees the violation when it exists (negative control)", () => {

    const sabotado = yml.replace(
      /(matrix:\s*\n\s*include:\s*\n)/,
      "$1          - name: deskcomm-inventada\n            dockerfile: Dockerfile.inventada\n",
    );
    const inPr = new Set(recipesBuiltInPr(sabotado));
    expect(recipesPublished(sabotado).filter((r) => !inPr.has(r))).toContain("Dockerfile.inventada");
  });

  it("the matrix model sees the #1938 defect (negative control)", () => {

    const sabotado = yml.replace(/^ {8}name: \[[^\n]*\]\n/m, "");
    expect(sabotado).not.toBe(yml);
    const jobs = jobsOfMatriz(sabotado);
    expect(jobs).toHaveLength(2);
    expect(new Set(jobs.map((j) => j.name)).size).toBe(1);
  });
});
