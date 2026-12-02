import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const HANDLER = path.join(ROOT, "app/api/v1/leads/_handler.ts");


const PROMISE_OLD = "Quem precisa do valor anterior tem `api_audit_log`";


const CONFESSAO_OLD = "O valor anterior NÃO é guardado em lugar nenhum";


const RULE_NEW = /ANTES-E-DEPOIS SÓ DOS CAMPOS TIPADOS SEM PII|BEFORE-AND-AFTER OF ONLY THE TYPED FIELDS WITHOUT PII/;

describe("the timeline comment does not promise the previous value", () => {
  it("The measured rule says: before-after only for fields typed without PII", () => {
    const source = fs.readFileSync(HANDLER, "utf8");
    expect(source).toMatch(RULE_NEW);


    expect(source).not.toContain(CONFESSAO_OLD);
    expect(source).not.toMatch(/the previous value is not stored anywhere/i);
  });

  it("The promise that 'those who need the previous value have api_audit_log' does not reappear", () => {
    const source = fs.readFileSync(HANDLER, "utf8");
    expect(source).not.toContain(PROMISE_OLD);
    expect(source).not.toMatch(/valor anterior[^\n]{0,80}tem[^\n]{0,40}?api_audit_log/);
    expect(source).not.toMatch(/tem[^\n]{0,80}api_audit_log[^\n]*(registra a|guarda a)/);
    expect(source).not.toMatch(/(?:need|needs)[^\n]{0,80}previous value[^\n]{0,80}api_audit_log/i);
  });

  it("the lead.updated audit takes the names and the before/after pair from the white list", () => {
    const source = fs.readFileSync(HANDLER, "utf8");

    const start = source.indexOf('action: "lead.updated"');
    expect(start, "a rota não audita lead.updated (CONTROLE POSITIVO)").toBeGreaterThan(-1);


    const end = source.indexOf("return (fresh ?? updated)", start);
    const blockAudit = source.slice(start, end > -1 ? end : start + 700);



    expect(blockAudit).toMatch(/metadata[^\n]*{?[^}]*fields/);

    // lib/leads/valores-audit.ts fills (issue #1755).
    expect(blockAudit).toContain("valores");


    for (const keyOfValue of ["before", "after", "anterior", "_antes", "old_value", "previous"]) {
      expect(blockAudit, `o audit de lead.updated passou a guardar o valor (chave "${keyOfValue}")`).not.toContain(
        keyOfValue,
      );
    }
    for (const columnOfText of ["title:", "description:", "tags:", "custom_fields:"]) {
      expect(blockAudit, `a coluna de texto "${columnOfText}" virou chave do audit de lead.updated`).not.toContain(
        columnOfText,
      );
    }
  });
});
