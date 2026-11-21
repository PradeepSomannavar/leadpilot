import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// Sem parser YAML nas dependências (mesma constatação de
// workflows-tem-permissions.test.ts): recorte por indentação + controle positivo.
function scriptDoImagensOk(): string {
  const linhas = readFileSync(".github/workflows/publish-image.yml", "utf-8").split("\n");
  const job = linhas.findIndex((l) => l === "  imagens-ok:");
  const run = linhas.findIndex((l, i) => i > job && /^\s+run: \|$/.test(l));
  const indent = (linhas[run + 1] ?? "").match(/^\s*/)![0].length;
  const corpo: string[] = [];
  for (const l of linhas.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)![0].length < indent) break;
    corpo.push(l.slice(indent));
  }
  return corpo.join("\n");
}

const DESFECHOS = "success failure skipped cancelled";

function combinacoesAceitas(): string[] {
  const programa = `
for EVENTO in pull_request push; do
 for ALCANCE in sim nao; do
  for PORTAO in ${DESFECHOS}; do
   for BUILD in ${DESFECHOS}; do
    for MANIFESTO in ${DESFECHOS}; do
     for APP in ${DESFECHOS}; do
      for FUNDO in ${DESFECHOS}; do
      export EVENTO ALCANCE PORTAO BUILD MANIFESTO APP FUNDO
      ( eval "$SCRIPT_DO_JOB" ) >/dev/null 2>&1
      rc=$?
      [ $rc -eq 0 ] && echo "$EVENTO $ALCANCE $PORTAO $BUILD $MANIFESTO $APP $FUNDO"
      done
      done
     done
   done
  done
 done
done
true`;
  return execFileSync("bash", ["-c", programa], {
    env: { ...process.env, SCRIPT_DO_JOB: SCRIPT },
    encoding: "utf-8",
  })
    .split("\n")
    .filter(Boolean);
}

const SCRIPT = scriptDoImagensOk();

describe("imagens-ok só aceita o pulo declarado", () => {
  it("controle positivo: o recorte pegou o script que lê os cinco resultados", () => {
    for (const v of ["$PORTAO", "$BUILD", "$MANIFESTO", "$APP", "$FUNDO", "$ALCANCE", "$EVENTO"]) {
      expect(SCRIPT).toContain(v);
    }
  });

  // 4096 subshells: menos de um segundo numa máquina ociosa, e passou de 15 s
  // numa com carga 90. O teto é para a máquina, não para o script.
  it("da matriz inteira de desfechos (4096), passa exatamente o que foi declarado", { timeout: 60_000 }, () => {
    const passam = combinacoesAceitas();
    expect(passam.sort()).toEqual(
      [
        // PR que alcança imagem: os dois `*-sobe` têm de passar.
        "pull_request sim success skipped skipped success success",
        // PR que não alcança: tudo pulado, e SÓ pulado — `failure` não é pulo.
        "pull_request nao success skipped skipped skipped skipped",
        "push sim success success success success success",
        "push nao success success success success success",
      ].sort(),
    );
  });
});
