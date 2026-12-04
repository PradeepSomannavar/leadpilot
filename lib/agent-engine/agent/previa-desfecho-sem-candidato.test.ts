import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  noCandidateOutcome,
  previewNeedsSilentTurnCorrection,
  stepCapReached,
} from "./desfecho-da-previa";
import { vetoReason, hasSuggestionForAttendant } from "./sugestao-de-resposta";

const withoutCandidate = (over: Partial<Parameters<typeof noCandidateOutcome>[0]> = {}) =>
  noCandidateOutcome({
    candidatos: 0,
    impedimentos: 0,
    saidaTruncada: false,
    tetoDePassosAtingido: false,
    ...over,
  });

describe("each stop cause has its own code (#3093)", () => {
  it("⛔ TRUNCATION (finish_reason = length) becomes `output_truncated`, not `no_candidate`", () => {
    const d = withoutCandidate({ saidaTruncada: true });
    expect(d?.code).toBe("output_truncated");


    expect(vetoReason(d!.code)!.texto).toMatch(/Generating the suggestion was cut off at the reply length limit and stopped before proposing anything\./i);
  });

  it("⛔ STEP CAP becomes `max_steps_exhausted`, not `no_candidate`", () => {
    const d = withoutCandidate({


      tetoDePassosAtingido: stepCapReached({
        passosUsados: 10,
        maxSteps: 10,
        finishReason: "tool-calls",
      }),
    });
    expect(d?.code).toBe("max_steps_exhausted");
    expect(vetoReason(d!.code)!.texto).toMatch(/The agent used up the configured step cap on lookups and finished without proposing a reply\./i);
  });

  it("⛔ neither stop falls into `no_candidate`, the issue's defect", () => {


    expect(withoutCandidate({ saidaTruncada: true })?.code).not.toBe("no_candidate");
    expect(withoutCandidate({ tetoDePassosAtingido: true })?.code).not.toBe("no_candidate");
  });

  it("the DECISION not to reply is the remaining case, named `no_candidate`", () => {


    expect(withoutCandidate()?.code).toBe("no_candidate");
    expect(vetoReason("no_candidate")!.texto).toMatch(/The agent decided not to reply:/);
  });

  it("truncation takes precedence over step cap", () => {


    expect(withoutCandidate({ saidaTruncada: true, tetoDePassosAtingido: true })?.code).toBe(
      "output_truncated",
    );
  });

  it("`tetoDePassosAtingido` reports only when the loop STOPPED at the cap", () => {

    expect(
      stepCapReached({ passosUsados: 10, maxSteps: 10, finishReason: "stop" }),
    ).toBe(false);
    expect(
      stepCapReached({ passosUsados: 3, maxSteps: 10, finishReason: "tool-calls" }),
    ).toBe(false);
    expect(stepCapReached({ passosUsados: 0, maxSteps: 0, finishReason: "tool-calls" })).toBe(
      false,
    );
  });
});

describe("LOOSE TEXT receives silent-turn correction in preview too (#3093)", () => {
  it("⛔ model writes outside send_message: preview requests the SAME correction", () => {
    expect(
      previewNeedsSilentTurnCorrection({
        textoEscrito: "Perfeito, qual o endereço de entrega?",
        candidatos: 0,
        tentativasDeEnvio: 0,
      }),
    ).toBe(true);
  });

  it("silence WITHOUT text is an existing decision and incurs no model call", () => {


    for (const empty of ["", "   \n  "])
      expect(
        previewNeedsSilentTurnCorrection({
          textoEscrito: empty,
          candidatos: 0,
          tentativasDeEnvio: 0,
        }),
        JSON.stringify(empty),
      ).toBe(false);
  });

  it("an accepted candidate needs no correction; the reply is already ready", () => {
    expect(
      previewNeedsSilentTurnCorrection({
        textoEscrito: "texto solto",
        candidatos: 1,
        tentativasDeEnvio: 1,
      }),
    ).toBe(false);
  });
});

