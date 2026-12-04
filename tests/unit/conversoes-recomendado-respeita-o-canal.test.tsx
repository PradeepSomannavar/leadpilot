import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }),
}));
vi.mock("@/app/actions/settings/salvarRegrasDeConversaoMeta", () => ({
  salvarRegrasDeConversaoMeta: vi.fn(),
}));

import { RegrasDeConversaoMeta } from "@/app/app/settings/conversoes/_regrasMeta";
import type { EtapaAberta } from "@/app/app/settings/conversoes/_regrasGoogle";
import {
  EVENTOS_DE_ETAPA_NO_CANAL,
  eventoRecomendadoParaMeta,
} from "@/lib/conversoes/regras-meta";

const QUALIFICATION: EtapaAberta = {
  id: "et-qualificacao",
  nome: "Qualificação",
  funil: "Comercial",
  primeira: false,
};
const BUDGET: EtapaAberta = {
  id: "et-orcamento",
  nome: "Orçamento enviado",
  funil: "Comercial",
  primeira: false,
};

function open(connectionDirect: boolean) {
  return render(
    <RegrasDeConversaoMeta
      etapas={[QUALIFICATION, BUDGET]}
      regras={[]}
      idioma="en"
      conexaoDireta={connectionDirect}
    />,
  );
}

const switchOfStage = (id: string) =>
  within(screen.getByTestId(`regra-meta-${id}`)).getByRole("switch");

const eventOfStage = (id: string) =>
  within(screen.getByTestId(`regra-meta-${id}`)).getByLabelText("Event sent to Meta");

const useRecommended = () =>
  fireEvent.click(screen.getByRole("button", { name: "Use the recommended setup" }));

describe("suggestion does not recommend dead end event (#2890)", () => {
  it.each([
    ["Qualified lead", "QualifiedLead"],
    ["Interessado", "QualifiedLead"],
    ["Diagnostics", "QualifiedLead"],
    ["Cliente qualificado", "QualifiedLead"],
  ])(
    "⭐ no direct connection, stage name %s suggests QualifiedLead — the channel passes it on",
    (name, expected) => {
      expect(eventoRecomendadoParaMeta(name, false)).toBe(expected);
    },
  );

  it.each([
    ["ORÇAMENTO ENVIADO", "InitiateCheckout"],
    ["Proposal", "InitiateCheckout"],
    ["VISITA AGENDADA", "LeadSubmitted"],
  ])(
    "without direct connection, step name %s continues to suggest the channel event",
    (name, expected) => {
      expect(eventoRecomendadoParaMeta(name, false)).toBe(expected);
    },
  );

  it.each([
    ["Qualified lead", "QualifiedLead"],
    ["ORÇAMENTO ENVIADO", "InitiateCheckout"],
    ["VISITA AGENDADA", "LeadSubmitted"],
  ])(
    "with direct connection, the behavior is as usual: %s → %s",
    (name, expected) => {
      expect(eventoRecomendadoParaMeta(name, true)).toBe(expected);
    },
  );

  it("stage without recognizable name is left without suggestion", () => {
    expect(eventoRecomendadoParaMeta("New", false)).toBeNull();
  });

  it("no direct connection, no suggestion is outside the channel list", () => {


    expect(eventoRecomendadoParaMeta("Qualificação", false)).toBe("QualifiedLead");
    for (const name of [
      "Qualificação",
      "Qualified lead",
      "Interessado",
      "Diagnostics",
      "Orçamento enviado",
      "Proposal",
      "Visita agendada",
    ]) {
      const suggestion = eventoRecomendadoParaMeta(name, false);
      if (suggestion === null) continue;
      expect(
        (EVENTOS_DE_ETAPA_NO_CANAL as readonly string[]).includes(suggestion),
        `sem conexão direta, ${name} sugeriria ${suggestion}, que o canal não repassa`,
      ).toBe(true);
    }
  });
});

describe("the \"Use recommended\" button respects the channel (#2890)", () => {
  it("⭐ without direct connection: connect the qualification stage with QualifiedLead, and the budget stage with InitiateCheckout", () => {
    open(false);



    expect(screen.getByTestId("regras-meta-por-etapa")).toBeInTheDocument();
    expect(switchOfStage(QUALIFICATION.id)).not.toBeChecked();
    expect(switchOfStage(BUDGET.id)).not.toBeChecked();

    useRecommended();

    expect(switchOfStage(QUALIFICATION.id)).toBeChecked();
    expect(eventOfStage(QUALIFICATION.id)).toHaveValue("QualifiedLead");
    expect(
      screen.queryByTestId(`aviso-evento-fora-do-canal-${QUALIFICATION.id}`),
      "a recomendação ligou a etapa e, no mesmo instante, avisou que ela não tem saída",
    ).toBeNull();
    expect(switchOfStage(BUDGET.id)).toBeChecked();
    expect(eventOfStage(BUDGET.id)).toHaveValue("InitiateCheckout");
  });

  it("with direct connection: the button connects the qualification step with QualifiedLead, as always", () => {
    open(true);
    useRecommended();

    expect(switchOfStage(QUALIFICATION.id)).toBeChecked();
    expect(eventOfStage(QUALIFICATION.id)).toHaveValue("QualifiedLead");
    expect(switchOfStage(BUDGET.id)).toBeChecked();
    expect(eventOfStage(BUDGET.id)).toHaveValue("InitiateCheckout");
  });
});
