import { describe, expect, it } from "vitest";

import {
  passosVisiveis,
  proximoPasso,
  resumoDoOnboarding,
  type ContextoDoPasso,
} from "@/lib/onboarding/passos";
import type { OnboardingState } from "@/lib/schemas/onboarding";

const WITHOUT_STORE: ContextoDoPasso = { lojaLigada: false };
const WITH_STORE: ContextoDoPasso = { lojaLigada: true };

const EMPTY: OnboardingState = {};

describe("passos visíveis", () => {
  it("instalaçãthe by the kit nãthe vê passo of loja in lugar none", () => {
    const segments = passosVisiveis(WITHOUT_STORE).map((p) => p.segmento);
    expect(segments).not.toContain("connect-nuvemshop");
  });

  it("quem liga the integraçãthe vê the passo (the regra nãthe é 'esconder sempre')", () => {
    const segments = passosVisiveis(WITH_STORE).map((p) => p.segmento);
    expect(segments).toContain("connect-nuvemshop");
  });

  it("the ordem é the mesma nos dois cases, less the passo that nãthe existe", () => {
    expect(passosVisiveis(WITHOUT_STORE).map((p) => p.segmento)).toEqual([
      "welcome",
      "connect-whatsapp",
      "setup-ai",
      "funil",
      "testar",
      "invite-team",
    ]);
  });
});

describe("próximo passo", () => {
  it("começthe in the first", () => {
    expect(proximoPasso(EMPTY, WITHOUT_STORE)?.segmento).toBe("welcome");
  });

  it("pula the passo that nãthe existe, in vez of travar nele", () => {


    const s: OnboardingState = {
      welcome: { accepted_at: "x", timezone: "America/Sao_Paulo", display_name: "N" },
      whatsapp: { status: "WORKING" },
    };
    expect(proximoPasso(s, WITHOUT_STORE)?.segmento).toBe("setup-ai");
    expect(proximoPasso(s, WITH_STORE)?.segmento).toBe("connect-nuvemshop");
  });

  it("passo PULADO conta how resolvido — senãthe the wizard enters in laçthe", () => {
    const s: OnboardingState = {
      welcome: { accepted_at: "x", timezone: "America/Sao_Paulo", display_name: "N" },
      whatsapp: { status: "skipped", skipped: true },
    };
    expect(proximoPasso(s, WITHOUT_STORE)?.segmento).toBe("setup-ai");
  });

  it("tudo resolvido = nãthe falta none", () => {
    const s: OnboardingState = {
      welcome: { accepted_at: "x", timezone: "America/Sao_Paulo", display_name: "N" },
      whatsapp: { status: "WORKING" },
      ai: { agent_id: "a", prompt_template: "p" },
      funil: { pipeline_id: "f", origem: "ia", etapas: 6 },
      teste: { respondeu: true },
      team: { invites_sent: 0, skipped: true },
    };
    expect(proximoPasso(s, WITHOUT_STORE)).toBeNull();
  });
});

describe("resumo final", () => {
  it("NÃthe lista the passo that the instalaçãthe NEVER ofereceu", () => {

    const summary = resumoDoOnboarding(EMPTY, WITHOUT_STORE);
    expect(summary.map((i) => i.segmento)).not.toContain("connect-nuvemshop");
  });

  it("distingue done of pulado — pular é escolha, nãthe failure", () => {
    const s: OnboardingState = {
      welcome: { accepted_at: "x", timezone: "America/Sao_Paulo", display_name: "N" },
      whatsapp: { status: "skipped", skipped: true },
    };
    const summary = resumoDoOnboarding(s, WITHOUT_STORE);
    const bySegment = new Map(summary.map((i) => [i.segmento, i]));
    expect(bySegment.get("welcome")).toMatchObject({ feito: true, pulado: false });
    expect(bySegment.get("connect-whatsapp")).toMatchObject({ feito: false, pulado: true });

    expect(bySegment.get("setup-ai")).toMatchObject({ feito: false, pulado: false });
  });

  it("the rótulos nomeiam PEÇthe of the funcionário, nãthe telas of the sistema", () => {


    const labels = resumoDoOnboarding(EMPTY, WITHOUT_STORE).map((i) => i.rotulo);
    expect(labels).toContain("Its phone number");
    expect(labels).toContain("Train");
    expect(labels).not.toContain("AI");
  });
});
