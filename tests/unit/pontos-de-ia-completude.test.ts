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
function purposesDoTexto(texto: string, arquivo = "source.ts"): string[] {
  const ast = ts.createSourceFile(arquivo, texto, ts.ScriptTarget.Latest, true, arquivo.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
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
      const temIrma = (nome: string) => ts.isObjectLiteralExpression(object) &&
        object.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText(ast).replace(/["']/g, "") === nome);
      const iconeDoManifest = temIrma("src") && temIrma("sizes");
      if (!enqueueResult && !iconeDoManifest) result.push(...literals(node.initializer));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return result;
}
function purposesEmitidosNoCodigo(): Map<string, string[]> {
  const encontrados = new Map<string, string[]>();
  for (const arquivo of arquivosDeCodigo(["lib", "workers", "app"])) {
    for (const purpose of purposesDoTexto(readFileSync(arquivo, "utf8"), arquivo)) {
      const lista = encontrados.get(purpose) ?? [];
      lista.push(path.relative(RAIZ_DO_REPO, arquivo));
      encontrados.set(purpose, lista);
    }
  }
  return encontrados;
}

const FORA_DO_SEAM: Record<string, { arquivo: string; marcador: string }> = {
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

const CHAMADAS_DO_JEV_SEM_PONTO: ReadonlySet<string> = new Set([
  PEDIDOS_DO_CLIENTE.purpose,
  // A conferência de campo (#2234): as perguntas são por CAMPO, não por tarefa.
  CONFERENCIA_DE_CAMPO.purpose,
  // O sinal de urgência da mensagem represada (#2232): a pergunta é do turno,
  // e quem decide se ela vale é a regra léxica, sem modelo nenhum.
  SINAL_DE_URGENCIA.purpose,
]);

describe("registro de pontos de IA × código", () => {
  const emitidos = purposesEmitidosNoCodigo();
  it("instrumento lê os dois ramos e aspas distintas sem contar tipos/comentários", () => {
    expect(purposesDoTexto(`
      type Input = { purpose: 'nao_emitido' };
      // purpose: 'comentario'
      const a = { purpose: preview ? "agent_preview" : 'agent_turn' };
    `)).toEqual(["agent_preview", "agent_turn"]);
    expect(purposesDoTexto(`const a = { purpose: preview ? 'ponto_orfao' : 'agent_turn' };`)).toContain("ponto_orfao");
    expect(purposesDoTexto(`const a = { purpose: payload.purpose };`)).toEqual([]);
    expect(purposesDoTexto(`function queue() { return { kind: "enqueue_turn", purpose: "send_message" }; }`)).toEqual([]);
    expect(purposesDoTexto(`runModelCall(db, cfg, { purpose: "send_message" });`)).toEqual(["send_message"]);
    expect(purposesDoTexto(`const icons = [{ src: "/i", sizes: "512x512", purpose: "maskable" }];`)).toEqual([]);
    expect(purposesDoTexto(`runModelCall(db, cfg, { src: "x", purpose: "agent_turn" });`)).toEqual(["agent_turn"]);
  });

  it("a varredura enxerga o código (controle positivo)", () => {
    expect(emitidos.size).toBeGreaterThan(10);
    expect(emitidos.get("agent_turn")).toBeDefined();
    expect(arquivosDeCodigo(["lib"]).length).toBeGreaterThan(200);
  });

  it("todo purpose emitido no código está no registro", () => {
    const registrados = new Set(PONTOS_DE_IA.map((p) => p.id));

    const orfaos = [...emitidos.entries()]
      .filter(([purpose]) => !registrados.has(purpose) && !CHAMADAS_DO_JEV_SEM_PONTO.has(purpose))
      .map(([purpose, arquivos]) => `${purpose} (emitido em ${arquivos.join(", ")})`);

    expect(
      orfaos,
      "purpose que o código emite mas a tela de provedores não mostra — " +
        "ponto oculto, que é justamente o que este registro existe para acabar",
    ).toEqual([]);
  });

  it("a chamada do Jev sem ponto é emitida, tem nome de gente e não é ponto do registro", () => {
    for (const purpose of CHAMADAS_DO_JEV_SEM_PONTO) {
      expect(emitidos.has(purpose), `${purpose} não é emitido: a exceção ficou sem objeto`).toBe(true);
      expect(PONTOS_DE_IA.some((p) => p.id === purpose), `${purpose} virou ponto: tire-o da exceção`).toBe(false);
      expect(rotuloDaChamadaDoJev(purpose), `${purpose} apareceria cru em Execuções`).not.toBeNull();
    }
  });

  it("todo ponto do registro é emitido por algum código", () => {

    const fantasmas: string[] = [];
    for (const ponto of PONTOS_DE_IA) {
      if (emitidos.has(ponto.id)) continue;

      const foraDoSeam = FORA_DO_SEAM[ponto.id];
      if (foraDoSeam === undefined) {
        fantasmas.push(`${ponto.id} (nem purpose no código, nem entrada em FORA_DO_SEAM)`);
        continue;
      }
      const fonte = readFileSync(path.join(RAIZ_DO_REPO, foraDoSeam.arquivo), "utf8");
      if (!fonte.includes(foraDoSeam.marcador)) {
        fantasmas.push(
          `${ponto.id} (${foraDoSeam.arquivo} não contém mais "${foraDoSeam.marcador}")`,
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

describe("forma de cada ponto", () => {
  const naoVazio = (v: string) => v.trim().length > 0;

  it("todo ponto tem rótulo, descrição e sintoma de falha preenchidos", () => {
    const incompletos = PONTOS_DE_IA.filter(
      (p) => !naoVazio(p.rotulo) || !naoVazio(p.oQueFaz) || !naoVazio(p.sintomaDeFalha),
    ).map((p) => p.id);
    expect(incompletos).toEqual([]);
  });

  it("o sintoma de falha descreve o que o USUÁRIO vê, não o erro técnico", () => {
    // A tela de logs existe para responder "por que falhou" a quem não lê
    // stack trace. Um sintoma escrito em jargão devolve o problema original.
    const jargao = /\b(401|403|404|429|500|HTTP|null|undefined|exception|stack|timeout)\b/i;
    const tecnicos = PONTOS_DE_IA.filter((p) => jargao.test(p.sintomaDeFalha)).map(
      (p) => `${p.id}: "${p.sintomaDeFalha}"`,
    );
    expect(tecnicos).toEqual([]);
  });

  it("ponto fixo por arquitetura declara a razão por escrito", () => {
    const semRazao = PONTOS_DE_IA.filter(
      (p) => p.fixo !== undefined && !naoVazio(p.fixo.razao),
    ).map((p) => p.id);
    expect(semRazao).toEqual([]);
  });

  it("id e rótulo são únicos", () => {
    const ids = PONTOS_DE_IA.map((p) => p.id);
    const rotulos = PONTOS_DE_IA.map((p) => p.rotulo);
    expect(new Set(ids).size, "id duplicado").toBe(ids.length);
    expect(new Set(rotulos).size, "rótulo duplicado confunde na tela").toBe(rotulos.length);
  });
});

describe("capacidade exigida", () => {
  const porId = (id: string): PontoDeIa => {
    const p = PONTOS_DE_IA.find((x) => x.id === id);
    if (p === undefined) throw new Error(`ponto ausente do registro: ${id}`);
    return p;
  };

  it("os pontos que passam ToolSet ao seam exigem tools", () => {
    expect(porId("agent_turn").exige.tools).toBe(true);
    expect(porId("operator_turn").exige.tools).toBe(true);
    expect(porId("followup_turn").exige.tools).toBe(true);
  });

  it("os pontos de embedding declaram a dimensão do contrato", () => {
    // 1536 é pin de contrato: indexador e consulta precisam do MESMO modelo,
    // senão os vetores deixam de ser comparáveis e o recall morre em silêncio.
    expect(porId("embedding_indexar").exige.embeddingDims).toBe(1536);
    expect(porId("embedding_consultar").exige.embeddingDims).toBe(1536);
  });

  it("os pontos que leem mídia declaram a modalidade", () => {
    expect(porId("visao_de_imagem").exige.imagem).toBe(true);
    expect(porId("transcricao_de_audio").exige.audio).toBe(true);
  });

  it("classificador barato não exige tools", () => {
    // O contrário do teste acima: marcar tools onde não precisa encarece a
    // conta do cliente sem motivo, porque a tela filtraria os modelos baratos.
    for (const id of ["stage_classifier", "jailbreak_detect", "promise_semantic"]) {
      expect(porId(id).exige.tools ?? false, `${id} não deveria exigir tools`).toBe(false);
    }
  });
});

describe("agrupamento por papel", () => {
  it("todo ponto configurável cai em algum papel da tela", () => {
    const agrupado = pontosPorPapel();
    const noAgrupamento = new Set(
      Object.values(agrupado).flatMap((ps) => ps.map((p) => p.id)),
    );
    const foraDaTela = PONTOS_DE_IA.filter((p) => !noAgrupamento.has(p.id)).map((p) => p.id);
    expect(foraDaTela, "ponto sem papel não aparece na tela agrupada").toEqual([]);
  });

  it("nenhum papel nasce vazio", () => {
    // Papel vazio vira uma seção em branco na tela — ruído que ensina o
    // operador a ignorar o painel.
    const vazios = Object.entries(pontosPorPapel())
      .filter(([, ps]) => ps.length === 0)
      .map(([papel]) => papel);
    expect(vazios).toEqual([]);
  });
});
