import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { SkillsState } from "@/hooks/ai/useSkills";

const scene = vi.hoisted(() => ({
  estado: null as unknown as SkillsState,
  toast: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: scene.toast, error: vi.fn(), info: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ usePermission: () => true }));


vi.mock("@/hooks/ai/useSkills", () => {
  const mutation = () => ({
    isPending: false,
    mutate: (arg: unknown, opts?: { onSuccess?: (r: unknown) => void }) =>
      opts?.onSuccess?.({ data: { name: "x" } }),
  });
  return {
    useSkills: () => ({ data: scene.estado }),
    useInstallSkill: mutation,
    useUninstallSkill: mutation,
    useImportSkill: mutation,
    useSkill: () => ({ data: undefined, isLoading: false }),
    useSalvarSkill: () => ({ mutate: vi.fn(), isPending: false }),
    useSkillVersions: () => ({ data: [], isLoading: false }),
    useRestaurarSkill: () => ({ mutate: vi.fn(), isPending: false }),
  };
});

import { SkillsClient, agentesSemASkill } from "@/app/app/ai/skills/_client";

const TEXT_OLD = "installed — it already applies to this organization's agents.";

function state(agents: SkillsState["agentes_com_lista_propria"]): SkillsState {
  return {
    installed: [],
    catalog: [
      { name: "agendamento", description: "Marca horário." },
      { name: "visita", description: "Agenda visita ao imóvel." },
    ],
    agentes_com_lista_propria: agents,
  };
}

function install(name: string) {
  render(<SkillsClient initialState={scene.estado} />);
  const item = screen.getByText(name).closest("li");
  if (!item) throw new Error(`skill ${name} não está no catálogo da tela`);
  const button = [...item.querySelectorAll("button")].find((b) => /Install/i.test(b.textContent ?? ""));
  if (!button) throw new Error("botão Instalar não achado");
  fireEvent.click(button);
  return String(scene.toast.mock.calls.at(-1)?.[0] ?? "");
}

beforeEach(() => {
  scene.toast.mockClear();
});

describe("warning when installing skill", () => {
  it("no agent with their own list → the text from before (control)", () => {
    scene.estado = state([]);
    expect(install("agendamento")).toBe(`Skill "agendamento" ${TEXT_OLD}`);
  });

  it("agent with his own list who does not have the skill is appointed, and the phrase 'applies to everyone' disappears", () => {
    scene.estado = state([{ id: "a-lia", name: "Lia", skill_names: ["visita"] }]);
    const notice = install("agendamento");
    expect(notice).toContain("Lia");
    expect(notice).not.toContain(TEXT_OLD);
  });

  it("agent whose list already has the skill is not mentioned", () => {
    scene.estado = state([{ id: "a-lia", name: "Lia", skill_names: ["visita"] }]);
    const notice = install("visita");
    expect(notice).not.toContain("Lia");
    expect(notice).toBe(`Skill "visita" ${TEXT_OLD}`);
  });
});

describe("agentesSemASkill", () => {
  it("only returns those who have their own list WITHOUT the skill", () => {
    expect(
      agentesSemASkill("agendamento", [
        { id: "1", name: "Lia", skill_names: ["visita"] },
        { id: "2", name: "Nina", skill_names: ["agendamento"] },
        { id: "3", name: "Bia", skill_names: [] },
      ]),
    ).toEqual(["Lia", "Bia"]);
  });
});
