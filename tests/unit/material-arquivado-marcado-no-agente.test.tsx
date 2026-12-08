import { useState } from "react";

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AgentKnowledgeBases } from "@/app/app/ai/agents/[id]/_components/BasesDoAgente";
import type { CollectionMaterial } from "@/app/app/ai/agents/[id]/_components/BasesDoAgente";

function material(parcial: Partial<CollectionMaterial> & { id: string }): CollectionMaterial {
  return {
    name: parcial.id,
    source_type: "text",
    chunks_count: 3,
    last_index_status: "ready",
    ...parcial,
  };
}

const ALIVE = material({ id: "mat-vivo", name: "Exchange policy" });
const ARCHIVED = material({
  id: "mat-arquivado",
  name: "Tabela de preços antiga",
  is_active: false,
});


function Bench({ materiais, iniciais: initials }: { materiais: CollectionMaterial[]; iniciais: string[] }) {
  const [value, setValue] = useState(initials);
  return <AgentKnowledgeBases materiais={materiais} value={value} onChange={setValue} />;
}

describe("archived material marked on the agent", () => {
  it("archived and marked remains on the list, with archived seal", () => {
    render(<Bench materiais={[ALIVE, ARCHIVED]} iniciais={[ARCHIVED.id]} />);

    expect(screen.getByTestId(`base-${ARCHIVED.id}`)).toBeChecked();
    expect(screen.getByTestId(`base-${ARCHIVED.id}-arquivado`)).toBeInTheDocument();
  });

  it("unchecking the box unlocks the save", () => {
    render(<Bench materiais={[ALIVE, ARCHIVED]} iniciais={[ALIVE.id, ARCHIVED.id]} />);

    expect(screen.getByTestId("agente-base-arquivada-marcada")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`base-${ARCHIVED.id}`));


    expect(screen.queryByTestId(`base-${ARCHIVED.id}`)).toBeNull();
    expect(screen.getByTestId(`base-${ALIVE.id}`)).toBeChecked();
    expect(screen.queryByTestId("agente-base-arquivada-marcada")).toBeNull();
  });

  it("the unmark shortcut clears the archived mark without losing the rest", () => {
    render(<Bench materiais={[ALIVE, ARCHIVED]} iniciais={[ALIVE.id, ARCHIVED.id]} />);

    fireEvent.click(screen.getByTestId("agente-base-arquivada-desmarcar"));

    expect(screen.getByTestId(`base-${ALIVE.id}`)).toBeChecked();

    expect(screen.queryByTestId(`base-${ARCHIVED.id}`)).toBeNull();
    expect(screen.queryByTestId("agente-base-arquivada-marcada")).toBeNull();
  });

  it("Archived that no one marked does not go on the list", () => {
    render(<Bench materiais={[ALIVE, ARCHIVED]} iniciais={[ALIVE.id]} />);

    expect(screen.getByTestId(`base-${ALIVE.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`base-${ARCHIVED.id}`)).toBeNull();
  });

  it("a collection that is only archived does not become an entire collection from outside", () => {
    render(<Bench materiais={[ARCHIVED]} iniciais={[]} />);

    expect(screen.getByTestId("agente-sem-acervo")).toBeInTheDocument();
    expect(screen.queryByTestId("agente-acervo-de-fora")).toBeNull();
  });

  it("living material (without the column) remains markable and without a seal", () => {
    render(<Bench materiais={[ALIVE]} iniciais={[]} />);

    expect(screen.getByTestId(`base-${ALIVE.id}`)).not.toBeChecked();
    expect(screen.queryByTestId(`base-${ALIVE.id}-arquivado`)).toBeNull();

    expect(screen.getByTestId("agente-sem-base-marcada")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`base-${ALIVE.id}`));

    expect(screen.getByTestId(`base-${ALIVE.id}`)).toBeChecked();

    expect(screen.queryByTestId("agente-sem-base-marcada")).toBeNull();
  });
});
