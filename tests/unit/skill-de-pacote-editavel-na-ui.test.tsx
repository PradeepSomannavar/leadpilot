import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { salvar: save } = vi.hoisted(() => ({
  salvar: { mutate: vi.fn(), isPending: false },
}));

vi.mock("@/hooks/ai/useSkills", () => ({
  useSkill: vi.fn(),
  useSalvarSkill: vi.fn(() => save),
  useSkillVersions: vi.fn(() => ({ data: [], isLoading: false })),
  useRestaurarSkill: vi.fn(() => ({ isPending: false })),
}));


vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { EditorDeSkill } from "@/app/app/ai/skills/_components/EditorDeSkill";
import { useSkill } from "@/hooks/ai/useSkills";

const MANIFEST = [
  { path: "references/tabela.md", size: 12, sha256: "a", kind: "reference" },
  { path: "assets/capa.png", size: 3, sha256: "b", kind: "asset" },
];


function skillOfPackage() {
  return {
    data: {
      name: "catalogo",
      description: "Como apresentar o catálogo.",
      body: "# Catálogo\n- mostre as motos",
      matcher: { any_keywords: ["moto"] },
      version_id: "v1",
      updated_at: "2026-09-19T00:00:00Z",
      tem_arquivos_do_pacote: true,
      arquivos_do_pacote: MANIFEST.map((m) => m.path),
    },
    isLoading: false,
    isError: false,
    isSuccess: true,
  };
}


function skillWithoutPackage() {
  return {
    data: {
      name: "manual",
      description: "Venda consultiva.",
      body: "Escute antes de vender.",
      matcher: { any_keywords: ["venda"] },
      version_id: "v9",
      tem_arquivos_do_pacote: false,
      arquivos_do_pacote: [],
    },
    isLoading: false,
    isError: false,
    isSuccess: true,
  };
}

function open(skill: unknown) {
  vi.mocked(useSkill).mockReturnValue(skill as never);
  return render(<EditorDeSkill nome="catalogo" aberto aoMudarAberto={() => undefined} />);
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("package skill — text is editable (the defect of #2047)", () => {
  it("Save is not disabled and saves the new description", () => {
    open(skillOfPackage());

    const button = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

    expect(button.disabled).toBe(false);



    const description = document.querySelector("#skill-desc") as HTMLInputElement;
    expect(description).not.toBeNull();
    fireEvent.change(description, { target: { value: "Catálogo 2027." } });
    fireEvent.click(button);

    expect(save.mutate).toHaveBeenCalledTimes(1);
    expect(save.mutate).toHaveBeenCalledWith(
      {
        name: "catalogo",
        body: {
          description: "Catálogo 2027.",
          body: "# Catálogo\n- mostre as motos",
          matcher: { any_keywords: ["moto"] },
        },
      },
      expect.anything(),
    );
  });

  it("the three text boxes remain typeable", () => {
    open(skillOfPackage());
    for (const id of ["#skill-desc", "#skill-kw", "#skill-body"]) {
      const field = document.querySelector(id) as HTMLInputElement | HTMLTextAreaElement;
      expect(field, `${id} sumiu ou veio travado`).not.toBeNull();
      expect(field.disabled).toBe(false);
      fireEvent.change(field, { target: { value: "novo valor" } });
      expect(field.value).toBe("novo valor");
    }
  });
});

describe("package skill — structural editing remains blocked, and the screen tells you why", () => {
  it("shows package files as read-only", () => {
    open(skillOfPackage());
    expect(screen.getByText("references/tabela.md")).toBeInTheDocument();
    expect(screen.getByText("assets/capa.png")).toBeInTheDocument();
    expect(screen.getByText(/read-only/i)).toBeInTheDocument();
  });

  it("explains that changing the file is for a new .zip, and not for this screen", () => {
    open(skillOfPackage());
    expect(screen.getByText(/To add, replace or remove a file, build the package again and upload the \.zip — this screen only saves text\./i)).toBeInTheDocument();


    expect(screen.queryByText(/Para mudar o texto, edite o pacote/)).toBeNull();
  });

  it("the explanation does not appear in skills without packages", () => {
    open(skillWithoutPackage());
    expect(screen.queryByText(/envie o \.zip/i)).toBeNull();
    expect(screen.queryByText("references/tabela.md")).toBeNull();
  });
});

describe("the lock that truly continues — the ceiling of lines", () => {
  it("body above 200 lines disables Save", () => {
    const packageValue = skillOfPackage();
    packageValue.data.body = Array.from({ length: 201 }, (_, i) => `linha ${i}`).join("\n");
    open(packageValue);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(save.mutate).not.toHaveBeenCalled();
  });
});

function skillWithoutMatcher() {
  return {
    data: {
      name: "reescreve-prosa",
      description: "Reescreve texto com cara de IA.",
      body: "# Passo a passo\nReescreva o texto.",
      matcher: {},
      version_id: "v1",
      updated_at: "2026-09-19T00:00:00Z",
      tem_arquivos_do_pacote: true,
      arquivos_do_pacote: ["references/tom.md"],
    },
    isLoading: false,
    isError: false,
    isSuccess: true,
  };
}

describe("skill WITHOUT matcher — editor opens and saves with empty matcher (#4458)", () => {
  it("opens without breaking, with the keyword box empty", () => {
    open(skillWithoutMatcher());
    const words = document.querySelector("#skill-kw") as HTMLInputElement;
    expect(words).not.toBeNull();
    expect(words.value).toBe("");
    const body = document.querySelector("#skill-body") as HTMLTextAreaElement;
    expect(body.value).toContain("Reescreva o texto.");
  });

  it("It says on the screen that she doesn't enter alone: only because of the script, which is based on her name", () => {
    open(skillWithoutMatcher());
    expect(screen.getByText(/Without keywords, the skill never joins the conversation on its own — it only runs when the service script pulls it by name\./i)).toBeInTheDocument();
    expect(screen.getByText(/Without keywords, the skill never joins the conversation on its own — it only runs when the service script pulls it by name\./i)).toBeInTheDocument();
  });

  it("save does not invent keyword: sends empty matcher", () => {
    open(skillWithoutMatcher());
    const description = document.querySelector("#skill-desc") as HTMLInputElement;
    fireEvent.change(description, { target: { value: "Reescreve prosa com voz humana." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(save.mutate).toHaveBeenCalledTimes(1);
    expect(save.mutate).toHaveBeenCalledWith(
      {
        name: "catalogo",
        body: {
          description: "Reescreve prosa com voz humana.",
          body: "# Passo a passo\nReescreva o texto.",
          matcher: {},
        },
      },
      expect.anything(),
    );
  });
});
