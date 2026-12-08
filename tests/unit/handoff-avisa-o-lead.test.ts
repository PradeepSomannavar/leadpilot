import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

const PASSAGES = ["performHumanHandoff"] as const;


const NOTICES = ["notifyLeadOfEscalation", "notifyLeadAfterLoadingContact", "notifyCrmLead"] as const;

const SOURCES = [
  "lib/agent-engine/agent/inbound-turn.ts",
  "lib/agent-engine/agent/human-handoff.ts",
  "lib/ai/handoff/orchestrator.ts",
  "app/api/v1/ai/cases/[id]/reply/route.ts",
] as const;

export function handoffsWithoutNotice(source: string, nameDoFile: string): number[] {
  const file = ts.createSourceFile(nameDoFile, source, ts.ScriptTarget.Latest, true);
  const rowOf = (post: number) => file.getLineAndCharacterOfPosition(post).line + 1;

  const nameOfCall = (inValue: ts.Node): string | null => {
    if (!ts.isCallExpression(inValue)) return null;
    if (ts.isIdentifier(inValue.expression)) return inValue.expression.text;
    if (ts.isPropertyAccessExpression(inValue.expression)) return inValue.expression.name.text;
    return null;
  };


  const bodyThatContem = (inValue: ts.Node): ts.Node => {
    let current: ts.Node | undefined = inValue.parent;
    while (current !== undefined) {
      if (
        ts.isFunctionDeclaration(current) ||
        ts.isFunctionExpression(current) ||
        ts.isArrowFunction(current) ||
        ts.isMethodDeclaration(current)
      ) {
        return current;
      }
      current = current.parent;
    }
    return file;
  };

  const declaresOutcome = (inValue: ts.CallExpression): boolean =>
    inValue.arguments.some((arg) => {
      let found = false;
      const look = (n: ts.Node): void => {
        if (ts.isIdentifier(n) && n.text === "avisoAoLead") found = true;
        ts.forEachChild(n, look);
      };
      look(arg);
      return found;
    });

  const notices: Array<{ corpo: ts.Node; pos: number }> = [];
  const passages: Array<{ corpo: ts.Node; pos: number; no: ts.CallExpression }> = [];

  const visitar = (inValue: ts.Node): void => {
    const name = nameOfCall(inValue);
    if (name !== null && ts.isCallExpression(inValue)) {
      if ((NOTICES as readonly string[]).includes(name)) {
        notices.push({ corpo: bodyThatContem(inValue), pos: inValue.getStart(file) });
      } else if ((PASSAGES as readonly string[]).includes(name)) {
        passages.push({ corpo: bodyThatContem(inValue), pos: inValue.getStart(file), no: inValue });
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(file);

  return passages
    .filter((p) => {
      if (declaresOutcome(p.no)) return false;
      return !notices.some((a) => a.corpo === p.corpo && a.pos < p.pos);
    })
    .map((p) => rowOf(p.pos));
}

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("every transition to human notifies the lead beforehand", () => {
  for (const rel of SOURCES) {
    it(`${rel}: no passage without warning`, () => {
      expect(handoffsWithoutNotice(read(rel), rel)).toEqual([]);
    });
  }

  it("positive control: the instrument SEES the sites that exist", () => {
    const file = ts.createSourceFile(
      "controle.ts",
      read("lib/agent-engine/agent/inbound-turn.ts"),
      ts.ScriptTarget.Latest,
      true,
    );
    let seen = 0;
    const visitar = (inValue: ts.Node): void => {
      if (
        ts.isCallExpression(inValue) &&
        ts.isIdentifier(inValue.expression) &&
        (PASSAGES as readonly string[]).includes(inValue.expression.text)
      ) {
        seen += 1;
      }
      ts.forEachChild(inValue, visitar);
    };
    visitar(file);


    expect(seen).toBeGreaterThanOrEqual(2);
  });


  it("negative control: passing without warning is charged", () => {
    const sabotado = `
      async function escalar(pool: unknown, ids: unknown) {
        await performHumanHandoff(pool, ids, { reason: 'x', conversationSummary: '', log: null });
      }
    `;
    expect(handoffsWithoutNotice(sabotado, "sabotado.ts")).toEqual([3]);
  });


  it("triggerHandoff warns BEFORE muting the conversation", () => {
    const source = read("lib/ai/handoff/orchestrator.ts");
    const postNotice = source.indexOf("notifyCrmLead(");
    const postSilence = source.indexOf("bot_silenced_until: SILENCE_INFINITY");
    expect(postNotice, "avisarLeadDoCrm sumiu do orquestrador").toBeGreaterThan(0);
    expect(postSilence, "o UPDATE de silêncio sumiu do orquestrador").toBeGreaterThan(0);
    expect(postNotice).toBeLessThan(postSilence);
  });

  it("triggerHandoff is defined in one place", () => {
    const definidores = FILES_THAT_DEFINEM_TRIGGER_HANDOFF;
    expect(definidores).toEqual(["lib/ai/handoff/orchestrator.ts"]);
  });

  it("Negative control: warning AFTER passage is charged", () => {
    const invertido = `
      async function escalar(pool: unknown, ids: unknown) {
        await performHumanHandoff(pool, ids, { reason: 'x', conversationSummary: '', log: null });
        await notifyLeadOfEscalation(pool, ids, { motivo: 'pediu_humano' });
      }
    `;
    expect(handoffsWithoutNotice(invertido, "invertido.ts")).toEqual([3]);
  });


  it("control control: mention in comment and string is not called", () => {
    const prose = `
      // Este comentário fala de performHumanHandoff( e de triggerHandoff( à vontade.
      const doc = "performHumanHandoff(pool, ids, opts) e triggerHandoff({...})";
      export const x = doc;
    `;
    expect(handoffsWithoutNotice(prose, "prosa.ts")).toEqual([]);
  });

  it("SOURCES covers every file that performs a pass", () => {
    const cobertos = new Set<string>(SOURCES);
    const notCobertos = FILES_THAT_CALL.filter((f) => !cobertos.has(f));
    expect(notCobertos).toEqual([]);
  });
});

const FILES_THAT_CALL: string[] = (() => {
  const output = execFileSync("git", ["ls-files", "lib", "app", "workers"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return output
    .split("\n")
    .filter((f) => (f.endsWith(".ts") || f.endsWith(".tsx")) && !f.includes(".test."))
    .filter((f) => {
      let source: string;
      try {
        source = readFileSync(join(ROOT, f), "utf8");
      } catch {
        return false;
      }
      if (!PASSAGES.some((p) => source.includes(p))) return false;
      const file = ts.createSourceFile(f, source, ts.ScriptTarget.Latest, true);
      let calls = false;
      const visitar = (inValue: ts.Node): void => {
        if (
          ts.isCallExpression(inValue) &&
          ts.isIdentifier(inValue.expression) &&
          (PASSAGES as readonly string[]).includes(inValue.expression.text)
        ) {
          calls = true;
        }
        ts.forEachChild(inValue, visitar);
      };
      visitar(file);
      return calls;
    })
    .sort();
})();



const FILES_THAT_DEFINEM_TRIGGER_HANDOFF: string[] = (() => {
  const output = execFileSync("git", ["ls-files", "lib", "app", "workers"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return output
    .split("\n")
    .filter((f) => f.endsWith(".ts") && !f.includes(".test."))
    .filter((f) => {
      let source: string;
      try {
        source = readFileSync(join(ROOT, f), "utf8");
      } catch {
        return false;
      }
      if (!source.includes("triggerHandoff")) return false;
      const file = ts.createSourceFile(f, source, ts.ScriptTarget.Latest, true);
      let define = false;
      const visitar = (inValue: ts.Node): void => {
        if (
          ts.isFunctionDeclaration(inValue) &&
          inValue.name !== undefined &&
          inValue.name.text === "triggerHandoff"
        ) {
          define = true;
        }
        ts.forEachChild(inValue, visitar);
      };
      visitar(file);
      return define;
    })
    .sort();
})();
