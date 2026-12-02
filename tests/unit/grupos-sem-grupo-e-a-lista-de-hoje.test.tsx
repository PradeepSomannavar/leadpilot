import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ListaDeRespostas } from "@/app/app/templates/_components/ListaDeRespostas";
import { BarraDeRecursos } from "@/components/inbox/composer/BarraDeRecursos";
import type { GrupoDeRespostas, MessageTemplate } from "@/hooks/inbox/useMessageTemplates";

const TEMPLATES = [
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
] as unknown as MessageTemplate[];


const canMove = (template: MessageTemplate) =>
  template.owner_user_id === "u1" || template.owner_user_id === null;

function list(groups: GrupoDeRespostas[] | null | undefined) {
  return render(
    <ListaDeRespostas
      templates={TEMPLATES}
      grupos={groups}
      podeMover={canMove}
      onEditar={() => {}}
      onExcluir={() => {}}
      aoSoltar={() => {}}
    />,
  );
}

const RESOURCES = [
  { id: "1", title: "Meu Pessoal", body: "Oi", mostrar_na_barra: true },
  { id: "2", title: "Política da Equipe", body: "Policy", mostrar_na_barra: true },
  { id: "3", title: "Pessoal do Outro", body: "Segredo", mostrar_na_barra: true },
];

const GROUPS: GrupoDeRespostas[] = [
  { id: "g-fechamento", name: "Fechamento", ordem: 3000 },
  { id: "g-abordagem", name: "Abordagem", ordem: 1000 },
  { id: "g-objecao", name: "Objeção", ordem: 2000 },
];

const WITH_GROUP = TEMPLATES.map((template) => {
  if (template.id === "1") return { ...template, grupo_id: "g-fechamento" };
  if (template.id === "2") return { ...template, grupo_id: "g-abordagem" };
  if (template.id === "4") return { ...template, grupo_id: "g-objecao" };

  return { ...template, grupo_id: null };
});

describe("#3245 — without group, the list is TODAY (byte by byte)", () => {
  it("`grupos=[]` draws exactly the HTML before the change", () => {
    const { container } = list([]);
    const ul = container.querySelector("ul")!;
    expect(ul).toHaveTextContent("Meu Pessoal");
    expect(ul).toHaveTextContent("Política da Equipe");
    expect(ul).not.toHaveAttribute("data-testid", "secao-de-respostas");
  });

  it("Missing `grupos` (old fixture, GET not returned) is the SAME HTML", () => {
    const { container } = list(undefined);
    const ul = container.querySelector("ul")!;
    expect(ul).toHaveTextContent("Meu Pessoal");
    expect(ul).toHaveTextContent("Política da Equipe");
    expect(container.querySelectorAll('[data-testid="secao-de-respostas"]')).toHaveLength(0);
  });

  it("the Inbox bar, with `grupos=[]`, keeps the CONTENT prior to the change", () => {
    const { container } = render(
      <BarraDeRecursos recursos={RESOURCES as never} grupos={[]} onEscolher={() => {}} />,
    );
    const bar = container.querySelector('[data-testid="barra-de-recursos"]')!;
    const buttons = [...bar.querySelectorAll("button")];
    expect(buttons.map((button) => button.getAttribute("data-recurso-id"))).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(buttons.map((button) => button.getAttribute("title"))).toEqual(
      Array(3).fill("Prepares in the composer — you review and send"),
    );
  });

  it("without a group there is no section, header or group button on the screen", () => {
    const { container } = list([]);
    expect(container.querySelectorAll('[data-testid="secao-de-respostas"]')).toHaveLength(0);
    expect(container.querySelectorAll("h2")).toHaveLength(0);
    expect(screen.queryByLabelText("Rename group")).not.toBeInTheDocument();

    expect(container.querySelectorAll("ul")).toHaveLength(1);
    expect(container.querySelector("ul")!.getAttribute("data-rfd-droppable-id")).toBe(
      "respostas-rapidas",
    );
  });
});

describe("#3245 — with group, sections", () => {
  it("the sections come out in the ORDER of the groups, and 'No group' comes last", () => {
    const { container } = render(
      <ListaDeRespostas
        templates={WITH_GROUP}
        grupos={GROUPS}
        podeMover={canMove}
        onEditar={() => {}}
        onExcluir={() => {}}
        aoSoltar={() => {}}
        podeGerirGrupos
      />,
    );
    const sections = [...container.querySelectorAll('[data-testid="secao-de-respostas"]')];
    expect(sections.map((section) => section.getAttribute("data-secao"))).toEqual([
      "grupo:g-abordagem",
      "grupo:g-objecao",
      "grupo:g-fechamento",
      "sem-grupo",
    ]);

    const withoutGroup = sections.at(-1)!;
    expect(withoutGroup.textContent).toContain("Pessoal do Outro");
    expect(withoutGroup.textContent).toContain("Table");
  });

  it("there is only a 'No group' section when there is an answer without a group", () => {

    const all = TEMPLATES.map((template) => ({ ...template, grupo_id: "g-abordagem" }));
    const { container } = render(
      <ListaDeRespostas
        templates={all}
        grupos={GROUPS}
        podeMover={canMove}
        onEditar={() => {}}
        onExcluir={() => {}}
        aoSoltar={() => {}}
      />,
    );
    expect(container.querySelector('[data-secao="sem-grupo"]')).toBeNull();


    expect(container.querySelector('[data-secao="grupo:g-fechamento"]')).not.toBeNull();

    expect(screen.getAllByText("No replies in this group.")).toHaveLength(2);
  });

  it("each section is its own droppable — dragging is within the section", () => {
    const { container } = render(
      <ListaDeRespostas
        templates={WITH_GROUP}
        grupos={GROUPS}
        podeMover={canMove}
        onEditar={() => {}}
        onExcluir={() => {}}
        aoSoltar={() => {}}
      />,
    );
    const ids = [...container.querySelectorAll("ul")].map((ul) =>
      ul.getAttribute("data-rfd-droppable-id"),
    );
    expect(ids).toEqual(["grupo:g-abordagem", "grupo:g-objecao", "grupo:g-fechamento", "sem-grupo"]);
  });

  it("group that the list does not know drops to 'No group' instead of disappearing", () => {
    const orphan = [{ ...TEMPLATES[0]!, grupo_id: "g-apagado-agora-mesmo" }];
    const { container } = render(
      <ListaDeRespostas
        templates={orphan as unknown as MessageTemplate[]}
        grupos={GROUPS}
        podeMover={() => true}
        onEditar={() => {}}
        onExcluir={() => {}}
        aoSoltar={() => {}}
      />,
    );
    expect(container.querySelector('[data-secao="sem-grupo"]')!.textContent).toContain("Meu Pessoal");
  });

  it("those who are not manager+ do not see rename/delete/move group", () => {
    render(
      <ListaDeRespostas
        templates={WITH_GROUP}
        grupos={GROUPS}
        podeMover={canMove}
        onEditar={() => {}}
        onExcluir={() => {}}
        aoSoltar={() => {}}
        podeGerirGrupos={false}
      />,
    );
    expect(screen.queryByLabelText("Rename group")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Delete group")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Move group up")).not.toBeInTheDocument();
  });
});
