import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");

const PASSAGENS = ["performHumanHandoff"] as const;

/** Os emissores de aviso — um por mundo de acesso a banco. */
const AVISOS = ["avisarLeadDaEscalacao", "avisarLeadLendoOContato", "avisarLeadDoCrm"] as const;

const FONTES = [
  "lib/agent-engine/agent/inbound-turn.ts",
  "lib/agent-engine/agent/human-handoff.ts",
  "lib/ai/handoff/orchestrator.ts",
  "app/api/v1/ai/cases/[id]/reply/route.ts",
] as const;

export function passagensSemAviso(fonte: string, nomeDoArquivo: string): number[] {
  const arquivo = ts.createSourceFile(nomeDoArquivo, fonte, ts.ScriptTarget.Latest, true);
  const linhaDe = (pos: number) => arquivo.getLineAndCharacterOfPosition(pos).line + 1;

  const nomeDaChamada = (no: ts.Node): string | null => {
    if (!ts.isCallExpression(no)) return null;
    if (ts.isIdentifier(no.expression)) return no.expression.text;
    if (ts.isPropertyAccessExpression(no.expression)) return no.expression.name.text;
    return null;
  };

  /** O corpo de função que contém o nó — a fronteira do "mesmo bloco". */
  const corpoQueContem = (no: ts.Node): ts.Node => {
    let atual: ts.Node | undefined = no.parent;
    while (atual !== undefined) {
      if (
        ts.isFunctionDeclaration(atual) ||
        ts.isFunctionExpression(atual) ||
        ts.isArrowFunction(atual) ||
        ts.isMethodDeclaration(atual)
      ) {
        return atual;
      }
      atual = atual.parent;
    }
    return arquivo;
  };

  const declaraDesfecho = (no: ts.CallExpression): boolean =>
    no.arguments.some((arg) => {
      let achou = false;
      const olhar = (n: ts.Node): void => {
        if (ts.isIdentifier(n) && n.text === "avisoAoLead") achou = true;
        ts.forEachChild(n, olhar);
      };
      olhar(arg);
      return achou;
    });

  const avisos: Array<{ corpo: ts.Node; pos: number }> = [];
  const passagens: Array<{ corpo: ts.Node; pos: number; no: ts.CallExpression }> = [];

  const visitar = (no: ts.Node): void => {
    const nome = nomeDaChamada(no);
    if (nome !== null && ts.isCallExpression(no)) {
      if ((AVISOS as readonly string[]).includes(nome)) {
        avisos.push({ corpo: corpoQueContem(no), pos: no.getStart(arquivo) });
      } else if ((PASSAGENS as readonly string[]).includes(nome)) {
        passagens.push({ corpo: corpoQueContem(no), pos: no.getStart(arquivo), no });
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(arquivo);

  return passagens
    .filter((p) => {
      if (declaraDesfecho(p.no)) return false;
      return !avisos.some((a) => a.corpo === p.corpo && a.pos < p.pos);
    })
    .map((p) => linhaDe(p.pos));
}

function ler(rel: string): string {
  return readFileSync(join(RAIZ, rel), "utf8");
}

describe("toda passagem para humano avisa o lead antes", () => {
  for (const rel of FONTES) {
    it(`${rel}: nenhuma passagem sem aviso`, () => {
      expect(passagensSemAviso(ler(rel), rel)).toEqual([]);
    });
  }

  it("controle positivo: o instrumento ENXERGA os sítios que existem", () => {
    const arquivo = ts.createSourceFile(
      "controle.ts",
      ler("lib/agent-engine/agent/inbound-turn.ts"),
      ts.ScriptTarget.Latest,
      true,
    );
    let vistos = 0;
    const visitar = (no: ts.Node): void => {
      if (
        ts.isCallExpression(no) &&
        ts.isIdentifier(no.expression) &&
        (PASSAGENS as readonly string[]).includes(no.expression.text)
      ) {
        vistos += 1;
      }
      ts.forEachChild(no, visitar);
    };
    visitar(arquivo);
    // Hoje são 3 (dois determinísticos + a escolta do orçamento). O piso é 2 para
    // não virar contagem a manter; zero seria o instrumento cego.
    expect(vistos).toBeGreaterThanOrEqual(2);
  });

  /** Controle NEGATIVO: fonte sabotado tem de acusar. */
  it("controle negativo: passagem sem aviso é acusada", () => {
    const sabotado = `
      async function escalar(pool: unknown, ids: unknown) {
        await performHumanHandoff(pool, ids, { reason: 'x', conversationSummary: '', log: null });
      }
    `;
    expect(passagensSemAviso(sabotado, "sabotado.ts")).toEqual([3]);
  });

  /** Controle NEGATIVO 2: avisar DEPOIS não vale — é avisar ninguém. */
  it("triggerHandoff avisa ANTES de silenciar a conversa", () => {
    const fonte = ler("lib/ai/handoff/orchestrator.ts");
    const posAviso = fonte.indexOf("avisarLeadDoCrm(");
    const posSilencio = fonte.indexOf("bot_silenced_until: SILENCE_INFINITY");
    expect(posAviso, "avisarLeadDoCrm sumiu do orquestrador").toBeGreaterThan(0);
    expect(posSilencio, "o UPDATE de silêncio sumiu do orquestrador").toBeGreaterThan(0);
    expect(posAviso).toBeLessThan(posSilencio);
  });

  it("triggerHandoff é definido num lugar só", () => {
    const definidores = ARQUIVOS_QUE_DEFINEM_TRIGGER_HANDOFF;
    expect(definidores).toEqual(["lib/ai/handoff/orchestrator.ts"]);
  });

  it("controle negativo: aviso DEPOIS da passagem é acusado", () => {
    const invertido = `
      async function escalar(pool: unknown, ids: unknown) {
        await performHumanHandoff(pool, ids, { reason: 'x', conversationSummary: '', log: null });
        await avisarLeadDaEscalacao(pool, ids, { motivo: 'pediu_humano' });
      }
    `;
    expect(passagensSemAviso(invertido, "invertido.ts")).toEqual([3]);
  });

  /** Controle do CONTROLE: prosa citando os nomes não pode acusar nada. */
  it("controle do controle: menção em comentário e string não é chamada", () => {
    const prosa = `
      // Este comentário fala de performHumanHandoff( e de triggerHandoff( à vontade.
      const doc = "performHumanHandoff(pool, ids, opts) e triggerHandoff({...})";
      export const x = doc;
    `;
    expect(passagensSemAviso(prosa, "prosa.ts")).toEqual([]);
  });

  it("FONTES cobre todo arquivo que executa uma passagem", () => {
    const cobertos = new Set<string>(FONTES);
    const naoCobertos = ARQUIVOS_QUE_CHAMAM.filter((f) => !cobertos.has(f));
    expect(naoCobertos).toEqual([]);
  });
});

const ARQUIVOS_QUE_CHAMAM: string[] = (() => {
  const saida = execFileSync("git", ["ls-files", "lib", "app", "workers"], {
    cwd: RAIZ,
    encoding: "utf8",
  });
  return saida
    .split("\n")
    .filter((f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !f.includes(".test."))
    .filter((f) => {
      let fonte: string;
      try {
        fonte = readFileSync(join(RAIZ, f), "utf8");
      } catch {
        return false;
      }
      if (!PASSAGENS.some((p) => fonte.includes(p))) return false;
      const arquivo = ts.createSourceFile(f, fonte, ts.ScriptTarget.Latest, true);
      let chama = false;
      const visitar = (no: ts.Node): void => {
        if (
          ts.isCallExpression(no) &&
          ts.isIdentifier(no.expression) &&
          (PASSAGENS as readonly string[]).includes(no.expression.text)
        ) {
          chama = true;
        }
        ts.forEachChild(no, visitar);
      };
      visitar(arquivo);
      return chama;
    })
    .sort();
})();


/** Onde `triggerHandoff` é DECLARADO (não chamado) — ver a asserção de ordem. */
const ARQUIVOS_QUE_DEFINEM_TRIGGER_HANDOFF: string[] = (() => {
  const saida = execFileSync("git", ["ls-files", "lib", "app", "workers"], {
    cwd: RAIZ,
    encoding: "utf8",
  });
  return saida
    .split("\n")
    .filter((f) => f.endsWith(".ts") && !f.includes(".test."))
    .filter((f) => {
      let fonte: string;
      try {
        fonte = readFileSync(join(RAIZ, f), "utf8");
      } catch {
        return false;
      }
      if (!fonte.includes("triggerHandoff")) return false;
      const arquivo = ts.createSourceFile(f, fonte, ts.ScriptTarget.Latest, true);
      let define = false;
      const visitar = (no: ts.Node): void => {
        if (
          ts.isFunctionDeclaration(no) &&
          no.name !== undefined &&
          no.name.text === "triggerHandoff"
        ) {
          define = true;
        }
        ts.forEachChild(no, visitar);
      };
      visitar(arquivo);
      return define;
    })
    .sort();
})();
