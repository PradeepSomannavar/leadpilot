import { describe, expect, it } from "vitest";

import { blocosVisiveis } from "@/lib/ajuda/hub";
import type { Role } from "@/lib/auth/types";
import { combinarInterfaces, destinosDaInterface } from "@/lib/navigation/interface";

const basicos = ["/app/inbox", "/app/kanban", "/app/contacts"];
const team = "/app/team";
const cases = "/app/ai/cases";
const montagem = ["/app/ai/agents", "/app/ai/knowledge/sources"];
const stages = "/app/settings/tenant/pipelines";
const connections = "/app/connections";
const installation = "/app/settings/atualizacao";

function blocks(role: Role, settings?: unknown, platform = false, support = false) {
  return blocosVisiveis(
    platform,
    destinosDaInterface(settings, platform && !support, role, [], []),
  );
}
function hrefs(value: ReturnType<typeof blocosVisiveis>) {
  return value.flatMap((block) => block.itens.map((item) => item.href)).sort();
}

describe("Help respects the same interface as the menu", () => {
  it.each([
    ["viewer", [...basicos, team]],
    ["agent", [...basicos, team, cases]],
    ["manager", [...basicos, team, cases, ...montagem, stages]],
    ["admin", [...basicos, team, cases, ...montagem, stages, connections]],
  ] as const)("%s receives only the shortcuts allowed by the catalog", (role, expected) => {
    expect(hrefs(blocks(role))).toEqual([...expected].sort());
  });

  it("the choice of company and relationship continues to be an intersection", () => {
    const settings = combinarInterfaces(
      { preset: "completa", destinos: ["/app/ajuda", "/app/inbox", "/app/contacts"] },
      { preset: "completa", destinos: ["/app/ajuda", "/app/inbox", "/app/kanban"] },
    );
    expect(hrefs(blocks("agent", settings))).toEqual(["/app/inbox"]);
  });

  it("an explicit choice does not reopen the hidden configuration for the manager", () => {
    expect(hrefs(blocks("manager", {
      preset: "completa", destinos: ["/app/ajuda", "/app/contacts"],
    }))).toEqual(["/app/contacts"]);
  });

  it("a selection without Help shortcuts is legitimate empty, no empty block", () => {
    expect(blocks("viewer", { preset: "completa", destinos: ["/app/ajuda"] })).toEqual([]);
  });

  it("the AI block disappears when none of its targets are visible", () => {
    expect(blocks("viewer").map((block) => block.titulo)).toEqual([
      "Start using", "Your company",
    ]);
  });

  it("tenant admin does not get installation port", () => {
    expect(hrefs(blocks("admin"))).not.toContain(installation);
  });

  it("the installation port preserves the platform's own gate", () => {
    expect(hrefs(blocks("viewer", undefined, true))).toContain(installation);
  });

  it("support uses the link role for shortcuts and keeps the existing installation reading", () => {
    expect(hrefs(blocks("viewer", undefined, true, true))).toEqual([
      ...basicos, team, installation,
    ].sort());
  });
});
