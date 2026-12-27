import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const YML = readFileSync(".github/workflows/publish-image.yml", "utf-8");

function field(key: "group" | "cancel-in-progress"): string {
  const start = YML.indexOf("\n  build-and-push:\n");
  const block = YML.slice(start, YML.indexOf("\n    steps:", start));
  const m = block.match(new RegExp(`^ {6}${key}: (.+)$`, "m"));
  if (!m?.[1]) throw new Error(`build-and-push.concurrency.${key} não encontrado`);
  return m[1];
}

type Context = {
  event_name: string;
  ref: string;
  workflow: string;
  pr?: number;
  matriz: string;
  arquitetura: string;
  tentativa?: string;
  head?: string;
};

function evaluate(expr: string, c: Context): unknown {
  const js = expr
    .replace(/github\.event\.pull_request\.number/g, "c.pr")
    .replace(/github\.event\.pull_request\.head\.sha/g, "c.head")
    .replace(/github\.run_attempt/g, "(c.tentativa ?? '1')")
    .replace(/github\.event_name/g, "c.event_name")
    .replace(/github\.workflow/g, "c.workflow")
    .replace(/github\.ref\b/g, "c.ref")
    .replace(/matrix\.name/g, "c.matriz")
    .replace(/matrix\.arch/g, "c.arquitetura")
    .replace(/==/g, "===")
    .replace(/!=/g, "!==");
  const format = (template: string, ...args: unknown[]) =>
    template.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]));
  return new Function("c", "format", `return (${js});`)(c, format);
}


function interpolar(template: string, c: Context): string {
  return template.replace(/\$\{\{ (.+?) \}\}/g, (_, e: string) => String(evaluate(e, c)));
}

const WORKFLOW = "Publicar imagem Docker (GHCR)";
const EVENTS = {
  pr: { event_name: "pull_request", ref: "refs/pull/42/merge", workflow: WORKFLOW, pr: 42, matriz: "deskcommcrm", arquitetura: "amd64" },
  main: { event_name: "push", ref: "refs/heads/main", workflow: WORKFLOW, matriz: "deskcommcrm", arquitetura: "amd64" },
  tag: { event_name: "push", ref: "refs/tags/v1.35.0", workflow: WORKFLOW, matriz: "deskcommcrm", arquitetura: "amd64" },
  dispatch: { event_name: "workflow_dispatch", ref: "refs/heads/main", workflow: WORKFLOW, matriz: "deskcommcrm", arquitetura: "amd64" },
} satisfies Record<string, Context>;

describe("publish-image: cancels only what is surpassed", () => {
  const cancels = field("cancel-in-progress");
  const group = field("group");

  it("cancels PR and push from main; never tag or dispatch", () => {
    expect(interpolar(cancels, EVENTS.pr)).toBe("true");
    expect(interpolar(cancels, EVENTS.main)).toBe("true");
    expect(interpolar(cancels, EVENTS.tag)).toBe("false");
    expect(interpolar(cancels, EVENTS.dispatch)).toBe("false");
  });



  it("tag is outside the main group — a tag's group is its own", () => {
    const g = (c: Context) => interpolar(group, c);
    expect(g(EVENTS.tag)).not.toBe(g(EVENTS.main));
    expect(g(EVENTS.tag)).toContain("refs/tags/v1.35.0");
    expect(g({ ...EVENTS.tag, ref: "refs/tags/v1.36.0" })).not.toBe(g(EVENTS.tag));

    expect(g({ ...EVENTS.pr, matriz: "deskcomm-worker" })).not.toBe(g(EVENTS.pr));

    expect(g({ ...EVENTS.main, arquitetura: "arm64" })).not.toBe(g(EVENTS.main));
  });

  it("re-entry into a PR stays in your head's group; the first attempt, in PR", () => {
    const g = (c: Context) => interpolar(group, c);
    const newValue = { ...EVENTS.pr, head: "096b49930aaa" };
    const old = { ...EVENTS.pr, head: "42abeb075bbb" };

    expect(g(newValue)).toBe(g(old));
    expect(g(newValue)).not.toContain("reentrada");

    expect(g({ ...old, tentativa: "2" })).not.toBe(g(newValue));
    expect(g({ ...old, tentativa: "2" })).not.toBe(g({ ...newValue, tentativa: "2" }));
    expect(g({ ...old, tentativa: "2" })).toContain("42abeb075bbb");

    expect(g({ ...newValue, tentativa: "2" })).toBe(g({ ...newValue, tentativa: "3" }));

    expect(g({ ...EVENTS.main, tentativa: "2" })).toBe(g(EVENTS.main));
  });
});
