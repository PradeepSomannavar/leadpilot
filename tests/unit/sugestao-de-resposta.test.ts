import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  KNOWN_VETO_CODES,
  failureReason,
  vetoReason,
  suggestionToShow,
} from "@/lib/agent-engine/agent/sugestao-de-resposta";

type Suggestion = { id: string; status: string };
const s = (status: string, id = "d1"): Suggestion => ({ id, status });

describe("what suggestion does the panel show", () => {
  it("⛔ the REJECTED leaves the screen — it is the defect that blocked the owner's screen", () => {
    expect(suggestionToShow([s("dismissed")])).toBeUndefined();
  });

  it("⛔ OBSOLETE and ALREADY SENT also come out", () => {


    expect(suggestionToShow([s("stale")])).toBeUndefined();
    expect(suggestionToShow([s("sent")])).toBeUndefined();
  });

  it("CONTROL: the one awaiting review CONTINUES to appear", () => {


    expect(suggestionToShow([s("pending")])?.status).toBe("pending");
  });

  it("CONTROL: intermediaries continue to appear", () => {
    for (const alive of ["generating", "approved", "sending"])
      expect(suggestionToShow([s(alive)])?.status, alive).toBe(alive);
  });

  it("the one that FAILED keeps appearing — it's the only clue left", () => {


    expect(suggestionToShow([s("failed")])?.status).toBe("failed");
  });

  it("⛔ DO NOT resurrect an old suggestion when the current one is rejected", () => {
    expect(suggestionToShow([s("dismissed", "novo"), s("pending", "velho")])).toBeUndefined();
  });

  it("no suggestions, neutral panel", () => {
    expect(suggestionToShow([])).toBeUndefined();
    expect(suggestionToShow(undefined)).toBeUndefined();
  });
});

describe("what does the screen say when generation fails", () => {
  it("⛔ 'there is no published agent' stops becoming a generic phrase", () => {
    const m = failureReason(new Error("reply_no_agent"));
    expect(m.codigo).toBe("reply_no_agent");
    expect(m.acionavel).toBe(true);
    expect(m.texto).toMatch(/published/i);
  });

  it("⛔ 'context unavailable' tells the three real causes", () => {
    const m = failureReason(new Error("reply_context_unavailable"));
    expect(m.codigo).toBe("reply_context_unavailable");
    expect(m.acionavel).toBe(true);
  });

  it("unknown cause DOES NOT pretend to know, and promises to register", () => {
    const m = failureReason(new Error("timeout do provedor"));
    expect(m.codigo).toBe("reply_unavailable");
    expect(m.acionavel).toBe(false);
    expect(m.texto).not.toMatch(/Confira a publicação/i);
  });

  it("does not break with what is not Error", () => {
    for (const strange of [undefined, null, "texto solto", 42])
      expect(failureReason(strange).codigo).toBe("reply_unavailable");
  });

  it("CONTROL: the three phrases are distinct — otherwise the repair is just appearance", () => {
    const texts = [
      failureReason(new Error("reply_no_agent")).texto,
      failureReason(new Error("reply_context_unavailable")).texto,
      failureReason(new Error("outro")).texto,
    ];
    expect(new Set(texts).size).toBe(3);
  });
});

describe("the route does not swallow the cause again", () => {
  const ROUTE = path.join(
    process.cwd(),
    "app",
    "api",
    "v1",
    "conversations",
    "[id]",
    "draft-reply",
    "route.ts",
  );
  const source = fs.readFileSync(ROUTE, "utf8");

  it("⛔ no nameless `catch` — he was the one who ruled out the cause", () => {
    expect(/catch\s*\{/.test(source), "há um `catch {` sem nome nesta rota").toBe(false);
  });

  it("⛔ the cause is REGISTERED — otherwise the identifier on the screen leads to nothing", () => {
    expect(source).toMatch(/logger\.error\(/);
  });

  it("CONTROL: the fence above would really disapprove — it matches the prohibited shape", () => {


    expect(/catch\s*\{/.test("try { x() } catch { }")).toBe(true);
  });
});

describe("the veto code becomes the cause in the language of those who operate", () => {
  it("every known code has its own cause, with evaluated action", () => {
    for (const code of KNOWN_VETO_CODES) {
      const reason = vetoReason(code);
      expect(reason, `sem tradução para ${code}`).not.toBeNull();
      expect(reason!.codigo).toBe(code);
      expect(reason!.texto.length, `texto curto demais em ${code}`).toBeGreaterThan(30);
      expect(typeof reason!.acionavel).toBe("boolean");
    }
  });

  it("⛔ the CONTRADICTED statement and the UNSUPPORTED statement cannot exchange phrases", () => {
    const contradita = vetoReason("factual_claim_contradicted")!;
    const withoutSupport = vetoReason("factual_claim_unsupported")!;

    expect(contradita.texto).not.toBe(withoutSupport.texto);
    expect(contradita.texto).toMatch(/The reply stated a fact that the reference material CONTRADICTS\./);
    expect(contradita.texto).not.toMatch(/The reply stated a fact with no support in the reference material\./);
    expect(withoutSupport.texto).toMatch(/no support in the reference material/);
    expect(withoutSupport.texto).not.toMatch(/CONTRADIZ/);
  });

  it("DEFINITIVE causes (opt-out, LGPD) do not pretend to have local action", () => {
    expect(vetoReason("contato_bloqueado")!.acionavel).toBe(false);
    expect(vetoReason("lgpd_anonymized")!.acionavel).toBe(false);
  });

  it("generation_failed opens due to generation failure and does not blame provider or key", () => {
    const text = vetoReason("generation_failed")!.texto;
    expect(text).not.toMatch(/provedor|chave|tempo esgotado/i);
    expect(text).toMatch(/^Suggestion generation failed, or the conversation context could not be assembled\./);
    expect(text).toMatch(/Suggestion generation failed, or the conversation context could not be assembled\./);
  });

  it("⛔ 'the agent finished without proposing a response' (no_candidate) does not become a configuration error", () => {
    const reason = vetoReason("no_candidate")!;
    expect(reason.acionavel).toBe(true);
    expect(reason.texto).toMatch(/it finished without proposing a reply and without any obstacle along the way\./);
    expect(reason.texto).toMatch(/If you expected one, generate it again; otherwise, there's nothing to send\./);
    expect(reason.texto).not.toMatch(/configura|falhou|erro/i);
    const engine = fs.readFileSync(
      path.join(__dirname, "../../lib/agent-engine/agent/inbound-turn.ts"),
      "utf8",
    );
    const outcome = fs.readFileSync(
      path.join(__dirname, "../../lib/agent-engine/agent/desfecho-da-previa.ts"),
      "utf8",
    );
    expect(engine).toMatch(/noCandidateOutcome\(\{/);
    expect(outcome).toMatch(/code: 'no_candidate'/);


    expect(outcome).toMatch(/code: 'output_truncated'/);
    expect(outcome).toMatch(/code: 'max_steps_exhausted'/);
  });

  it("CONTROL: unknown and missing code returns null — the generic remains", () => {
    expect(vetoReason("veto_que_ainda_nao_existe")).toBeNull();
    expect(vetoReason(null)).toBeNull();
    expect(vetoReason(undefined)).toBeNull();
  });
});
