import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

function SelectorOfTimezone() {
  const [timezone, setTimezone] = useState("America/Sao_Paulo");
  return (
    <form>
      <Select name="timezone" value={timezone} onValueChange={setTimezone}>
        <SelectTrigger aria-label="Fuso">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="America/Sao_Paulo">São Paulo</SelectItem>
          <SelectItem value="America/Los_Angeles">Los Angeles</SelectItem>
        </SelectContent>
      </Select>
    </form>
  );
}

describe("Select — browser translation", () => {
  it.each([false, true])(
    "Changes the option without losing the form when the browser translates text: %s",
    async (translate) => {
      const user = userEvent.setup();
      const { container } = render(<SelectorOfTimezone />);
      const trigger = screen.getByRole("combobox", { name: "Fuso" });
      expect(trigger).toHaveTextContent("São Paulo");

      await user.click(trigger);
      if (translate) {
        const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
        const text = walker.nextNode();
        if (!text?.parentNode) throw new Error("O gatilho não tem texto para traduzir");
        const translated = document.createElement("font");
        translated.textContent = "Sao Paulo";
        text.parentNode.replaceChild(translated, text);
      }
      await user.click(screen.getByRole("option", { name: "Los Angeles" }));

      expect(trigger).toHaveTextContent("Los Angeles");
      const formLocal = container.querySelector("form");
      if (!formLocal) throw new Error("O formulário desapareceu");
      expect(new FormData(formLocal).get("timezone")).toBe("America/Los_Angeles");

      await user.click(trigger);
      await user.click(screen.getByRole("option", { name: "São Paulo" }));
      expect(trigger).toHaveTextContent("São Paulo");
      expect(new FormData(formLocal).get("timezone")).toBe("America/Sao_Paulo");
    },
  );
});
