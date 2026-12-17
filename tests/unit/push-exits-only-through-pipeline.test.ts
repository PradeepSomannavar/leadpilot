import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { sourceFiles, relativePath } from "./helpers/scan-code";

const PIPELINE = "lib/notifications/web_push.ts";
const files = sourceFiles(["app", "lib", "workers", "hooks", "components", "scripts"]).map((a) => ({
  caminho: relativePath(a),
  texto: readFileSync(a, "utf8"),
}));

describe("the push only comes out through the funnel", () => {
  it("the scan saw the funnel (positive control)", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map((a) => a.caminho)).toContain(PIPELINE);
  });

  it("only the funnel matters 'web-push'", () => {
    const importam = files.filter((a) => /from\s+["']web-push["']|require\(\s*["']web-push["']\s*\)/.test(a.texto));
    expect(importam.map((a) => a.caminho)).toEqual([PIPELINE]);
  });

  it("only the funnel calls sendNotification(", () => {
    const call = files.filter((a) => a.texto.includes("sendNotification("));
    expect(call.map((a) => a.caminho)).toEqual([PIPELINE]);
  });

  it("what goes to the push service is the newsroom's output, never the raw payload", () => {
    const pipeline = files.find((a) => a.caminho === PIPELINE)!.texto;
    expect(pipeline).toMatch(/JSON\.stringify\(\s*redactForLockScreen\(/);
    expect(pipeline.match(/JSON\.stringify\(/g)).toHaveLength(1);
  });
});

describe("the local tray only comes out through the delivery funnelNotice", () => {
  const PIPELINE_LOCAL = "lib/notifications/deliver.ts";

  const TEXT_FIXED = "hooks/notifications/useNotificationPermission.ts";

  it("only the local funnel (and the fixed text confirmation) calls emitNotification(", () => {
    const call = files.filter(
      (a) => a.caminho !== "lib/notifications/emit.ts" && !/\.test\.tsx?$/.test(a.caminho) && a.texto.includes("emitNotification("),
    );
    expect(call.map((a) => a.caminho).sort()).toEqual([PIPELINE_LOCAL, TEXT_FIXED].sort());
  });

  it("the local funnel delivers newsroom output to the tray, with no shortcut to skip it", () => {
    const pipeline = files.find((a) => a.caminho === PIPELINE_LOCAL)!.texto;
    expect(pipeline).toMatch(/const bandeja = redactForLockScreen\(/);
    expect(pipeline.match(/emitNotification\(/g)).toHaveLength(1);
    expect(pipeline).toMatch(/title: translate\(bandeja\.title, idioma\)/);
    expect(pipeline).toMatch(
      /body:\s*input\.corpoDoCliente && content === "nome_e_previa"\s*\?\s*bandeja\.body\s*:\s*translate\(bandeja\.body, idioma\)/,
    );
  });
});
