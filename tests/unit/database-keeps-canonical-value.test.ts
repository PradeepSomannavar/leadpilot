import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");


const EMISSORES = new Set(["emitLeadActivity", "recordControlChange"]);


const FIELDS_PERSISTIDOS = new Set(["reason", "motivo"]);

function nameOfCall(inValue: ts.CallExpression): string {
  const target = inValue.expression;
  if (ts.isIdentifier(target)) return target.text;
  if (ts.isPropertyAccessExpression(target)) return target.name.text;
  return "";
}


function isCallOfTranslation(inValue: ts.Node): boolean {
  return ts.isCallExpression(inValue) && ["t", "_t", "translate", "translateText"].includes(nameOfCall(inValue));
}

function contemTranslation(inValue: ts.Node): boolean {
  if (isCallOfTranslation(inValue)) return true;
  let found = false;
  ts.forEachChild(inValue, (f) => {
    if (!found && contemTranslation(f)) found = true;
  });
  return found;
}

interface Sitio {
  local: string;
  trecho: string;
}

function scan(sources: { rel: string; texto: string }[]): {
  comTraducao: Sitio[];
  emissoresVistos: number;
} {
  const withTranslation: Sitio[] = [];
  let emissoresSeen = 0;

  for (const { rel, texto: text } of sources) {
    const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (inValue: ts.Node): void => {
      if (ts.isCallExpression(inValue) && EMISSORES.has(nameOfCall(inValue))) {
        emissoresSeen += 1;
        for (const arg of inValue.arguments) {
          if (!ts.isObjectLiteralExpression(arg)) continue;
          for (const prop of arg.properties) {
            if (!ts.isPropertyAssignment(prop) || !prop.name) continue;
            const field = ts.isIdentifier(prop.name)
              ? prop.name.text
              : ts.isStringLiteral(prop.name)
                ? prop.name.text
                : "";
            if (!FIELDS_PERSISTIDOS.has(field)) continue;
            if (contemTranslation(prop.initializer)) {
              const row = source.getLineAndCharacterOfPosition(prop.getStart()).line + 1;
              withTranslation.push({
                local: `${rel}:${row}`,
                trecho: prop.getText(source).replace(/\s+/g, " ").slice(0, 120),
              });
            }
          }
        }
      }
      ts.forEachChild(inValue, visit);
    };
    visit(source);
  }
  return { comTraducao: withTranslation, emissoresVistos: emissoresSeen };
}

function sourcesDoProduct(): { rel: string; texto: string }[] {


  const output = execFileSync("git", ["ls-files", "app", "lib", "workers"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return output
    .split("\n")
    .filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))
    .map((rel) => ({ rel, texto: readFileSync(join(ROOT, rel.split("/").join(sep)), "utf8") }));
}

describe("the reason for the timeline is recorded in the canonical vocabulary", () => {
  const { comTraducao: withTranslation, emissoresVistos: emissoresSeen } = scan(sourcesDoProduct());

  it("no activity writing passes reason through t()", () => {
    expect(
      withTranslation.map((s) => `${s.local} → ${s.trecho}`),
      `${withTranslation.length} atividade(s) gravam o idioma de quem clicou em ` +
        "crm_lead_activities.reason — numa organização bilíngue o histórico vira " +
        "mistura, e a frase em espanhol não bate com nenhuma chave na leitura",
    ).toEqual([]);
  });

  it("the scan actually reaches the emitters (it is not a blind probe)", () => {
    expect(
      emissoresSeen,
      "a varredura não encontrou chamadas a emitLeadActivity/recordControlChange",
    ).toBeGreaterThan(20);
  });

  it("the scan sees the defect when it exists (positive control)", () => {
    const withDefect = `
      await emitLeadActivity(db, { leadId: "x", reason: t("Ganho"), payload: {} });
      await recordControlChange({ tipo: "conversation_claimed", motivo: translate("Assumiu", idioma) });
      await emitLeadActivity(db, { leadId: "y", reason: \`Perdido — \${motivo}\` });
    `;
    const find = scan([{ rel: "sintetico.ts", texto: withDefect }]);
    expect(find.emissoresVistos).toBe(3);


    expect(find.comTraducao.map((s) => s.local)).toEqual(["sintetico.ts:2", "sintetico.ts:3"]);
  });
});

describe("the intention of #600 survives: those who read in Spanish see Spanish", () => {
  const SCREENS = [
    "components/kanban/LeadTimeline.tsx",
    "components/inbox/CRMSidePanel.tsx",
    "components/contacts/TimelineView.tsx",
  ] as const;

  it.each(SCREENS)("%s translates reason in READING", (rel) => {
    const text = readFileSync(join(ROOT, rel.split("/").join(sep)), "utf8");
    const source = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

    let translateReason = false;
    const visit = (inValue: ts.Node): void => {
      if (isCallOfTranslation(inValue) && ts.isCallExpression(inValue)) {
        const arg = inValue.arguments[0];
        if (arg && /reason/i.test(arg.getText(source))) translateReason = true;
      }
      ts.forEachChild(inValue, visit);
    };
    visit(source);

    expect(
      translateReason,
      `${rel} deixou de traduzir o reason na leitura — como a escrita é canônica ` +
        "em português, quem escolheu espanhol passa a ver a linha do tempo em português",
    ).toBe(true);
  });
});
