import * as React from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));

import {
  ActionConfigForm,
  defaultActionConfig,
  type ActionItem,
} from "@/app/app/webhooks/_components/ActionConfigForm";
import { ACTION_LABELS } from "@/app/app/webhooks/_components/labels";
import { ACOES_DA_PALETA, VISUAL_DA_ACAO } from "@/app/app/webhooks/automacoes/[id]/_components/visual";
import { actionSchema } from "@/lib/schemas/webhooks";

function build(initial: ActionItem) {
  const onChange = vi.fn();
  function Editor() {
    const [action, setAction] = React.useState(initial);
    return (
      <ActionConfigForm
        action={action}
        onChange={(next) => {
          onChange(next);
          setAction(next);
        }}
      />
    );
  }
  const user = userEvent.setup({ delay: null });
  render(<Editor />);
  return { user, onChange };
}

describe("automation editor — Remove tag", () => {

  it("the pattern is the same as add_tag: without the destination key (card)", () => {
    expect(defaultActionConfig("remove_tag")).toEqual({ type: "remove_tag", config: { tags: [] } });
  });

  it("the schema accepts what the editor writes", () => {
    expect(actionSchema.safeParse({ type: "remove_tag", config: { tags: ["vip"] } }).success).toBe(true);
    expect(
      actionSchema.safeParse({ type: "remove_tag", config: { tags: ["vip"], destino: "contato" } }).success,
    ).toBe(true);
    expect(actionSchema.safeParse({ type: "remove_tag", config: { tags: [] } }).success).toBe(false);
  });

  it("choosing 'From lead contact' and then writing the tags preserves the destination", async () => {
    const { user, onChange } = build(defaultActionConfig("remove_tag"));

    expect(screen.getByText("Where to remove from")).toBeInTheDocument();
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "From the lead's contact" }));
    expect(screen.getByText("Without a linked contact, no tag is removed.")).toBeInTheDocument();

    await user.type(screen.getByLabelText("Tags to remove (comma-separated)"), "vip, quente");
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({
      type: "remove_tag",
      config: { tags: ["vip", "quente"], destino: "contato" },
    });
  });
});
