import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { motivoDoMeet, semSegredos } from "@/lib/agenda/motivo-do-meet";

describe("o motivo da recusa chega inteiro à tela", () => {
  it("⛔ `meet_conversation_stale` — o caso medido em produção", () => {
    const m = motivoDoMeet({ message: "meet_conversation_stale" });
    expect(m.codigo).toBe("meet_conversation_stale");
    expect(m.texto).toMatch(/The support handling this conversation changed\./i);
  });

  it("⛔ a recusa NÃO menciona link — compromisso presencial não tem nenhum (#2188)", () => {
    const m = motivoDoMeet({ message: "meet_conversation_stale" });
    expect(m.texto).not.toMatch(/link/i);
    expect(m.texto).toMatch(/The support handling this conversation changed\./i);
    expect(m.texto).toMatch(/Choose the current conversation and authorize sending again\./i);
  });

  it("⛔ e ele NÃO volta como 5xx — é isto que acaba com os 20 segundos", () => {
    // O cliente repete automaticamente em 5xx. Uma recusa de regra devolvida
    // como 500 vira três tentativas idênticas e três recusas idênticas.
    const m = motivoDoMeet({ message: "meet_conversation_stale" });
    expect(m.status).toBe(409);
    expect(m.status).toBeLessThan(500);
    expect(m.naoRepetir).toBe(true);
  });

  it("⛔ `meet_stale` NÃO é confundido com `meet_conversation_stale`", () => {
    expect(motivoDoMeet({ message: "meet_stale" }).codigo).toBe("meet_stale");
    expect(motivoDoMeet({ message: "meet_conversation_stale" }).codigo).toBe(
      "meet_conversation_stale",
    );
  });

  it("os três motivos de `42501` param de virar a MESMA frase", () => {
    const frases = [
      motivoDoMeet({ message: "meet_forbidden" }).texto,
      motivoDoMeet({ message: "meet_mfa_required" }).texto,
      motivoDoMeet({ message: "meet_conversation_unavailable" }).texto,
    ];
    expect(new Set(frases).size).toBe(3);
    expect(frases[1]).toMatch(/Confirm two-step verification in this session to send the link\./i);
  });

  it("lê o motivo também quando ele vem dentro de uma mensagem maior", () => {
    // O erro chega pelo PostgREST embrulhado; o nome aparece no meio do texto.
    const m = motivoDoMeet({
      message: 'erro ao executar RPC: meet_conversation_stale (PL/pgSQL linha 28)',
    });
    expect(m.codigo).toBe("meet_conversation_stale");
  });

  it("cai no SQLSTATE quando o nome não vem — degrau que já existia", () => {
    expect(motivoDoMeet({ code: "40001" }).status).toBe(409);
    expect(motivoDoMeet({ code: "42501" }).status).toBe(403);
  });

  it("⛔ `PT409` — o código que a casa usa para recusa permanente", () => {
    const m = motivoDoMeet({ code: "PT409" });
    expect(m.status).toBe(409);
    expect(m.naoRepetir).toBe(true);
  });

  it("⛔ `55P03` — a espera pela trava estourou o prazo do PAPEL, e não some em 500", () => {
    const m = motivoDoMeet({ code: "55P03" });
    expect(m.codigo).toBe("meet_ocupado");
    expect(m.status).toBe(409);
    expect(m.naoRepetir).toBe(true);
  });

  it("CONTROLE: o nome vence o SQLSTATE quando os dois vêm", () => {
    // Um erro de `meet_mfa_required` carimbado com 42501 tem de dizer "duas
    // etapas", não a frase genérica dos três motivos do 42501.
    const m = motivoDoMeet({ message: "meet_mfa_required", code: "42501" });
    expect(m.codigo).toBe("mfa_required");
    expect(m.texto).toMatch(/Confirm two-step verification in this session to send the link\./i);
  });

  it("CONTROLE: erro DESCONHECIDO continua 500 e continua repetindo", () => {
    for (const estranho of [{}, { message: "connection reset" }, null, undefined, "texto"]) {
      const m = motivoDoMeet(estranho);
      expect(m.codigo).toBe("internal_error");
      expect(m.status).toBe(500);
      expect(m.naoRepetir).toBe(false);
    }
  });

  it("⛔ `meet_ocupado` — o atendimento está travado neste instante", () => {
    const m = motivoDoMeet({ message: "meet_ocupado" });
    expect(m.codigo).toBe("meet_ocupado");
    expect(m.texto).toMatch(/This client is being helped right now\./i);
  });

  it("⛔ e ele NAO repete — repetir e o que alimentava a fila", () => {
    const m = motivoDoMeet({ message: "meet_ocupado" });
    expect(m.status).toBe(409);
    expect(m.naoRepetir).toBe(true);
  });

  it("todo motivo conhecido tem frase própria — senão o conserto é aparência", () => {
    const nomes = [
      "meet_conversation_stale",
      "meet_stale",
      "google_conflict_requires_choice",
      "meet_conversation_unavailable",
      "meet_mfa_required",
      "meet_forbidden",
      "meet_action_invalid",
      "meet_ocupado",
    ];
    const frases = nomes.map((n) => motivoDoMeet({ message: n }).texto);
    expect(new Set(frases).size).toBe(nomes.length);
  });
});

