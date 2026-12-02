import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/ai/useSkills", () => ({

  useSkills: (state: unknown) => ({ data: state }),
  useInstallSkill: () => ({ mutate: vi.fn(), isPending: false }),
  useUninstallSkill: () => ({ mutate: vi.fn(), isPending: false }),
  useImportSkill: () => ({ mutate: vi.fn(), isPending: false }),

  useSkill: () => ({ data: undefined, isLoading: false }),
  useSalvarSkill: () => ({ mutate: vi.fn(), isPending: false }),
  useSkillVersions: () => ({ data: [], isLoading: false }),
  useRestaurarSkill: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ usePermission: () => true }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { SkillsClient } from "@/app/app/ai/skills/_client";
import type { InstalledSkill, SkillsState } from "@/hooks/ai/useSkills";


const NOTICE =
  "There is a new version of this skill in the catalog. If you edited this copy, your changes stay only in the Version history: once you adopt it, the new catalog version becomes the active one. Review before adopting.";
const TITULO = "If you adopt the catalog version, this changes:";


function skillWithVersionNew(): InstalledSkill {
  return {
    name: "atendimento",
    description: "Atende o cliente pelo WhatsApp.",
    version_id: "v-copia-1",
    source: "catalog",
    versao_nova_catalogo: true,
    comparativo: {
      descricao_mudou: true,
      matcher_mudou: true,
      any_adicionadas: ["agendamento", "reatendimento"],
      any_removidas: ["legado"],
      tags_adicionadas: [],
      tags_removidas: [],
      corpo_mudou: true,
      linhas_adicionadas: 12,
      linhas_removidas: 3,
      mudou_em: ["descricao", "matcher", "corpo"],
      resumo: "descrição, palavras-chave e corpo mudaram",
    },
    updated_at: "2026-09-01T12:00:00.000Z",
  };
}

function panel(installed: InstalledSkill[]): SkillsState {
  return { installed, catalog: [], agentes_com_lista_propria: [] };
}

function pintar(installed: InstalledSkill[]) {
  return render(<SkillsClient initialState={panel(installed)} />);
}

describe("Skills panel — new version of the catalog reaches your eye", () => {
  it("the new version notice is visible in the skill with version_nova_catalogo", () => {
    pintar([skillWithVersionNew()]);

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adopt new version" })).toBeInTheDocument();
  });

  it(`the literal title «${TITULO}» appears when there is a comparative`, () => {
    pintar([skillWithVersionNew()]);

    expect(screen.getByText(TITULO)).toBeInTheDocument();
  });

  it("comparison counts arrive on the screen: keywords and line score", () => {
    pintar([skillWithVersionNew()]);


    expect(screen.getByText("+agendamento, reatendimento")).toBeInTheDocument();
    expect(screen.getByText("−legado")).toBeInTheDocument();

    expect(screen.getByText(/Procedimento \(corpo\):\s*\+12\s*−\s*3/)).toBeInTheDocument();
    expect(screen.getByText("• Descrição")).toBeInTheDocument();
  });

  it("skill without a new version receives neither warning nor title", () => {
    const updated = skillWithVersionNew();
    pintar([{ ...updated, versao_nova_catalogo: false, comparativo: null }]);

    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByText(TITULO)).toBeNull();
  });

  it("new version WITHOUT comparison: the warning continues and the title disappears", () => {
    const withoutComparativo = skillWithVersionNew();
    pintar([{ ...withoutComparativo, comparativo: null }]);

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByText(TITULO)).toBeNull();
  });

  it("only the field that changed is listed — changed_em does not become a complete list", () => {
    const onlyBody = skillWithVersionNew();
    onlyBody.comparativo = {
      ...onlyBody.comparativo!,
      mudou_em: ["corpo"],
      descricao_mudou: false,
      matcher_mudou: false,
    };
    pintar([onlyBody]);

    expect(screen.getByText(TITULO)).toBeInTheDocument();
    expect(screen.getByText(/Procedure \(body\)/)).toBeInTheDocument();
    expect(screen.queryByText("• Descrição")).toBeNull();
  });
});
