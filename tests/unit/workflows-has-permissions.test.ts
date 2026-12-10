import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), ".github/workflows");

const WRITE_JUSTIFICADA: Record<string, string> = {
  "publish-image.yml::packages: write":
    "publica a imagem do app no GHCR — é o artefato que o self-hoster instala",
  "vigia-de-colisao.yml::pull-requests: write":
    "comenta e rotula o PR cujo número de migration foi tomado depois de ele ficar verde; " +
    "é o mínimo que escreve (um comentário editado por PR + o rótulo), o workflow não roda " +
    "código de PR nenhum e não dispara CI — ver scripts/vigia-migration-collision.ts",
  "acolhida.yml::pull-requests: write":
    "comenta a acolhida no PR de fork; é o ÚNICO escopo do workflow (o bloco zera o resto), " +
    "e o job não faz checkout nem usa action nenhuma — ver tests/unit/acolhida-not-rings-in-fork.test.ts",
};

interface Workflow {
  arquivo: string;
  linhas: string[];

  temPermissionsNoTopo: boolean;
  jobs: { nome: string; linha: number; temPermissions: boolean }[];
}

function readWorkflows(): Workflow[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .map((file) => {
      const rows = readFileSync(join(DIR, file), "utf8").split("\n");


      const efetivas = rows.map((l) => (l.trimStart().startsWith("#") ? "" : l));

      const hasPermissionsInTop = efetivas.some((l) => /^permissions:/.test(l));

      const jobs: Workflow["jobs"] = [];
      const iJobs = efetivas.findIndex((l) => /^jobs:\s*$/.test(l));
      if (iJobs !== -1) {
        for (let i = iJobs + 1; i < efetivas.length; i++) {
          const l = efetivas[i]!;
          if (/^\S/.test(l)) break;
          const m = l.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
          if (!m) continue;

          let end = efetivas.length;
          for (let j = i + 1; j < efetivas.length; j++) {
            if (/^\S/.test(efetivas[j]!) || /^ {2}[A-Za-z0-9_-]+:\s*$/.test(efetivas[j]!)) {
              end = j;
              break;
            }
          }
          jobs.push({
            nome: m[1]!,
            linha: i + 1,
            temPermissions: efetivas.slice(i + 1, end).some((x) => /^ {4}permissions:/.test(x)),
          });
        }
      }
      return { arquivo: file, linhas: rows, temPermissionsNoTopo: hasPermissionsInTop, jobs };
    });
}

describe("workflows declare GITHUB_TOKEN privilege", () => {
  it("the instrument is alive: it reads the workflows and sees the jobs", () => {
    const ws = readWorkflows();
    expect(ws.length, "workflows lidos em .github/workflows").toBeGreaterThanOrEqual(4);
    const totalJobs = ws.reduce((n, w) => n + w.jobs.length, 0);
    expect(totalJobs, "jobs encontrados no total").toBeGreaterThanOrEqual(5);
  });

  it("every job has permissions — on the job or at the top of the workflow", () => {
    const withoutStores = readWorkflows()
      .flatMap((w) =>
        w.jobs
          .filter((j) => !j.temPermissions && !w.temPermissionsNoTopo)
          .map((j) => `${w.arquivo}:${j.linha} (job "${j.nome}")`),
      )
      .sort();



    expect(withoutStores, "job sem permissions: o token herda o default do REPOSITÓRIO").toEqual([]);
  });

  it("scope of writing only exists with justification written here", () => {
    const notJustificados = readWorkflows()
      .flatMap((w) =>
        w.linhas
          .filter((l) => !l.trimStart().startsWith("#"))
          .map((l) => l.match(/^\s+([a-z-]+:\s*write(?:-all)?)\s*$/))
          .filter((m): m is RegExpMatchArray => m !== null)
          .map((m) => `${w.arquivo}::${m[1]!.replace(/\s+/g, " ")}`),
      )
      .filter((key) => !(key in WRITE_JUSTIFICADA))
      .sort();

    expect(
      notJustificados,
      "escopo de escrita novo: acrescente a ESCRITA_JUSTIFICADA com a razão, ou tire o privilégio",
    ).toEqual([]);
  });
});
