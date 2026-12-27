import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";



function scriptDoImagesOk(): string {
  const rows = readFileSync(".github/workflows/publish-image.yml", "utf-8").split("\n");
  const job = rows.findIndex((l) => l === "  imagens-ok:");
  const run = rows.findIndex((l, i) => i > job && /^\s+run: \|$/.test(l));
  const indent = (rows[run + 1] ?? "").match(/^\s*/)![0].length;
  const body: string[] = [];
  for (const l of rows.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)![0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n");
}

const OUTCOMES = "success failure skipped cancelled";

function combinationsAccepted(): string[] {
  const program = `
for EVENTO in pull_request push; do
 for ALCANCE in sim nao; do
  for PORTAO in ${OUTCOMES}; do
   for BUILD in ${OUTCOMES}; do
    for MANIFESTO in ${OUTCOMES}; do
     for APP in ${OUTCOMES}; do
      for FUNDO in ${OUTCOMES}; do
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
  return execFileSync("bash", ["-c", program], {
    env: { ...process.env, SCRIPT_DO_JOB: SCRIPT },
    encoding: "utf-8",
  })
    .split("\n")
    .filter(Boolean);
}

const SCRIPT = scriptDoImagesOk();

describe("images-ok only accepts the declared jump", () => {
  it("positive control: clipping picked up the script that reads the five results", () => {
    for (const v of ["$PORTAO", "$BUILD", "$MANIFESTO", "$APP", "$FUNDO", "$ALCANCE", "$EVENTO"]) {
      expect(SCRIPT).toContain(v);
    }
  });



  it("of the entire matrix of outcomes (4096), exactly what was declared", { timeout: 60_000 }, () => {
    const pass = combinationsAccepted();
    expect(pass.sort()).toEqual(
      [

        "pull_request sim success skipped skipped success success",

        "pull_request nao success skipped skipped skipped skipped",
        "push sim success success success success success",
        "push nao success success success success success",
      ].sort(),
    );
  });
});
