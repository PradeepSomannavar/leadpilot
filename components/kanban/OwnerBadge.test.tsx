import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { OwnerBadge, ownerInitials } from "./OwnerBadge";

describe("OwnerBadge", () => {
  it("Shows name and initials for a human owner", () => {
    render(<OwnerBadge ownerKind="user" ownerName="Maria Silva" />);
    expect(screen.getByText("Maria Silva")).toBeInTheDocument();
    expect(screen.getByText("MS")).toBeInTheDocument();
    expect(screen.getByLabelText("Owner: Maria Silva")).toBeInTheDocument();
  });

  it("Falls back to a generic label when the owner name is unknown", () => {
    render(<OwnerBadge ownerKind="user" ownerName={null} />);
    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByText("?")).toBeInTheDocument();
  });

  it("An owner who left the team retains the name and gets a warning label (#4265)", () => {
    render(<OwnerBadge ownerKind="user" ownerName="Maria Silva" foraDaEquipe />);
    expect(screen.getByText("Maria Silva · No longer on the team")).toBeInTheDocument();
    expect(screen.getByLabelText("Owner: Maria Silva · No longer on the team")).toBeInTheDocument();
  });

  it("An unnamed owner who left the team gets a generic label plus warning without crashing", () => {
    render(<OwnerBadge ownerKind="user" ownerName={null} foraDaEquipe />);
    expect(screen.getByText("Owner · No longer on the team")).toBeInTheDocument();
    expect(screen.getByText("?")).toBeInTheDocument();
  });

  it("Shows the unassigned label when no owner exists", () => {
    render(<OwnerBadge ownerKind={null} ownerName={null} />);
    expect(screen.getByLabelText("No owner")).toBeInTheDocument();
    expect(screen.getByText("No owner")).toBeInTheDocument();
  });

  it("Agent: same size as a human, with a ring and monospace initial", () => {
    render(<OwnerBadge ownerKind="ai" ownerName="Agente Beta" agentVersion={3} />);
    const initials = screen.getByText("AB");
    expect(initials.className).toContain("h-6 w-6");
    expect(initials.className).toContain("font-mono");
    expect(initials.className).toContain("ring-1");
    expect(initials.className).not.toContain("bg-accent-soft");
  });

  it("Agent: accessible label contains name · published version", () => {
    render(<OwnerBadge ownerKind="ai" ownerName="Agente Beta" agentVersion={3} />);
    expect(screen.getByLabelText("Owner: Agente Beta · v3")).toBeInTheDocument();
    expect(screen.getByText("Agente Beta")).toBeInTheDocument();
  });

  it("An agent without a published version does not invent a 'v'", () => {
    render(<OwnerBadge ownerKind="ai" ownerName="Agente Beta" agentVersion={null} />);
    expect(screen.getByLabelText("Owner: Agente Beta")).toBeInTheDocument();
  });

  it("No emoji or 'AI' badge on the agent owner", () => {
    const { container } = render(
      <OwnerBadge ownerKind="ai" ownerName="Agente Beta" agentVersion={1} />,
    );
    expect(container.textContent ?? "").not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    expect(container.textContent).not.toContain("AI");
  });

  it("ownerInitials uses the first and last word", () => {
    expect(ownerInitials("Ana")).toBe("AN");
    expect(ownerInitials("Ana Paula Souza")).toBe("AS");
    expect(ownerInitials("   ")).toBe("?");
  });
});
