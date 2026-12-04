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
import { DescricaoDasEtiquetas } from "@/app/app/webhooks/automacoes/[id]/_components/CaixaDaAutomacao";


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


async function openDestination(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox"));
  return {
    card: screen.getByRole("option", { name: "Card (current behavior)" }),
    contato: screen.getByRole("option", { name: "Lead contact" }),
  };
}

describe("the automation editor exposes the tag destination", () => {
  it("the label and BOTH options are on the screen", async () => {
    const { user } = build(defaultActionConfig("add_tag"));

    expect(screen.getByText("Tag destination")).toBeInTheDocument();
    const options = await openDestination(user);
    expect(options.card).toBeInTheDocument();
    expect(options.contato).toBeInTheDocument();
  });

  it("choosing 'Lead contact' saves destination: 'contact' in config", async () => {
    const { user, onChange } = build({ type: "add_tag", config: { tags: ["origem"] } });

    const options = await openDestination(user);
    await user.click(options.contato);

    expect(onChange).toHaveBeenCalled();
    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({
      type: "add_tag",
      config: { tags: ["origem"], destino: "contato" },
    });
  });

  it("whoever has never touched it remains WITHOUT the key — the pattern is implicit", () => {
    const padrao = defaultActionConfig("add_tag");
    expect(padrao.config).toEqual({ tags: [] });
    expect("destino" in padrao.config).toBe(false);
  });

  it("the visible pattern is CARD (the option selected the first time)", async () => {
    const { user } = build({ type: "add_tag", config: { tags: ["origem"] } });

    const options = await openDestination(user);
    expect(options.card).toHaveAttribute("aria-selected", "true");
    expect(options.contato).toHaveAttribute("aria-selected", "false");
  });

  it("writing in tags AFTER choosing the destination preserves the choice", async () => {
    const { user, onChange } = build({ type: "add_tag", config: { tags: [] } });

    const options = await openDestination(user);
    await user.click(options.contato);
    await user.type(screen.getByRole("textbox"), "origem, quente");

    const last = onChange.mock.calls.at(-1)?.[0] as {
      config: { tags: string[]; destino?: string };
    };
    expect(last.config.destino).toBe("contato");
    expect(last.config.tags).toEqual(["origem", "quente"]);
  });

  it("the 'no contact' warning only appears with the contact destination", async () => {
    const notice = "With no linked contact, the tag is not applied.";
    const { user } = build(defaultActionConfig("add_tag"));



    expect(screen.queryByText(notice)).toBeNull();

    const options = await openDestination(user);
    await user.click(options.contato);
    expect(screen.getByText(notice)).toBeInTheDocument();

    const devolta = await openDestination(user);
    await user.click(devolta.card);
    expect(screen.queryByText(notice)).toBeNull();
  });
});

describe("the publisher offers Google Ads tags by explicit choice", () => {
  it("the saved action box shows the fields instead of asking for a literal label", () => {
    render(<DescricaoDasEtiquetas tipo="add_tag" config={{ tags: [], google_ads_fields: ["campaign", "adgroup"] }} />);
    expect(screen.getByText("Google Ads: Campaign, Ad group")).toBeInTheDocument();
    expect(screen.queryByText("Write at least one tag")).toBeNull();
  });

  it("starts unchecked and saves fields, literals and target when editing", async () => {
    const { user, onChange } = build({ type: "add_tag", config: { tags: [] } });
    expect(screen.getByText("Automatic Google Ads tags (optional)")).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(5);
    for (const checkbox of screen.getAllByRole("checkbox")) expect(checkbox).not.toBeChecked();

    await user.click(screen.getByRole("checkbox", { name: "Campaign" }));
    await user.click(screen.getByRole("checkbox", { name: "Google Ads account" }));
    const options = await openDestination(user);
    await user.click(options.contato);
    await user.type(screen.getByRole("textbox"), "origem");

    expect(onChange.mock.calls.at(-1)?.[0]).toEqual({ type: "add_tag", config: {
      tags: ["origem"], destino: "contato", google_ads_fields: ["campaign", "account"],
    } });
    await user.click(screen.getByRole("checkbox", { name: "Campaign" }));
    expect(onChange.mock.calls.at(-1)?.[0].config.google_ads_fields).toEqual(["account"]);
  });

  it("reopens the recorded selection and respects the joint ceiling of ten", () => {
    build({ type: "add_tag", config: { tags: Array(9).fill("literal"), google_ads_fields: ["adgroup"] } });
    expect(screen.getByRole("checkbox", { name: "Ad group" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Ad group" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Campaign" })).toBeDisabled();
  });

  it("the action of removing tags only preserves the literal selection", () => {
    build({ type: "remove_tag", config: { tags: ["literal"] } });
    expect(screen.queryByText("Automatic Google Ads tags (optional)")).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});