describe("o motivo vai para o log SEM segredo, mas vai", () => {
  it("⛔ o link da reunião não sobrevive à redação", () => {
    expect(semSegredos("falhou em https://meet.google.com/secret?token=private ao gravar")).toBe(
      "falhou em [link] ao gravar",
    );
  });

  it("⛔ e nenhum outro endereço também — o segredo pode estar na query", () => {
    expect(semSegredos("POST https://api.exemplo.com/x?key=abc 500")).toBe("POST [link] 500");
  });

  it("o resto da frase SOBREVIVE — é ele que permite diagnosticar", () => {
    expect(semSegredos("fetch failed: ECONNREFUSED")).toBe("fetch failed: ECONNREFUSED");
  });

  it("erro sem mensagem não vira a string 'undefined'", () => {
    expect(semSegredos(undefined)).toBe(null);
    expect(semSegredos("")).toBe(null);
  });

  it("CONTROLE: a redação não é vacuidade — texto sem link passa inteiro", () => {
    const frase = "meet_conversation_stale (PL/pgSQL linha 28)";
    expect(semSegredos(frase)).toBe(frase);
  });
});

describe("a rota não volta a apagar o motivo ao registrar", () => {
  const ROTA = path.join(
    process.cwd(),
    "app",
    "api",
    "v1",
    "agenda",
    "agendamentos",
    "[id]",
    "google",
    "meet",
    "_action.ts",
  );
  const fonte = fs
    .readFileSync(ROTA, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

  it('⛔ nenhum `code: "internal_error"` fixo no registro', () => {
    expect(/code:\s*"internal_error"/.test(fonte), "há um código fixo no registro").toBe(false);
  });

  it("⛔ registra o MOTIVO derivado e o SQLSTATE", () => {
    expect(fonte).toMatch(/code:\s*motivo\.codigo/);
    expect(fonte).toMatch(/sqlstate:/);
  });

  it("⛔ e NUNCA a mensagem crua — ela pode carregar o LINK DA REUNIÃO", () => {
    expect(fonte).toMatch(/mensagem:\s*semSegredos\(/);
    expect(/mensagem:\s*error\.message/.test(fonte), "mensagem crua no log").toBe(false);
    expect(/erro:\s*error instanceof Error/.test(fonte), "mensagem crua no log").toBe(false);
  });

  it("CONTROLE: esta cerca casa com a forma proibida em código de verdade", () => {
    // Sem isto, uma expressão que parasse de casar deixaria o caso acima verde
    // para sempre — inclusive com o vazamento de volta.
    expect(/error\.message/.test("{ erro: error.message }")).toBe(true);
  });

  it("CONTROLE: a cerca casa com a forma proibida em código de verdade", () => {
    // Guarda de vacuidade: se a expressão parasse de casar com qualquer coisa,
    // o caso de cima ficaria verde para sempre — inclusive com o defeito de volta.
    expect(/code:\s*"internal_error"/.test('{ code: "internal_error" }')).toBe(true);
  });

  it("CONTROLE: e a limpeza NÃO come código de verdade junto com o comentário", () => {
    // O risco do conserto acima: uma limpeza gulosa apagaria o próprio código
    // que precisa ser vigiado, e a cerca ficaria verde por não ter o que ler.
    expect(fonte).toMatch(/logger\.error\(/);
    expect(fonte).toMatch(/motivoDoMeet\(/);
  });
});
