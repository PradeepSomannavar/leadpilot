import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { NodePalette } from "./NodePalette";

const tipos = () =>
  screen.getAllByRole("button").map((b) => b.getAttribute("data-testid")?.replace("palette-add-", ""));

describe("NodePalette por superfície", () => {
  it("roteiro: Início, Pergunta, Skill e Fim", () => {
    render(<NodePalette onAdd={() => {}} surface="atendimento" />);
    expect(tipos()).toEqual(["trigger", "collect", "skill", "end"]);
  });

  it("follow-up: sem Pergunta nem Skill", () => {
    render(<NodePalette onAdd={() => {}} />);
    expect(tipos()).not.toContain("collect");
    expect(tipos()).not.toContain("skill");
    expect(tipos()).toContain("wait");
  });
});
