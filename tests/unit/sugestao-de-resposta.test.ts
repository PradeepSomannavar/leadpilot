import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  CODIGOS_DE_VETO_CONHECIDOS,
  motivoDaFalha,
  motivoDoVeto,
  sugestaoParaMostrar,
} from "@/lib/agent-engine/agent/sugestao-de-resposta";

type Sugestao = { id: string; status: string };
const s = (status: string, id = "d1"): Sugestao => ({ id, status });

describe("qual sugestão o painel mostra", () => {
  it("⛔ a REJEITADA sai da tela — é o defeito que travou a tela do dono", () => {
    expect(sugestaoParaMostrar([s("dismissed")])).toBeUndefined();
  });

  it("⛔ a OBSOLETA e a JÁ ENVIADA também saem", () => {
    // A enviada já aparece na conversa logo acima; repeti-la numa caixa
    // desabilitada diz duas vezes a mesma coisa.
    expect(sugestaoParaMostrar([s("stale")])).toBeUndefined();
    expect(sugestaoParaMostrar([s("sent")])).toBeUndefined();
  });

  it("CONTROLE: a que espera revisão CONTINUA aparecendo", () => {
    // Sem este caso, uma implementação que escondesse tudo passaria nos de cima
    // e apagaria o recurso inteiro — o erro em espelho, e o mais fácil de fazer.
    expect(sugestaoParaMostrar([s("pending")])?.status).toBe("pending");
  });

  it("CONTROLE: as intermediárias continuam aparecendo", () => {
    for (const vivo of ["generating", "approved", "sending"])
      expect(sugestaoParaMostrar([s(vivo)])?.status, vivo).toBe(vivo);
  });

  it("a que FALHOU continua aparecendo — ela é a única pista que sobra", () => {
    // Deliberado: o texto dela diz o que conferir. Esconder deixaria quem
    // atende sem nenhuma explicação para a sugestão que não veio.
    expect(sugestaoParaMostrar([s("failed")])?.status).toBe("failed");
  });

  it("⛔ NÃO ressuscita uma sugestão antiga quando a atual é rejeitada", () => {
    expect(sugestaoParaMostrar([s("dismissed", "novo"), s("pending", "velho")])).toBeUndefined();
  });

  it("sem sugestão nenhuma, painel neutro", () => {
    expect(sugestaoParaMostrar([])).toBeUndefined();
    expect(sugestaoParaMostrar(undefined)).toBeUndefined();
  });
});

describe("o que a tela diz quando a geração falha", () => {
  it("⛔ 'não há agente publicado' deixa de virar a frase genérica", () => {
    const m = motivoDaFalha(new Error("reply_no_agent"));
    expect(m.codigo).toBe("reply_no_agent");
    expect(m.acionavel).toBe(true);
    expect(m.texto).toMatch(/published/i);
  });

  it("⛔ 'contexto indisponível' diz as três causas reais", () => {
    const m = motivoDaFalha(new Error("reply_context_unavailable"));
    expect(m.codigo).toBe("reply_context_unavailable");
    expect(m.acionavel).toBe(true);
  });

  it("causa desconhecida NÃO finge saber, e promete o registro", () => {
    const m = motivoDaFalha(new Error("timeout do provedor"));
    expect(m.codigo).toBe("reply_unavailable");
    expect(m.acionavel).toBe(false);
    expect(m.texto).not.toMatch(/Confira a publicação/i);
  });

  it("não quebra com o que não é Error", () => {
    for (const estranho of [undefined, null, "texto solto", 42])
      expect(motivoDaFalha(estranho).codigo).toBe("reply_unavailable");
  });

  it("CONTROLE: as três frases são distintas — senão o conserto é só aparência", () => {
    const textos = [
      motivoDaFalha(new Error("reply_no_agent")).texto,
      motivoDaFalha(new Error("reply_context_unavailable")).texto,
      motivoDaFalha(new Error("outro")).texto,
    ];
    expect(new Set(textos).size).toBe(3);
  });
});

