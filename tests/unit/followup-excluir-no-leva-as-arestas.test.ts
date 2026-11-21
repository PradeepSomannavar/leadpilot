import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const FONTE = "app/app/ai/followups/[id]/_components/FlowCanvas.tsx";
const SRC = readFileSync(FONTE, "utf8");

/** Corpo do `const <nome> = useCallback(` até fechar as chaves que abriu. */
function corpoDoCallback(nome: string): string {
  const i = SRC.indexOf(`const ${nome} = useCallback(`);
  if (i < 0) throw new Error(`não achei \`const ${nome} = useCallback(\` em ${FONTE}`);
  const abre = SRC.indexOf("{", i);
  if (abre < 0) throw new Error(`\`${nome}\` sem corpo em ${FONTE}`);
  let nivel = 0;
  for (let k = abre; k < SRC.length; k++) {
    if (SRC[k] === "{") nivel++;
    else if (SRC[k] === "}" && --nivel === 0) return SRC.slice(abre, k + 1);
  }
  throw new Error(`\`${nome}\` sem fechamento em ${FONTE}`);
}

describe("excluir nó no canvas de follow-up", () => {
  it("tira o nó E as arestas que tocavam nele — não deixa aresta órfã", () => {
    const corpo = corpoDoCallback("deleteNode");
    expect(corpo).toMatch(/setNodes\(.*semNo\(/s);
    expect(corpo).toMatch(/setEdges\(.*semArestasDoNo\(/s);
  });

  it("excluir ARESTA mexe só nas arestas — não remove nó junto", () => {
    const corpo = corpoDoCallback("deleteEdge");
    expect(corpo).toMatch(/setEdges\(.*semAresta\(/s);
    expect(corpo).not.toMatch(/setNodes\(/);
  });

  it("CONTROLE POSITIVO: o recorte é o corpo do callback, não o arquivo", () => {
    // o import mora no topo do arquivo e está FORA do corpo — se estivesse
    // dentro, o caso de cima passaria mesmo com a cascata apagada.
    expect(SRC).toMatch(/import \{[^}]*semArestasDoNo[^}]*\} from "\@\/lib\/followup\/excluir-do-grafo"/);
    expect(corpoDoCallback("deleteNode")).not.toContain("from \"@/lib/followup/excluir-do-grafo\"");
    expect(() => corpoDoCallback("naoExisteEsteCallback")).toThrow(/não achei/);
  });
});
