import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import { SkillsDoAgente } from "@/app/app/ai/agents/[id]/_components/SkillsDoAgente";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const SKILLS = [
  { name: "agendamento", description: "Marca horário." },
  { name: "objecao-preco", description: "Quando acham caro." },
];

function build(value: string[] | null) {
  const onChange = vi.fn();
  render(<SkillsDoAgente skills={SKILLS} value={value} onChange={onChange} />);
  return { onChange };
}

describe("SkillsDoAgente", () => {
  it("default: 'use all' checked and list hidden", () => {
    build(null);
    expect((screen.getByTestId("skills-todas") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByTestId("skills-lista")).toBeNull();
  });

  it("unchecking 'all' writes the list with ALL checked, not empty", () => {
    const { onChange } = build(null);
    fireEvent.click(screen.getByTestId("skills-todas"));
    expect(onChange).toHaveBeenCalledWith(["agendamento", "objecao-preco"]);
  });

  it("mark 'all' back writes null", () => {
    const { onChange } = build(["agendamento"]);
    fireEvent.click(screen.getByTestId("skills-todas"));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("with its own list, deselecting a skill saves the list without it", () => {
    const { onChange } = build(["agendamento", "objecao-preco"]);
    fireEvent.click(screen.getByTestId("skill-objecao-preco"));
    expect(onChange).toHaveBeenCalledWith(["agendamento"]);
  });

  it("empty list is said on the screen: the agent does not carry any skills", () => {
    build([]);
    expect(screen.getByTestId("skills-nenhuma-marcada").textContent).toContain("this agent loads no skills at all, not even the platform ones.");


    expect(screen.getByTestId("skills-nenhuma-marcada").textContent).toContain("Only a skill pulled in by a support script still applies.");
    expect(screen.getByTestId("skills-lista-propria-aviso").textContent).toContain("A skill pulled in by a support script applies even outside this list.");
  });

  it("marked name that no longer exists appears flagged and unmarked with one click", () => {
    const { onChange } = build(["agendamento", "skill-renomeada"]);
    expect(screen.getByTestId("skill-skill-renomeada-inexistente").textContent).toContain("selected, but it no longer exists — unselect it to save again");
    fireEvent.click(screen.getByTestId("skill-skill-renomeada"));
    expect(onChange).toHaveBeenCalledWith(["agendamento"]);
  });
});
