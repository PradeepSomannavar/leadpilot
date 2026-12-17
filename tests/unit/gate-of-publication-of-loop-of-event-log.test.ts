import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  LOOP_LOADED_MARKER,
  _resetLoopReadiness,
  loadLoopDeps,
  eventLogLoopReadiness,
} from "@/lib/event-log/drain-loop";

const ROOT = join(__dirname, "..", "..");
const FLOW = readFileSync(join(ROOT, ".github", "workflows", "publish-image.yml"), "utf8");
const PROBE = readFileSync(join(ROOT, "scripts", "probe-of-event-log-loop.ts"), "utf8");
const JOB_OF_BACKGROUND = "imagens-de-fundo-sobem";


function blockDoJob(name: string): string {
  const start = FLOW.indexOf(`\n  ${name}:`);
  expect(start, `job ${name} não existe em publish-image.yml`).toBeGreaterThan(-1);
  const rest = FLOW.slice(start + 1);
  const end = rest.search(/\n  [a-zA-Z0-9_-]+:\n/);
  return end === -1 ? rest : rest.slice(0, end);
}

describe("the event_log loop readiness signal (#604)", () => {
  it("without the loaded noose, readiness betrays — and does not remain silent", async () => {
    _resetLoopReadiness();
    expect(eventLogLoopReadiness()).toEqual({ carregado: false, motivo: expect.any(String) });

    const notices: string[] = [];
    const errors: string[] = [];
    const log = {
      info: () => {},
      warn: (m: string) => void notices.push(String(m)),
      error: (m: string) => void errors.push(String(m)),
    } as unknown as Parameters<typeof loadLoopDeps>[0];

    const deps = await loadLoopDeps(log);
    const state = eventLogLoopReadiness();

    expect(state.carregado).toBe(deps !== null);
    if (deps === null) {
      expect(state.motivo).toBeTruthy();
      expect(errors.join("\n")).toContain(String(state.motivo));
    } else {
      expect(errors).toHaveLength(0);
    }



  }, 60_000);

  it("the mark that the probe looks for is the SAME one that the loop emits", () => {
    expect(LOOP_LOADED_MARKER).toMatch(/event-log drain: loop loaded/);
    expect(PROBE).toContain("LOOP_LOADED_MARKER");
    expect(PROBE).toContain("loadLoopDeps(");
  });

  it("the worker's `/healthz` publishes the readiness in the THREE branches — 503 of the AI drain, 200 and 503 of the bank", () => {
    const HEALTHZ = readFileSync(join(ROOT, "workers", "agent-worker", "healthz.ts"), "utf8");
    const publications = [
      ...HEALTHZ.matchAll(/event_log_drain:\s*eventLogLoopReadiness\(\)/g),
    ].map((m) => m.index ?? -1);
    expect(publications, "a prontidão tem que aparecer nos três ramos").toHaveLength(3);
    const branchIaStopped = HEALTHZ.indexOf("if (ia_drain.parado)");
    const branchOk = HEALTHZ.indexOf('status: "ok"');
    const branchDatabaseOut = HEALTHZ.indexOf("queue: null");
    expect(branchIaStopped).toBeGreaterThan(-1);
    expect(branchOk).toBeGreaterThan(branchIaStopped);
    expect(branchDatabaseOut).toBeGreaterThan(branchOk);
    expect(publications[0]).toBeGreaterThan(branchIaStopped);
    expect(publications[0]).toBeLessThan(branchOk);
    expect(publications[1]).toBeGreaterThan(branchOk);
    expect(publications[1]).toBeLessThan(branchDatabaseOut);
    expect(publications[2]).toBeGreaterThan(branchDatabaseOut);
  });
});

describe("the background image publishing gate (#604)", () => {
  it("builds the worker AND the scheduler, in the same image that build-and-push publishes", () => {
    const job = blockDoJob(JOB_OF_BACKGROUND);
    expect(job).toContain("Dockerfile.worker");
    expect(job).toContain("Dockerfile.scheduler");
    expect(job).toContain("deskcomm-worker:pr");
    expect(job).toContain("deskcomm-scheduler:pr");
  });

  it("requires the loaded loop and the event-log-drain line in crontab — not just standing container", () => {
    const job = blockDoJob(JOB_OF_BACKGROUND);
    expect(job).toContain("probe-of-event-log-loop.ts");
    expect(job).toContain('"ok":true');
    expect(job).toContain(`grep -Fq '${LOOP_LOADED_MARKER}' || {`);
    expect(job).toContain("event_log_drain");
    expect(job).toContain("/healthz");
    expect(job).toContain("api/v1/cron/event-log-drain");


    expect(job).not.toMatch(/^\s+run: \|\n\s+docker ps -q/m);
  });

  it("enters under the `imagens-ok` facade — without creating a new mandatory check", () => {
    const fachada = blockDoJob("imagens-ok");
    expect(fachada).toMatch(new RegExp(`needs: \\[[^\\]]*${JOB_OF_BACKGROUND}`));
    expect(fachada).toContain("FUNDO: ${{ needs." + JOB_OF_BACKGROUND + ".result }}");
    expect(fachada).toContain('[ "$FUNDO" = "success" ]');

    expect(fachada).toContain("if: always()");
  });

  it("it only jumps in PR that doesn't reach the image: in tag and main it runs", () => {
    const job = blockDoJob(JOB_OF_BACKGROUND);
    expect(job.match(/^\s{4}if:.*$/gm)).toEqual([
      "    if: needs.a-tag-veio-da-main.outputs.imagem == 'sim'",
    ]);
    expect(FLOW).toContain('if [ "${GITHUB_EVENT_NAME}" != "pull_request" ]; then\n            echo "imagem=sim"');
    expect(job).toMatch(/^\s{4}permissions:\n\s{6}contents: read$/m);
  });

  it("the channel `stable` does not go over a worker/scheduler that does not go up", () => {
    const promover = blockDoJob("promover-stable");
    expect(promover).toMatch(new RegExp(`needs: \\[[^\\]]*${JOB_OF_BACKGROUND}`));
    expect(promover).toContain("if: github.event_name == 'push'");
  });
});
