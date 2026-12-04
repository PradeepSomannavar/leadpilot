import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";


function scriptDoAgregador(): string {
  const rows = readFileSync(".github/workflows/e2e.yml", "utf-8").split("\n");
  const job = rows.findIndex((l) => l === "  e2e:");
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
for HEAD in nao sim; do
for EVENTO in pull_request push; do
 for ALCANCE in sim nao ""; do
  for PORTAO in ${OUTCOMES}; do
   for PARTES in ${OUTCOMES}; do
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
  return execFileSync("bash", ["-c", program], {
    env: { ...process.env, SCRIPT_DO_JOB: SCRIPT, GITHUB_STEP_SUMMARY: "/dev/null" },
    encoding: "utf-8",
  })
    .split("\n")
    .filter(Boolean);
}

describe("e2e only accepts the declared skip", () => {
  it("positive control: clipping picked up the script that reads the four results", () => {
    for (const v of ["$PORTAO", "$ALCANCE", "$PARTES", "$EVENTO", "$HEAD_VELHO"]) {
      expect(SCRIPT).toContain(v);
    }
  });

  it("of the entire matrix of outcomes (192), exactly what was declared", { timeout: 60_000 }, () => {
    expect(combinationsAccepted().sort()).toEqual(
      [

        "nao pull_request sim success success",

        "nao pull_request nao success skipped",


        "nao push sim success success",
        "nao push nao success success",


        "nao pull_request vazio success success",
        "nao push vazio success success",





      ].sort(),
    );
  });
});
