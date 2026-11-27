import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const HANDLER = path.join(RAIZ, "app/api/v1/leads/_handler.ts");

/** A frase que prometia o lugar inexistente — deve voltar a existir para o teste virar vermelho. */
const PROMESSA_ANTIGA = "Quem precisa do valor anterior tem `api_audit_log`";

/** A confissão que valeu enquanto NADA era guardado — hoje seria mentira. */
const CONFESSAO_VELHA = "O valor anterior NÃO é guardado em lugar nenhum";

/** A regra medida que a #1755 passou a vigiar: lista branca, não acesso geral. */
const REGRA_NOVA = /ANTES-E-DEPOIS SÓ DOS CAMPOS TIPADOS SEM PII|BEFORE-AND-AFTER OF ONLY THE TYPED FIELDS WITHOUT PII/;

describe("o comentário da timeline não promete o valor anterior", () => {
  it("diz a regra medida: antes-depois só dos campos tipados sem PII", () => {
    const fonte = fs.readFileSync(HANDLER, "utf8");
    expect(fonte).toMatch(REGRA_NOVA);
    // CONTROLE DE VACUIDADE: a frase de quando NADA era guardado também não
    // pode voltar — hoje ela seria mentira no sentido oposto.
    expect(fonte).not.toContain(CONFESSAO_VELHA);
    expect(fonte).not.toMatch(/the previous value is not stored anywhere/i);
  });

  it("não reaparece a promessa de que 'quem precisa do valor anterior tem api_audit_log'", () => {
    const fonte = fs.readFileSync(HANDLER, "utf8");
    expect(fonte).not.toContain(PROMESSA_ANTIGA);
    expect(fonte).not.toMatch(/valor anterior[^\n]{0,80}tem[^\n]{0,40}?api_audit_log/);
    expect(fonte).not.toMatch(/tem[^\n]{0,80}api_audit_log[^\n]*(registra a|guarda a)/);
    expect(fonte).not.toMatch(/(?:need|needs)[^\n]{0,80}previous value[^\n]{0,80}api_audit_log/i);
  });

  it("o audit de lead.updated leva os nomes e o par antes/depois da lista branca", () => {
    const fonte = fs.readFileSync(HANDLER, "utf8");
    // Ache o bloco `audit({ ... action: "lead.updated" ... metadata: {...} })`.
    const inicio = fonte.indexOf('action: "lead.updated"');
    expect(inicio, "a rota não audita lead.updated (CONTROLE POSITIVO)").toBeGreaterThan(-1);
    // O bloco acaba no `return` do handler: uma janela fixa de chars corria
    // para dentro do comentário da função seguinte e acusava palavra alheia.
    const fim = fonte.indexOf("return (fresh ?? updated)", inicio);
    const blocoAudit = fonte.slice(inicio, fim > -1 ? fim : inicio + 700);

    // O audit leva `fields` (os nomes)… (controle positivo: sem ele, sumir o
    // audit passaria o teste.)
    expect(blocoAudit).toMatch(/metadata[^\n]*{?[^}]*fields/);
    // …e o par antes/depois, que só a lista branca de
    // lib/leads/valores-audit.ts preenche (issue #1755).
    expect(blocoAudit).toContain("valores");

    // Nenhuma chave de valor fora daquela lista.
    for (const chaveDeValor of ["before", "after", "anterior", "_antes", "old_value", "previous"]) {
      expect(blocoAudit, `o audit de lead.updated passou a guardar o valor (chave "${chaveDeValor}")`).not.toContain(
        chaveDeValor,
      );
    }
    for (const colunaDeTexto of ["title:", "description:", "tags:", "custom_fields:"]) {
      expect(blocoAudit, `a coluna de texto "${colunaDeTexto}" virou chave do audit de lead.updated`).not.toContain(
        colunaDeTexto,
      );
    }
  });
});
