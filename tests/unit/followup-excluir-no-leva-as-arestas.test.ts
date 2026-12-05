import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SOURCE = "app/app/ai/followups/[id]/_components/FlowCanvas.tsx";
const SRC = readFileSync(SOURCE, "utf8");


function bodyCallback(name: string): string {
  const i = SRC.indexOf(`const ${name} = useCallback(`);
  if (i < 0) throw new Error(`não achei \`const ${name} = useCallback(\` em ${SOURCE}`);
  const opens = SRC.indexOf("{", i);
  if (opens < 0) throw new Error(`\`${name}\` sem corpo em ${SOURCE}`);
  let level = 0;
  for (let k = opens; k < SRC.length; k++) {
    if (SRC[k] === "{") level++;
    else if (SRC[k] === "}" && --level === 0) return SRC.slice(opens, k + 1);
  }
  throw new Error(`\`${name}\` sem fechamento em ${SOURCE}`);
}

describe("delete node in follow-up screen", () => {
  it("remove the knot and the edges that touched it - leaving no orphaned edge", () => {
    const body = bodyCallback("deleteNode");
    expect(body).toMatch(/setNodes\(.*withoutNode\(/s);
    expect(body).toMatch(/setEdges\(.*withoutNodeEdges\(/s);
  });

  it("delete EDGE only affects the edges — does not remove the node together", () => {
    const body = bodyCallback("deleteEdge");
    expect(body).toMatch(/setEdges\(.*withoutEdge\(/s);
    expect(body).not.toMatch(/setNodes\(/);
  });

  it("POSITIVE CONTROL: clipping is the callback body, not the file", () => {


    expect(SRC).toMatch(/import \{[^}]*withoutNodeEdges[^}]*\} from "\@\/lib\/followup\/excluir-do-grafo"/);
    expect(bodyCallback("deleteNode")).not.toContain("from \"@/lib/followup/excluir-do-grafo\"");
    expect(() => bodyCallback("naoExisteEsteCallback")).toThrow(/não achei/);
  });
});
