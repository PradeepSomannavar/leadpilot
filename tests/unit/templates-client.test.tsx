import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

let search = "";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

vi.mock("@/hooks/inbox/useMessageTemplates", () => ({


  CHAVE_DOS_TEMPLATES: ["message-templates"],
  CHAVE_DOS_GRUPOS: ["message-template-groups"],
  useMoverTemplate: () => ({ mutate: vi.fn(), isPending: false }),

  useMoverGrupo: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),

  useGruposDeRespostas: () => ({ data: [] }),
  useMessageTemplates: () => ({
    data: [
      { id: "1", title: "Meu Pessoal", body: "Oi {{primeiro_nome}}", shortcut: "oi", owner_user_id: "u1" },
      { id: "2", title: "Política da Equipe", body: "Exchange policy", shortcut: null, owner_user_id: null },
      { id: "3", title: "Pessoal do Outro", body: "Segredo do colega", shortcut: null, owner_user_id: "u2" },
      {
        id: "4",
        title: "Áudio Boas-vindas",
        body: "",
        shortcut: null,
        owner_user_id: null,
        midias: [{ storage_path: "org/templates/4/a.ogg", media_mime: "audio/ogg", media_size_bytes: 10 }],
      },
      {
        id: "5",
        title: "Table",
        body: "Olha a tabela",
        shortcut: null,
        owner_user_id: null,
        midias: [{ storage_path: "org/templates/5/b.png", media_mime: "image/png", media_size_bytes: 10 }],
      },
    ],
    isLoading: false,
  }),
}));

import { TemplatesClient } from "@/app/app/templates/_components/TemplatesClient";

function wrap(ui: React.ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>;
}

describe("TemplatesClient", () => {
  it("list templates and open the form again", () => {
    search = "";
    render(wrap(<TemplatesClient canShare={true} currentUserId="u1" />));
    expect(screen.getByText("Meu Pessoal")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /New quick reply/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("⭐ /app/templates?modelo=<id> opens that template, already filled in", () => {
    search = "modelo=2";
    render(wrap(<TemplatesClient canShare={true} currentUserId="u1" />));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Política da Equipe")).toBeInTheDocument();
    search = "";
  });

  it("id that does not exist in the list does not open anything alone", () => {
    search = "modelo=nao-existe";
    render(wrap(<TemplatesClient canShare={true} currentUserId="u1" />));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    search = "";
  });

  it("agent with a SHARED link remains in the list: the editing form does not open", () => {


    search = "modelo=2";
    render(wrap(<TemplatesClient canShare={false} currentUserId="u1" />));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Política da Equipe")).toBeInTheDocument();
    search = "";
  });

  it("agent with the link to OWN people opens the edition", () => {
    search = "modelo=1";
    render(wrap(<TemplatesClient canShare={false} currentUserId="u1" />));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Meu Pessoal")).toBeInTheDocument();
    search = "";
  });

  it("agent (non-manager) only sees actions in their own personal, not in the shared or in someone else's", () => {
    search = "";
    render(wrap(<TemplatesClient canShare={false} currentUserId="u1" />));

    expect(screen.getByText("Meu Pessoal")).toBeInTheDocument();
    expect(screen.getByText("Política da Equipe")).toBeInTheDocument();
    expect(screen.getByText("Pessoal do Outro")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Edit quick reply" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Delete quick reply" })).toHaveLength(1);
  });

  it("manager sees actions in own AND shared, but not in someone else's personal", () => {
    search = "";
    render(wrap(<TemplatesClient canShare={true} currentUserId="u1" />));

    expect(screen.getAllByRole("button", { name: "Edit quick reply" })).toHaveLength(4);
    expect(screen.getAllByRole("button", { name: "Delete quick reply" })).toHaveLength(4);
  });

  it("audio resource has the 🎧 seal and NOT images; the image takes the image", () => {
    search = "";
    render(wrap(<TemplatesClient canShare={true} currentUserId="u1" />));
    const itemOf = (titulo: string) => screen.getByText(titulo).closest("li") as HTMLElement;

    expect(within(itemOf("Áudio Boas-vindas")).getByText(/Audio$/)).toBeInTheDocument();
    expect(within(itemOf("Áudio Boas-vindas")).queryByText(/Images/)).toBeNull();
    expect(within(itemOf("Table")).getByText(/Images/)).toBeInTheDocument();
  });
});
