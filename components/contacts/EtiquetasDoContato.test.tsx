import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EtiquetasDoContato } from "./EtiquetasDoContato";

function renderLocal(props: Partial<Parameters<typeof EtiquetasDoContato>[0]> = {}) {
  const onChange = vi.fn();
  render(<EtiquetasDoContato value={[]} onChange={onChange} {...props} />);
  return onChange;
}

const field = () => screen.getByLabelText("Add tag");

describe("EtiquetasDoContato — autocomplete (issue #2732)", () => {
  it("Typing offers organization tags AND pipeline canonical_tags", async () => {
    const user = userEvent.setup();
    renderLocal({
      vocabulario: ["cliente pagante", "são paulo"],
      canonicalTags: ["proposta enviada"],
    });

    await user.type(field(), "cli");
    expect(screen.getByTestId("sugestao-cliente pagante")).toHaveTextContent("cliente pagante");

    await user.clear(field());
    await user.type(field(), "prop");
    expect(screen.getByTestId("sugestao-proposta enviada")).toHaveTextContent("proposta enviada");
  });

  it("Opening the field already offers known tags", () => {
    renderLocal({ vocabulario: ["vip"], canonicalTags: ["implante"] });
    expect(screen.getByTestId("sugestao-vip")).toBeInTheDocument();
    expect(screen.getByTestId("sugestao-implante")).toBeInTheDocument();
  });

  it("Saving reuses the existing tag without creating an accent variant", async () => {
    const user = userEvent.setup();
    const onChange = renderLocal({ vocabulario: ["São Paulo"] });

    await user.type(field(), "sao paulo");
    expect(screen.getByTestId("sugestao-sao paulo")).toHaveTextContent("São Paulo");

    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(["São Paulo"]);
    expect(onChange).not.toHaveBeenCalledWith(["sao paulo"]);
  });

  it("New text: the creation option appears and saves a new tag for any role", async () => {
    const user = userEvent.setup();
    const onChange = renderLocal({ vocabulario: ["vip"] });

    await user.type(field(), "Cliente Ouro");
    const create = screen.getByTestId("criar-etiqueta");
    expect(create).toHaveTextContent("Cliente Ouro");

    await user.click(create);
    expect(onChange).toHaveBeenCalledWith(["cliente ouro"]);
  });

  it("New text: Enter confirms the new tag regardless of role", async () => {
    const user = userEvent.setup();
    const onChange = renderLocal({ vocabulario: ["vip"] });

    await user.type(field(), "Cliente Ouro");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(["cliente ouro"]);
  });
});
