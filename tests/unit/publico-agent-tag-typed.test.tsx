import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";

import {
  TriggerEditor,
  type TriggerValue,
} from "@/app/app/ai/agents/[id]/_components/TriggerEditor";

const INITIAL: TriggerValue = {
  events: ["message"],
  filters: { ignore_groups: true, ignore_self: true, keyword_regex: null, business_hours: null },
  concurrency: "one_per_conversation",
};

let last: TriggerValue = INITIAL;
function WithState() {
  const [v, setV] = useState(INITIAL);
  return <TriggerEditor value={v} onChange={(n) => { last = n; setV(n); }} />;
}

describe("agent audience: tag field", () => {
  it("typing 'active client, contract' key by key saves both labels", () => {
    render(<WithState />);
    const field = screen.getByLabelText("Don't serve those with these tags") as HTMLInputElement;
    for (const ch of "cliente ativo, contrato") {
      fireEvent.change(field, { target: { value: field.value + ch } });
    }
    expect(field.value).toBe("cliente ativo, contrato");
    expect(last.filters.exclude_tags).toEqual(["cliente ativo", "contrato"]);
  });

  it("'Discard changes' (the parent returns the value) makes the field show the saved value again", () => {
    const SAVED: TriggerValue = {
      ...INITIAL,
      filters: { ...INITIAL.filters, exclude_tags: ["cliente ativo", "contrato"] },
    };
    let current = SAVED;
    const { rerender } = render(
      <TriggerEditor value={current} onChange={(n) => { current = n; }} />,
    );
    const field = screen.getByLabelText("Don't serve those with these tags") as HTMLInputElement;
    expect(field.value).toBe("cliente ativo, contrato");
    for (const ch of ", vip") {
      fireEvent.change(field, { target: { value: field.value + ch } });
      rerender(<TriggerEditor value={current} onChange={(n) => { current = n; }} />);
    }
    expect(field.value).toBe("cliente ativo, contrato, vip");

    rerender(<TriggerEditor value={SAVED} onChange={(n) => { current = n; }} />);
    expect(field.value).toBe("cliente ativo, contrato");
  });
});
