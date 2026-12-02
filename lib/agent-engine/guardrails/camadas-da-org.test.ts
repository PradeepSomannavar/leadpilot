import { describe, expect, it } from "vitest";

import type { Env } from "../env";
import { turnKnobsFromEnv } from "../agent/turn-knobs";

import { camadaLigada, camadasEfetivas, escolhaDasLinhas, padraoDasCamadasNoAmbiente } from "./camadas-da-org";


const workerRunsManipulation = (env: Partial<Env>) =>
  camadaLigada(null, turnKnobsFromEnv(env as Env).jailbreak !== undefined);

describe("layer defaults outside the worker", () => {
  it.each([
    ["sem JAILBREAK_CLASSIFIER_MODEL", {}],
    ["com JAILBREAK_CLASSIFIER_MODEL", { JAILBREAK_CLASSIFIER_MODEL: "anthropic/claude-haiku-4-5" }],
  ])("manipulation, %s: the screen matches worker behavior", (_case, env) => {
    expect(padraoDasCamadasNoAmbiente(env).jailbreak).toBe(workerRunsManipulation(env));
  });

  it("the organization choice overrides the default and unknown layers are ignored", () => {
    const rows = [
      { layer: "jailbreak", enabled: false },
      { layer: "camada_de_uma_versao_futura", enabled: true },
    ];
    expect(escolhaDasLinhas(rows)).toEqual({
      promessa_semantica: null,
      jailbreak: false,
      afirmacao_clinica: null,
    });
    expect(
      camadasEfetivas(rows, { promessa_semantica: true, jailbreak: true, afirmacao_clinica: false }),
    ).toEqual({
      promessa_semantica: true,
      jailbreak: false,
      afirmacao_clinica: false,
    });
    expect(
      camadasEfetivas([], { promessa_semantica: false, jailbreak: true, afirmacao_clinica: false }),
    ).toEqual({
      promessa_semantica: false,
      jailbreak: true,
      afirmacao_clinica: false,
    });
  });

  it("clinical claims default off without an environment variable: only the organization enables them", () => {

    expect(padraoDasCamadasNoAmbiente({ PROMISE_SEMANTIC_ENABLED: "true" }).afirmacao_clinica).toBe(false);
    expect(camadasEfetivas([{ layer: "afirmacao_clinica", enabled: true }]).afirmacao_clinica).toBe(true);
  });
});