describe("a rota não volta a engolir a causa", () => {
  const ROTA = path.join(
    process.cwd(),
    "app",
    "api",
    "v1",
    "conversations",
    "[id]",
    "draft-reply",
    "route.ts",
  );
  const fonte = fs.readFileSync(ROTA, "utf8");

  it("⛔ nenhum `catch` sem nome — foi ele que descartou a causa", () => {
    expect(/catch\s*\{/.test(fonte), "há um `catch {` sem nome nesta rota").toBe(false);
  });

  it("⛔ a causa é REGISTRADA — senão o identificador na tela não leva a nada", () => {
    expect(fonte).toMatch(/logger\.error\(/);
  });

  it("CONTROLE: a cerca acima reprovaria mesmo — ela casa com a forma proibida", () => {
    // Guarda de vacuidade: se a expressão parasse de casar com qualquer coisa,
    // o caso de cima ficaria verde para sempre, inclusive com o defeito de volta.
    expect(/catch\s*\{/.test("try { x() } catch { }")).toBe(true);
  });
});

describe("o código do veto vira a causa em linguagem de quem opera", () => {
  it("todo código conhecido tem causa própria, com ação avaliada", () => {
    for (const codigo of CODIGOS_DE_VETO_CONHECIDOS) {
      const motivo = motivoDoVeto(codigo);
      expect(motivo, `sem tradução para ${codigo}`).not.toBeNull();
      expect(motivo!.codigo).toBe(codigo);
      expect(motivo!.texto.length, `texto curto demais em ${codigo}`).toBeGreaterThan(30);
      expect(typeof motivo!.acionavel).toBe("boolean");
    }
  });

  it("⛔ a afirmação CONTRADITA e a SEM APOIO não podem trocar de frase", () => {
    const contradita = motivoDoVeto("factual_claim_contradicted")!;
    const semApoio = motivoDoVeto("factual_claim_unsupported")!;

    expect(contradita.texto).not.toBe(semApoio.texto);
    expect(contradita.texto).toMatch(/The reply stated a fact that the reference material CONTRADICTS\./);
    expect(contradita.texto).not.toMatch(/The reply stated a fact with no support in the reference material\./);
    expect(semApoio.texto).toMatch(/no support in the reference material/);
    expect(semApoio.texto).not.toMatch(/CONTRADIZ/);
  });

  it("as causas DEFINITIVAS (opt-out, LGPD) não fingem ter ação local", () => {
    expect(motivoDoVeto("contato_bloqueado")!.acionavel).toBe(false);
    expect(motivoDoVeto("lgpd_anonymized")!.acionavel).toBe(false);
  });

  it("generation_failed abre pela falha de geração e não culpa provedor nem chave", () => {
    const texto = motivoDoVeto("generation_failed")!.texto;
    expect(texto).not.toMatch(/provedor|chave|tempo esgotado/i);
    expect(texto).toMatch(/^Suggestion generation failed, or the conversation context could not be assembled\./);
    expect(texto).toMatch(/Suggestion generation failed, or the conversation context could not be assembled\./);
  });

  it("⛔ 'o agente terminou sem propor resposta' (no_candidate) não vira erro de configuração", () => {
    const motivo = motivoDoVeto("no_candidate")!;
    expect(motivo.acionavel).toBe(true);
    expect(motivo.texto).toMatch(/it finished without proposing a reply and without any obstacle along the way\./);
    expect(motivo.texto).toMatch(/If you expected one, generate it again; otherwise, there's nothing to send\./);
    expect(motivo.texto).not.toMatch(/configura|falhou|erro/i);
    const motor = fs.readFileSync(
      path.join(__dirname, "../../lib/agent-engine/agent/inbound-turn.ts"),
      "utf8",
    );
    const desfecho = fs.readFileSync(
      path.join(__dirname, "../../lib/agent-engine/agent/desfecho-da-previa.ts"),
      "utf8",
    );
    expect(motor).toMatch(/desfechoSemCandidato\(\{/);
    expect(desfecho).toMatch(/code: 'no_candidate'/);
    // #3093: truncamento e teto de passos NÃO podem voltar a cair aqui — é o
    // defeito que esta suíte existe para não deixar renascer.
    expect(desfecho).toMatch(/code: 'output_truncated'/);
    expect(desfecho).toMatch(/code: 'max_steps_exhausted'/);
  });

  it("CONTROLE: código desconhecido e ausente devolvem null — o genérico fica", () => {
    expect(motivoDoVeto("veto_que_ainda_nao_existe")).toBeNull();
    expect(motivoDoVeto(null)).toBeNull();
    expect(motivoDoVeto(undefined)).toBeNull();
  });
});