describe("PROPOSAL without reply is not `failed` (#3093, case 2)", () => {
  it("⛔ proposals only, without reply: draft still has an offer", () => {


    expect(
      hasSuggestionForAttendant("", [{ tool: "request_human_handoff", arguments: {} }], "no_candidate"),
    ).toBe(true);
    expect(hasSuggestionForAttendant("", [{ tool: "save_lead_note", arguments: {} }], null)).toBe(true);
  });

  it("⛔ veto + proposal remains `failed` and displays the veto reason", () => {
    const proposal = [{ tool: "save_lead_note", arguments: {} }];
    expect(hasSuggestionForAttendant("", proposal, "contato_bloqueado")).toBe(false);
    expect(hasSuggestionForAttendant("", proposal, "lgpd_anonymized")).toBe(false);
    expect(hasSuggestionForAttendant("", proposal, "messaging_window_closed")).toBe(false);
  });

  it("⛔ output_truncated / max_steps_exhausted + proposal remain `failed`", () => {
    const proposalLocal = [{ tool: "update_lead_state", arguments: {} }];
    expect(hasSuggestionForAttendant("", proposalLocal, "output_truncated")).toBe(false);
    expect(hasSuggestionForAttendant("", proposalLocal, "max_steps_exhausted")).toBe(false);
  });

  it("CONTROL: no reply AND no proposal remains `failed`; nothing to offer", () => {
    expect(hasSuggestionForAttendant("", [], "no_candidate")).toBe(false);
    expect(hasSuggestionForAttendant("   ", [], null)).toBe(false);
    expect(hasSuggestionForAttendant("", null, "no_candidate")).toBe(false);
    expect(hasSuggestionForAttendant("", undefined, undefined)).toBe(false);
  });
});

describe("CONTROL: preview with a reply remains completed", () => {
  it("accepted candidate adds no outcome", () => {


    expect(withoutCandidate({ candidatos: 1 }) ).toBeNull();
  });

  it("existing blocker is not overwritten with another outcome", () => {


    expect(withoutCandidate({ impedimentos: 1 })).toBeNull();
    expect(withoutCandidate({ impedimentos: 1, saidaTruncada: true })).toBeNull();
  });

  it("a replying preview keeps the draft outside `failed`", () => {
    expect(hasSuggestionForAttendant("Olá, posso ajudar?", [], null)).toBe(true);
  });
});

describe("engine and screen use THESE decisions", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

  it("draft preview is wired to silent-turn correction", () => {
    const engine = read("lib/agent-engine/agent/inbound-turn.ts");


    expect(engine).toMatch(/preview\?\.kind === 'assisted'/);
    expect(engine).toMatch(/previaPedeCorrecaoDoTurnoMudo\(\{/);
    expect(engine).toMatch(/CORRECAO_DO_TURNO_MUDO/);
  });

  it("preview outcome is decided by the module, not an isolated turn `if`", () => {
    const engineLocal = read("lib/agent-engine/agent/inbound-turn.ts");
    expect(engineLocal).toMatch(/desfechoSemCandidato\(\{/);
    expect(engineLocal).toMatch(/tetoDePassosAtingido\(\{/);
  });

  it("truncated or capped correction means failure, not a decision", () => {

    const engineLocal2 = read("lib/agent-engine/agent/inbound-turn.ts");
    expect(engineLocal2).toMatch(/saidaTruncada: saidaTruncada \|\| correcaoTruncou/);
    expect(engineLocal2).toMatch(/tetoNaCorrecao = tetoDePassosAtingido\(\{/);
    expect(engineLocal2).toMatch(/\}\) \|\| tetoNaCorrecao/);
  });

  it("the offer determines draft status IN SQL, using one rule", () => {
    const drafts = read("lib/agent-engine/agent/reply-drafts.ts");
    expect(drafts).toMatch(
      /temOfertaAoAtendente\(body, result\.proposals, result\.impediments\[0\]\?\.code\)/,
    );
    expect(drafts).toMatch(/when \$4::boolean then 'pending' else 'failed'/);
  });
});
