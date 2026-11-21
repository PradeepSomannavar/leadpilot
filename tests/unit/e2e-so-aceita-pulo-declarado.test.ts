import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// Sem parser YAML nas dependências: recorte do PRIMEIRO `run: |` do job `e2e`.
function scriptDoAgregador(): string {
  const linhas = readFileSync(".github/workflows/e2e.yml", "utf-8").split("\n");
  const job = linhas.findIndex((l) => l === "  e2e:");
  const run = linhas.findIndex((l, i) => i > job && /^\s+run: \|$/.test(l));
  const indent = (linhas[run + 1] ?? "").match(/^\s*/)![0].length;
  const corpo: string[] = [];
  for (const l of linhas.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)![0].length < indent) break;
    corpo.push(l.slice(indent));
  }
  return corpo.join("\n");
}

const SCRIPT = scriptDoAgregador();
const DESFECHOS = "success failure skipped cancelled";

function combinacoesAceitas(): string[] {
  const programa = `
for HEAD in nao sim; do
for EVENTO in pull_request push; do
 for ALCANCE in sim nao ""; do
  for PORTAO in ${DESFECHOS}; do
   for PARTES in ${DESFECHOS}; do
    export HEAD_VELHO=$HEAD EVENTO ALCANCE PORTAO PARTES
    ( eval "$SCRIPT_DO_JOB" ) >/dev/null 2>&1
    rc=$?
    [ $rc -eq 0 ] && echo "$HEAD $EVENTO \${ALCANCE:-vazio} $PORTAO $PARTES"
   done
  done
 done
done
done
true`;
  return execFileSync("bash", ["-c", programa], {
    env: { ...process.env, SCRIPT_DO_JOB: SCRIPT, GITHUB_STEP_SUMMARY: "/dev/null" },
    encoding: "utf-8",
  })
    .split("\n")
    .filter(Boolean);
}

describe("e2e só aceita o pulo declarado", () => {
  it("controle positivo: o recorte pegou o script que lê os quatro resultados", () => {
    for (const v of ["$PORTAO", "$ALCANCE", "$PARTES", "$EVENTO", "$HEAD_VELHO"]) {
      expect(SCRIPT).toContain(v);
    }
  });

  it("da matriz inteira de desfechos (192), passa exatamente o que foi declarado", { timeout: 60_000 }, () => {
    expect(combinacoesAceitas().sort()).toEqual(
      [
        // PR que alcança: as partes têm de passar.
        "nao pull_request sim success success",
        // PR que não alcança: partes puladas, e SÓ puladas — `failure` não é pulo.
        "nao pull_request nao success skipped",
        // Fora de PR, a régua de antes: partes `success`, qualquer que seja o
        // output (fora de PR ele é sempre `sim`; `nao` aqui não abre porta).
        "nao push sim success success",
        "nao push nao success success",
        // Saída vazia com o job de alcance `success` não acontece (ele sempre
        // escreve a saída); se acontecer, só passa com as partes MEDIDAS.
        "nao pull_request vazio success success",
        "nao push vazio success success",
        // #2449: run de head superado NÃO passa em combinação nenhuma — nem
        // com partes `success` (mediria outro head, não este) nem com partes
        // `skipped` (o check está num SHA que já não é o head, então o pulo
        // como verde é o defeito). Aqui ele REPROVA com mensagem própria, e é
        // a ausência das linhas `sim ...` nesta lista que mede isso.
      ].sort(),
    );
  });
});
