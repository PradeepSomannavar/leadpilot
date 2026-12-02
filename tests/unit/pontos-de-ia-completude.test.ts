import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { describe, expect, it } from "vitest";

import {
  CONFERENCIA_DE_CAMPO,
  PEDIDOS_DO_CLIENTE,
  rotuloDaChamadaDoJev,
  SINAL_DE_URGENCIA,
} from "@/lib/ai/decisao/tarefas";
import {
  PONTOS_DE_IA,
  pontosPorPapel,
  type PontoDeIa,
} from "@/lib/ai/pontos/registro";

import { arquivosDeCodigo, RAIZ_DO_REPO } from "./helpers/varrer-codigo";

/** Literal values emitted by object properties, including both branches of a conditional.
 * Type declarations, comments and string contents cannot manufacture a call site. */
function purposesDoText(text: string, file = "source.ts"): string[] {
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const result: string[] = [];
  const literals = (node: ts.Expression): string[] => {
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literals(node.expression);
    return [];
  };
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(ast).replace(/["']/g, "") === "purpose") {
      const object = node.parent;
      const enqueueResult = ts.isObjectLiteralExpression(object) && ts.isReturnStatement(object.parent) &&
        object.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText(ast) === "kind" &&
          ts.isStringLiteralLike(p.initializer) && p.initializer.text === "enqueue_turn");
      const hasIrma = (name: string) => ts.isObjectLiteralExpression(object) &&
        object.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText(ast).replace(/["']/g, "") === name);
      const iconDoManifest = hasIrma("src") && hasIrma("sizes");
      if (!enqueueResult && !iconDoManifest) result.push(...literals(node.initializer));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return result;
}
function purposesEmitidosInCode(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of arquivosDeCodigo(["lib", "workers", "app"])) {
    for (const purpose of purposesDoText(readFileSync(file, "utf8"), file)) {
      const list = found.get(purpose) ?? [];
      list.push(path.relative(RAIZ_DO_REPO, file));
      found.set(purpose, list);
    }
  }
  return found;
}

const OUT_DO_SEAM: Record<string, { arquivo: string; marcador: string }> = {
  sentiment_classify: {
    arquivo: "workers/ai-sentiment-worker.ts",
    marcador: "resolverModeloDoPonto",
  },
  bot_respond: {
    arquivo: "workers/ai-response-worker.ts",
    marcador: "resolverModeloDoPonto",
  },
  embedding_indexar: { arquivo: "lib/ai/embed.ts", marcador: "embed(" },
  embedding_consultar: {
    arquivo: "lib/agent-engine/edge/llm/embed.ts",
    marcador: "/v1/embeddings",
  },
  visao_de_imagem: {
    arquivo: "workers/media-derive-worker.ts",
    marcador: "describeImage",
  },
  transcricao_de_audio: {
    arquivo: "lib/messaging/media/transcription.ts",
    marcador: "/v1/audio/transcriptions",
  },
  contagem_de_tokens: {
    arquivo: "lib/agent-engine/edge/llm/count-tokens.ts",
    marcador: "count_tokens",
  },
  teste_de_agente: {
    arquivo: "lib/ai/runtime/agent.ts",
    marcador: "buildModel",
  },
};

const CALLS_JEV_WITHOUT_POINT: ReadonlySet<string> = new Set([
  PEDIDOS_DO_CLIENTE.purpose,

  CONFERENCIA_DE_CAMPO.purpose,


  SINAL_DE_URGENCIA.purpose,
]);

describe("AI points record × code", () => {
  const emitidos = purposesEmitidosInCode();
  it("instrument reads both branches and distinct quotes without counting types/comments", () => {
    expect(purposesDoText(`
      type Input = { purpose: 'nao_emitido' };
      // purpose: 'comentario'
      const a = { purpose: preview ? "agent_preview" : 'agent_turn' };
    `)).toEqual(["agent_preview", "agent_turn"]);
    expect(purposesDoText(`const a = { purpose: preview ? 'ponto_orfao' : 'agent_turn' };`)).toContain("ponto_orfao");
    expect(purposesDoText(`const a = { purpose: payload.purpose };`)).toEqual([]);
    expect(purposesDoText(`function queue() { return { kind: "enqueue_turn", purpose: "send_message" }; }`)).toEqual([]);
    expect(purposesDoText(`runModelCall(db, cfg, { purpose: "send_message" });`)).toEqual(["send_message"]);
    expect(purposesDoText(`const icons = [{ src: "/i", sizes: "512x512", purpose: "maskable" }];`)).toEqual([]);
    expect(purposesDoText(`runModelCall(db, cfg, { src: "x", purpose: "agent_turn" });`)).toEqual(["agent_turn"]);
  });

  it("the scan sees the code (positive control)", () => {
    expect(emitidos.size).toBeGreaterThan(10);
    expect(emitidos.get("agent_turn")).toBeDefined();
    expect(arquivosDeCodigo(["lib"]).length).toBeGreaterThan(200);
  });

  it("every purpose issued in the code is in the registry", () => {
    const registered = new Set(PONTOS_DE_IA.map((p) => p.id));

    const orfaos = [...emitidos.entries()]
      .filter(([purpose]) => !registered.has(purpose) && !CALLS_JEV_WITHOUT_POINT.has(purpose))
      .map(([purpose, files]) => `${purpose} (emitido em ${files.join(", ")})`);

    expect(
      orfaos,
      "purpose que o código emite mas a tela de provedores não mostra — " +
        "ponto oculto, que é justamente o que este registro existe para acabar",
    ).toEqual([]);
  });

  it("Jev's call without a point is issued, has people's names and is not a point in the record", () => {
    for (const purpose of CALLS_JEV_WITHOUT_POINT) {
      expect(emitidos.has(purpose), `${purpose} não é emitido: a exceção ficou sem objeto`).toBe(true);
      expect(PONTOS_DE_IA.some((p) => p.id === purpose), `${purpose} virou ponto: tire-o da exceção`).toBe(false);
      expect(rotuloDaChamadaDoJev(purpose), `${purpose} apareceria cru em Execuções`).not.toBeNull();
    }
  });

  it("every point in the record is issued by some code", () => {

    const fantasmas: string[] = [];
    for (const point of PONTOS_DE_IA) {
      if (emitidos.has(point.id)) continue;

      const outDoSeam = OUT_DO_SEAM[point.id];
      if (outDoSeam === undefined) {
        fantasmas.push(`${point.id} (nem purpose no código, nem entrada em FORA_DO_SEAM)`);
        continue;
      }
      const source = readFileSync(path.join(RAIZ_DO_REPO, outDoSeam.arquivo), "utf8");
      if (!source.includes(outDoSeam.marcador)) {
        fantasmas.push(
          `${point.id} (${outDoSeam.arquivo} não contém mais "${outDoSeam.marcador}")`,
        );
      }
    }

    expect(
      fantasmas,
      "ponto que a tela oferece mas nenhum código executa — botão que não " +
        "controla nada é pior que botão ausente",
    ).toEqual([]);
  });
});

describe("shape of each point", () => {
  const notEmpty = (v: string) => v.trim().length > 0;

  it("every point has a label, description and fault symptom filled in", () => {
    const incomplete = PONTOS_DE_IA.filter(
      (p) => !notEmpty(p.rotulo) || !notEmpty(p.oQueFaz) || !notEmpty(p.sintomaDeFalha),
    ).map((p) => p.id);
    expect(incomplete).toEqual([]);
  });

  it("the failure symptom describes what the USER sees, not the technical error", () => {


    const jargao = /\b(401|403|404|429|500|HTTP|null|undefined|exception|stack|timeout)\b/i;
    const technical = PONTOS_DE_IA.filter((p) => jargao.test(p.sintomaDeFalha)).map(
      (p) => `${p.id}: "${p.sintomaDeFalha}"`,
    );
    expect(technical).toEqual([]);
  });

  it("fixed point by architecture states the reason in writing", () => {
    const withoutReason = PONTOS_DE_IA.filter(
      (p) => p.fixo !== undefined && !notEmpty(p.fixo.razao),
    ).map((p) => p.id);
    expect(withoutReason).toEqual([]);
  });

  it("id and label are unique", () => {
    const ids = PONTOS_DE_IA.map((p) => p.id);
    const labels = PONTOS_DE_IA.map((p) => p.rotulo);
    expect(new Set(ids).size, "id duplicado").toBe(ids.length);
    expect(new Set(labels).size, "rótulo duplicado confunde na tela").toBe(labels.length);
  });
});

describe("required capacity", () => {
  const byId = (id: string): PontoDeIa => {
    const p = PONTOS_DE_IA.find((x) => x.id === id);
    if (p === undefined) throw new Error(`ponto ausente do registro: ${id}`);
    return p;
  };

  it("points that pass ToolSet to the seam require tools", () => {
    expect(byId("agent_turn").exige.tools).toBe(true);
    expect(byId("operator_turn").exige.tools).toBe(true);
    expect(byId("followup_turn").exige.tools).toBe(true);
  });

  it("embedding points declare the contract dimension", () => {


    expect(byId("embedding_indexar").exige.embeddingDims).toBe(1536);
    expect(byId("embedding_consultar").exige.embeddingDims).toBe(1536);
  });

  it("the points that read media declare the modality", () => {
    expect(byId("visao_de_imagem").exige.imagem).toBe(true);
    expect(byId("transcricao_de_audio").exige.audio).toBe(true);
  });

  it("cheap classifier requires no tools", () => {


    for (const id of ["stage_classifier", "jailbreak_detect", "promise_semantic"]) {
      expect(byId(id).exige.tools ?? false, `${id} não deveria exigir tools`).toBe(false);
    }
  });
});

describe("grouping by role", () => {
  it("every configurable point falls on some role on the screen", () => {
    const grouped = pontosPorPapel();
    const grouping = new Set(
      Object.values(grouped).flatMap((ps) => ps.map((p) => p.id)),
    );
    const outOfScreen = PONTOS_DE_IA.filter((p) => !grouping.has(p.id)).map((p) => p.id);
    expect(outOfScreen, "ponto sem papel não aparece na tela agrupada").toEqual([]);
  });

  it("no paper is born empty", () => {


    const empty = Object.entries(pontosPorPapel())
      .filter(([, ps]) => ps.length === 0)
      .map(([role]) => role);
    expect(empty).toEqual([]);
  });
});
