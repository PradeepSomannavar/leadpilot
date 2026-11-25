import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";

import type { ConfigOf } from "./shared";

import { CollectForm } from "./CollectForm";

beforeAll(() => {
  // Radix Select usa pointer capture e scrollIntoView; o jsdom não implementa
    // neither is available, so clicking the trigger fails before opening the list.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

  /** `delay: null` removes the wait that user-event inserts between events. */
const makeUser = () => userEvent.setup({ delay: null });

const MAX_MS = 30_000;

const QUESTION: ConfigOf<"collect"> = {
  key: "destino_viagem",
  label: "Destino da viagem",
  type: "text",
  required: true,
  permite_correcao: true,
};

const SELECT_NAME = "Where the answer is stored";

describe("CollectForm — storage destination (#3363)", () => {
  it(
    "offers the contact record and the deal card, starting on the contact",
    { timeout: MAX_MS },
    async () => {
      const user = makeUser();
      render(<CollectForm config={QUESTION} onChange={() => {}} />);

      const trigger = screen.getByRole("combobox", { name: SELECT_NAME });
      expect(trigger.textContent).toContain("Contact card");

      await user.click(trigger);
      const items = await screen.findAllByRole("option");
      expect(items.map((i) => i.textContent)).toEqual([
        "Contact card",
        "Deal card (each deal answers for itself)",
      ]);
    },
  );

  it("choosing the deal saves `destino: 'negocio'` on the node", { timeout: MAX_MS }, async () => {
    const saved: Array<Record<string, unknown>> = [];
    const user = makeUser();
    render(
      <CollectForm
        config={QUESTION}
        onChange={(c) => saved.push(c as Record<string, unknown>)}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: SELECT_NAME }));
    await user.click(
      await screen.findByRole("option", { name: "Deal card (each deal answers for itself)" }),
    );

    expect(saved.at(-1)).toEqual({
      key: "destino_viagem",
      label: "Destino da viagem",
      type: "text",
      required: true,
      permite_correcao: true,
      destino: "negocio",
    });
  });

  it(
    "switching back to the contact drops the key (contact = absence in the JSON)",
    { timeout: MAX_MS },
    async () => {
      const saved: Array<Record<string, unknown>> = [];
      const user = makeUser();
      render(
        <CollectForm
          config={{ ...QUESTION, destino: "negocio" }}
          onChange={(c) => saved.push(c as Record<string, unknown>)}
        />,
      );

      await user.click(screen.getByRole("combobox", { name: SELECT_NAME }));
      await user.click(await screen.findByRole("option", { name: "Contact card" }));

      expect(saved.at(-1)).not.toHaveProperty("destino");
    },
  );

  it("editing the question does not erase the destination already chosen", async () => {
    const saved: Array<Record<string, unknown>> = [];
    const user = makeUser();
    render(
      <CollectForm
        config={{ ...QUESTION, destino: "negocio" }}
        onChange={(c) => saved.push(c as Record<string, unknown>)}
      />,
    );

    await user.type(screen.getByLabelText("Question (what the AI should ask)"), "!");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.at(-1)).toHaveProperty("destino", "negocio");
  });
});
