import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";


function scriptDoAgregador(): string {
  const rows = readFileSync(".github/workflows/ci.yml", "utf-8").split("\n");
  const job = rows.findIndex((l) => l === "  invariants:");
  const run = rows.findIndex((l, i) => i > job && /^\s+run: \|$/.test(l));
  const indent = (rows[run + 1] ?? "").match(/^\s*/)![0].length;
  const body: string[] = [];
  for (const l of rows.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)![0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n");
}

const SCRIPT = scriptDoAgregador();
const OUTCOMES = "success failure skipped cancelled";

function combinationsAccepted(): string[] {
  const program = `
for EVENTO in pull_request push; do
 for PISO in sim nao ""; do
  for PORTAO in ${OUTCOMES}; do
   for MAJORS in ${OUTCOMES}; do
    export EVENTO PISO PORTAO MAJORS
    ( eval "$SCRIPT_DO_JOB" ) >/dev/null 2>&1
    rc=$?
    [ $rc -eq 0 ] && echo "$EVENTO \${PISO:-vazio} $PORTAO $MAJORS"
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

describe("invariants only accepts the reduced matrix where it was declared", () => {
  it("positive control: clipping picked up the script that reads the three results", () => {
    for (const v of ["$PORTAO", "$PISO", "$MAJORS", "$EVENTO"]) expect(SCRIPT).toContain(v);
  });

  it("of the entire matrix of outcomes (96), exactly what was declared", { timeout: 60_000 }, () => {
    expect(combinationsAccepted().sort()).toEqual(
      [

        "pull_request sim success success",
        "pull_request nao success success",


        "pull_request vazio success success",

        "push sim success success",
      ].sort(),
    );
  });
});
