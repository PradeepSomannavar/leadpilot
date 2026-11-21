import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { salvar } = vi.hoisted(() => ({
  salvar: { mutate: vi.fn(), isPending: false },
}));

vi.mock("@/hooks/ai/useSkills", () => ({
  useSkill: vi.fn(),
  useSalvarSkill: vi.fn(() => salvar),
  useSkillVersions: vi.fn(() => ({ data: [], isLoading: false })),
  useRestaurarSkill: vi.fn(() => ({ isPending: false })),
}));
// Identidade: `t` devolve a chave, então o texto que o teste lê é o português
// que a tela mostra — e traduzir aqui esconderia exatamente o que se cobra.
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { EditorDeSkill } from "@/app/app/ai/skills/_components/EditorDeSkill";
import { useSkill } from "@/hooks/ai/useSkills";

const MANIFESTO = [
  { path: "references/tabela.md", size: 12, sha256: "a", kind: "reference" },
  { path: "assets/capa.png", size: 3, sha256: "b", kind: "asset" },
];

/** Skill instalada com pacote .zip — o caso da #2047. */
function skillDePacote() {
  return {
    data: {
      name: "catalogo",
      description: "Como apresentar o catálogo.",
      body: "# Catálogo\n- mostre as motos",
      matcher: { any_keywords: ["moto"] },
      version_id: "v1",
      updated_at: "2026-09-19T00:00:00Z",
      tem_arquivos_do_pacote: true,
      arquivos_do_pacote: MANIFESTO.map((m) => m.path),
    },
    isLoading: false,
    isError: false,
    isSuccess: true,
  };
}

/** Skill body-only (sem .zip) — o caso que já era editável. */
function skillSemPacote() {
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

function abrir(skill: unknown) {
  vi.mocked(useSkill).mockReturnValue(skill as never);
  return render(<EditorDeSkill nome="catalogo" aberto aoMudarAberto={() => undefined} />);
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("skill de pacote — o texto é editável (o defeito da #2047)", () => {
  it("o Salvar não vem desabilitado e grava a descrição nova", () => {
    abrir(skillDePacote());

    const botao = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    // VERMELHO pré-fix: `disabled={… || veioDePacote}` travava este botão.
    expect(botao.disabled).toBe(false);

    // O Radix monta o Dialog em portal (document.body), então o seletor é no
    // documento, não no container do render.
    const descricao = document.querySelector("#skill-desc") as HTMLInputElement;
    expect(descricao).not.toBeNull();
    fireEvent.change(descricao, { target: { value: "Catálogo 2027." } });
    fireEvent.click(botao);

    expect(salvar.mutate).toHaveBeenCalledTimes(1);
    expect(salvar.mutate).toHaveBeenCalledWith(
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

  it("as três caixas de texto continuam digitáveis", () => {
    abrir(skillDePacote());
    for (const id of ["#skill-desc", "#skill-kw", "#skill-body"]) {
      const campo = document.querySelector(id) as HTMLInputElement | HTMLTextAreaElement;
      expect(campo, `${id} sumiu ou veio travado`).not.toBeNull();
      expect(campo.disabled).toBe(false);
      fireEvent.change(campo, { target: { value: "novo valor" } });
      expect(campo.value).toBe("novo valor");
    }
  });
});

describe("skill de pacote — a edição estrutural continua bloqueada, e a tela diz por quê", () => {
  it("mostra os arquivos do pacote como somente leitura", () => {
    abrir(skillDePacote());
    expect(screen.getByText("references/tabela.md")).toBeInTheDocument();
    expect(screen.getByText("assets/capa.png")).toBeInTheDocument();
    expect(screen.getByText(/read-only/i)).toBeInTheDocument();
  });

  it("explica que trocar arquivo é por novo .zip, e não por esta tela", () => {
    abrir(skillDePacote());
    expect(screen.getByText(/To add, replace or remove a file, build the package again and upload the \.zip — this screen only saves text\./i)).toBeInTheDocument();
    // A frase antiga mandava reenviar o .zip para mudar o TEXTO — que é o
    // contrário do que o produto passou a fazer.
    expect(screen.queryByText(/Para mudar o texto, edite o pacote/)).toBeNull();
  });

  it("a explicação não aparece em skill sem pacote", () => {
    abrir(skillSemPacote());
    expect(screen.queryByText(/envie o \.zip/i)).toBeNull();
    expect(screen.queryByText("references/tabela.md")).toBeNull();
  });
});

describe("a trava que continua de verdade — o teto de linhas", () => {
  it("corpo acima de 200 linhas desabilita o Salvar", () => {
    const pacote = skillDePacote();
    pacote.data.body = Array.from({ length: 201 }, (_, i) => `linha ${i}`).join("\n");
    abrir(pacote);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(salvar.mutate).not.toHaveBeenCalled();
  });
});

function skillSemMatcher() {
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

describe("skill SEM matcher — o editor abre e salva com matcher vazio (#4458)", () => {
  it("abre sem quebrar, com a caixa de palavras-chave vazia", () => {
    abrir(skillSemMatcher());
    const palavras = document.querySelector("#skill-kw") as HTMLInputElement;
    expect(palavras).not.toBeNull();
    expect(palavras.value).toBe("");
    const corpo = document.querySelector("#skill-body") as HTMLTextAreaElement;
    expect(corpo.value).toContain("Reescreva o texto.");
  });

  it("diz na tela que ela não entra sozinha: só pelo roteiro, que puxa pelo nome", () => {
    abrir(skillSemMatcher());
    expect(screen.getByText(/Without keywords, the skill never joins the conversation on its own — it only runs when the service script pulls it by name\./i)).toBeInTheDocument();
    expect(screen.getByText(/Without keywords, the skill never joins the conversation on its own — it only runs when the service script pulls it by name\./i)).toBeInTheDocument();
  });

  it("salvar não inventa palavra-chave: manda matcher vazio", () => {
    abrir(skillSemMatcher());
    const descricao = document.querySelector("#skill-desc") as HTMLInputElement;
    fireEvent.change(descricao, { target: { value: "Reescreve prosa com voz humana." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(salvar.mutate).toHaveBeenCalledTimes(1);
    expect(salvar.mutate).toHaveBeenCalledWith(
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
