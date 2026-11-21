import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";

import type { ConfigOf } from "./shared";

import { CollectForm } from "./CollectForm";

beforeAll(() => {
  // Radix Select usa pointer capture e scrollIntoView; o jsdom não implementa
  // nenhum dos dois e o clique no gatilho morre antes de abrir a lista.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

/** `delay: null` mata a espera que o user-event insere entre cada evento. */
const usuario = () => userEvent.setup({ delay: null });

const TETO_MS = 30_000;

const PERGUNTA: ConfigOf<"collect"> = {
  key: "destino_viagem",
  label: "Destino da viagem",
  type: "text",
  required: true,
  permite_correcao: true,
};

const NOME_DO_SELETOR = "Where the answer is stored";

describe("CollectForm — destino da gravação (#3363)", () => {
  it(
    "oferece ficha do contato e card do negócio, começando no contato",
    { timeout: TETO_MS },
    async () => {
      const user = usuario();
      render(<CollectForm config={PERGUNTA} onChange={() => {}} />);

      const gatilho = screen.getByRole("combobox", { name: NOME_DO_SELETOR });
      expect(gatilho.textContent).toContain("Contact card");

      await user.click(gatilho);
      const itens = await screen.findAllByRole("option");
      expect(itens.map((i) => i.textContent)).toEqual([
        "Contact card",
        "Deal card (each deal answers for itself)",
      ]);
    },
  );

  it("escolher o negócio grava `destino: 'negocio'` no nó", { timeout: TETO_MS }, async () => {
    const gravados: Array<Record<string, unknown>> = [];
    const user = usuario();
    render(
      <CollectForm
        config={PERGUNTA}
        onChange={(c) => gravados.push(c as Record<string, unknown>)}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: NOME_DO_SELETOR }));
    await user.click(
      await screen.findByRole("option", { name: "Deal card (each deal answers for itself)" }),
    );

    expect(gravados.at(-1)).toEqual({
      key: "destino_viagem",
      label: "Destino da viagem",
      type: "text",
      required: true,
      permite_correcao: true,
      destino: "negocio",
    });
  });

  it(
    "de volta ao contato, a chave some (contato = ausência no JSON)",
    { timeout: TETO_MS },
    async () => {
      const gravados: Array<Record<string, unknown>> = [];
      const user = usuario();
      render(
        <CollectForm
          config={{ ...PERGUNTA, destino: "negocio" }}
          onChange={(c) => gravados.push(c as Record<string, unknown>)}
        />,
      );

      await user.click(screen.getByRole("combobox", { name: NOME_DO_SELETOR }));
      await user.click(await screen.findByRole("option", { name: "Contact card" }));

      expect(gravados.at(-1)).not.toHaveProperty("destino");
    },
  );

  it("editar a pergunta não apaga o destino já escolhido", async () => {
    const gravados: Array<Record<string, unknown>> = [];
    const user = usuario();
    render(
      <CollectForm
        config={{ ...PERGUNTA, destino: "negocio" }}
        onChange={(c) => gravados.push(c as Record<string, unknown>)}
      />,
    );

    await user.type(screen.getByLabelText("Question (what the AI should ask)"), "!");
    expect(gravados.length).toBeGreaterThan(0);
    expect(gravados.at(-1)).toHaveProperty("destino", "negocio");
  });
});
