import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EtiquetasDoContato } from "./EtiquetasDoContato";

function renderar(props: Partial<Parameters<typeof EtiquetasDoContato>[0]> = {}) {
  const onChange = vi.fn();
  render(<EtiquetasDoContato value={[]} onChange={onChange} {...props} />);
  return onChange;
}

const campo = () => screen.getByLabelText("Add tag");

describe("EtiquetasDoContato — autocompletar (issue #2732)", () => {
  it("digitar oferece as etiquetas da organização E as canonical_tags do funil", async () => {
    const user = userEvent.setup();
    renderar({
      vocabulario: ["cliente pagante", "são paulo"],
      canonicalTags: ["proposta enviada"],
    });

    await user.type(campo(), "cli");
    expect(screen.getByTestId("sugestao-cliente pagante")).toHaveTextContent("cliente pagante");

    await user.clear(campo());
    await user.type(campo(), "prop");
    // "proposta enviada" só existe no funil: sem a fonte das canonical_tags,
    // esta sugestão não apareceria.
    expect(screen.getByTestId("sugestao-proposta enviada")).toHaveTextContent("proposta enviada");
  });

  it("abrir o campo já oferece as etiquetas conhecidas", () => {
    renderar({ vocabulario: ["vip"], canonicalTags: ["implante"] });
    expect(screen.getByTestId("sugestao-vip")).toBeInTheDocument();
    expect(screen.getByTestId("sugestao-implante")).toBeInTheDocument();
  });

  it("gravar reusa a etiqueta existente, sem criar variante de acento", async () => {
    const user = userEvent.setup();
    const onChange = renderar({ vocabulario: ["São Paulo"] });

    await user.type(campo(), "sao paulo");
    // A sugestão mostra a grafia GRAVADA, não a digitada.
    expect(screen.getByTestId("sugestao-sao paulo")).toHaveTextContent("São Paulo");

    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(["São Paulo"]);
    expect(onChange).not.toHaveBeenCalledWith(["sao paulo"]);
  });

  it("texto novo: a opção de criar aparece e grava a etiqueta nova (qualquer papel)", async () => {
    const user = userEvent.setup();
    const onChange = renderar({ vocabulario: ["vip"] });

    await user.type(campo(), "Cliente Ouro");
    const criar = screen.getByTestId("criar-etiqueta");
    expect(criar).toHaveTextContent("Cliente Ouro");

    await user.click(criar);
    // A régua do banco (normalizarTag) decide a grafia da etiqueta NOVA.
    expect(onChange).toHaveBeenCalledWith(["cliente ouro"]);
  });

  it("texto novo: Enter confirma a etiqueta nova, sem depender de papel", async () => {
    const user = userEvent.setup();
    const onChange = renderar({ vocabulario: ["vip"] });

    await user.type(campo(), "Cliente Ouro");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(["cliente ouro"]);
  });
});
