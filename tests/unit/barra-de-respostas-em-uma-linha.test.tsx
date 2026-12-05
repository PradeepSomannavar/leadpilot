import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { BarraDeRecursos } from "@/components/inbox/composer/BarraDeRecursos";
import type { Feature } from "@/lib/inbox/recursos";
import type { GrupoDeRespostas } from "@/lib/templates/grupos";

const GROUPS: GrupoDeRespostas[] = [
  { id: "g-abordagem", name: "Abordagem", ordem: 1000 },
  { id: "g-fechamento", name: "Fechamento", ordem: 2000 },

  { id: "g-vazio", name: "Grupo sem resposta", ordem: 3000 },
];

const RESOURCES = [
  { id: "r1", title: "Boas-vindas", body: "Olá! Seja bem-vindo.", grupo_id: "g-abordagem" },
  { id: "r2", title: "Hours", body: "Atendemos das 8h às 18h.", grupo_id: "g-abordagem" },
  { id: "r3", title: "Pós-venda", body: "Qualquer coisa, estamos aqui.", grupo_id: "g-fechamento" },

  { id: "r4", title: "Resposta avulsa", body: "Só um instante.", grupo_id: null },
] as unknown as Feature[];

function bar(groups: GrupoDeRespostas[] | null = GROUPS) {
  const choose = vi.fn();
  const utils = render(
    <BarraDeRecursos
      recursos={RESOURCES}
      grupos={groups}
      onEscolher={choose}
      storage={null}
    />,
  );
  return { ...utils, escolher: choose };
}

const elementOfBar = () => screen.getByTestId("barra-de-recursos");

function classes(element: Element): string[] {
  return element.className.split(/\s+/).filter(Boolean);
}

describe("#3875 — the bar is ONE line, with side scrolling", () => {
  it("does not break line: `flex-nowrap` + horizontal scrolling, and no `flex-wrap`", () => {
    bar();
    const list = classes(elementOfBar());
    expect(list).toContain("flex-nowrap");
    expect(list).toContain("overflow-x-auto");
    expect(list).not.toContain("flex-wrap");
  });

  it("items don't shrink (that's what gives scrolling instead of pill squeeze)", () => {
    bar();
    const alvos = [
      ...elementOfBar().querySelectorAll("button"),
    ];
    expect(alvos.length).toBeGreaterThan(0);
    for (const target of alvos) expect(classes(target)).toContain("shrink-0");
  });

  it("on big screen there is no tight carousel: no wide ceiling on the bar", () => {
    bar();
    const list = classes(elementOfBar());


    expect(list.some((classValue) => /^(max-)?w-(\[|screen|\d)/.test(classValue))).toBe(false);
    expect(list).toContain("w-full");
  });
});

describe("#3875 — group is a popup trigger, not a button dump", () => {
  it("the group title is a button that announces popup", () => {
    bar();
    const trigger = within(elementOfBar()).getByRole("button", { name: "Abordagem" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("group responses DO NOT appear in the closed bar — only within the panel", async () => {
    const user = userEvent.setup();
    bar();
    expect(within(elementOfBar()).queryByRole("button", { name: "Boas-vindas" })).toBeNull();
    await user.click(within(elementOfBar()).getByRole("button", { name: "Abordagem" }));
    const panel = await screen.findByRole("dialog");
    expect(within(panel).getByRole("button", { name: "Boas-vindas" })).toBeVisible();
    expect(within(panel).getByRole("button", { name: "Hours" })).toBeVisible();

    expect(within(panel).queryByRole("button", { name: "Pós-venda" })).toBeNull();
  });

  it("choosing within the panel delivers the resource and CLOSES the popup", async () => {
    const user = userEvent.setup();
    const { escolher: choose } = bar();
    await user.click(within(elementOfBar()).getByRole("button", { name: "Abordagem" }));
    const panel = await screen.findByRole("dialog");
    await user.click(within(panel).getByRole("button", { name: "Hours" }));
    expect(choose).toHaveBeenCalledTimes(1);
    expect((choose.mock.calls[0]![0] as Feature).id).toBe("r2");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keyboard: Enter opens, `Escape` closes and focus returns to the trigger", async () => {
    const user = userEvent.setup();
    bar();
    const trigger = within(elementOfBar()).getByRole("button", { name: "Fechamento" });
    trigger.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeVisible();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());


    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("EMPTY group does not become a trigger (empty popup is a broken popup)", () => {
    bar();
    expect(
      within(elementOfBar()).queryByRole("button", { name: "Grupo sem resposta" }),
    ).toBeNull();
  });
});

describe("#3875 — what couldn't get worse", () => {
  it("response without group remains ONE click, without popup in the way", async () => {
    const user = userEvent.setup();
    const { escolher: choose } = bar();
    await user.click(within(elementOfBar()).getByRole("button", { name: "Resposta avulsa" }));
    expect(choose).toHaveBeenCalledTimes(1);
    expect((choose.mock.calls[0]![0] as Feature).id).toBe("r4");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("without any group, the bar is as flat as ever — no trigger", () => {
    bar([]);
    const barEl = elementOfBar();
    expect(within(barEl).queryByRole("button", { name: "Abordagem" })).toBeNull();

    expect(
      [...barEl.querySelectorAll("[data-recurso-id]")].map((b) => b.getAttribute("data-recurso-id")),
    ).toEqual(["r1", "r2", "r3", "r4"]);
  });
});
