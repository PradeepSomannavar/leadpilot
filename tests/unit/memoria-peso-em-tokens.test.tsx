import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { definir: setValue, toastFalso: toastFalse } = vi.hoisted(() => ({
  definir: vi.fn(),
  toastFalso: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/app/actions/settings/definirLimiteDoPesoDaMemoria", () => ({
  definirLimiteDoPesoDaMemoria: setValue,
}));
vi.mock("sonner", () => ({ toast: toastFalse }));

import {
  LimiteDoAviso,
  PesoDaMemoria,
  pesoDaMemoriaEmTokens,
} from "@/app/app/ai/memory/_client";
import { LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA } from "@/lib/schemas/settings";
import type { OrgMemoryEntryRow } from "@/hooks/ai/useOrgMemory";
import { countPayloadTokens } from "@/lib/ai/estimativa-de-tokens";
import { renderOrgMemory } from "@/lib/agent-engine/agent/org-memory";

const TODAY = "2026-10-31";
const LIMIT = LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA;

beforeEach(() => vi.clearAllMocks());

function entry(over: Partial<OrgMemoryEntryRow>): OrgMemoryEntryRow {
  return {
    id: over.id ?? "e1",
    title: over.title ?? "Hours",
    body: over.body ?? "Atendemos das 9h às 18h.",
    source: "manual",
    status: over.status ?? "active",
    created_at: "2026-10-01T00:00:00Z",
    valid_until: over.valid_until ?? null,
  };
}

describe("WeightOfMemoriaEmTokens — the runtime account", () => {
  it("is countPayloadTokens(renderOrgMemory(...)) over text + current learnings", () => {
    const current = entry({ id: "a", body: "x".repeat(700) });
    const expected = countPayloadTokens(
      renderOrgMemory({ content: "Regra da casa.", entries: [current] }),
    );
    expect(pesoDaMemoriaEmTokens("Regra da casa.", [current], TODAY)).toBe(expected);
  });

  it("active learning and OVERCOMING do not add up; archived does not add up; with future term sum", () => {
    const only = pesoDaMemoriaEmTokens("Regra.", [], TODAY);
    const expired = entry({ id: "v", body: "y".repeat(3_500), valid_until: "2026-10-30" });
    const archived = entry({ id: "r", body: "z".repeat(3_500), status: "archived" });
    expect(pesoDaMemoriaEmTokens("Regra.", [expired, archived], TODAY)).toBe(only);
    const worthToday = entry({ id: "h", body: "w".repeat(3_500), valid_until: TODAY });
    expect(pesoDaMemoriaEmTokens("Regra.", [worthToday], TODAY)).toBeGreaterThan(only + 900);
  });

  it("without text and without learning the weight is zero (the block doesn't even enter the prompt)", () => {
    expect(pesoDaMemoriaEmTokens("   ", [], TODAY)).toBe(0);
  });
});

describe("MemoryWeight — the screen", () => {
  it("shows characters and tokens", () => {
    render(<PesoDaMemoria content="Regra da casa." entries={[]} hoje={TODAY} limite={LIMIT} />);
    const weight = screen.getByTestId("memoria-peso").textContent ?? "";
    expect(weight).toContain("14 characters");
    expect(weight).toContain(`≈${pesoDaMemoriaEmTokens("Regra da casa.", [], TODAY)} tokens`);
  });

  it("7,000 characters light up the warning; 700 no", () => {
    const { unmount } = render(<PesoDaMemoria content={"a".repeat(7_000)} entries={[]} hoje={TODAY} limite={LIMIT} />);
    expect(pesoDaMemoriaEmTokens("a".repeat(7_000), [], TODAY)).toBeGreaterThan(LIMIT);
    expect(screen.getByTestId("memoria-peso-aviso").textContent).toContain(
      "This text goes in full into every reply from every agent, read several times per message.",
    );
    unmount();
    render(<PesoDaMemoria content={"a".repeat(700)} entries={[]} hoje={TODAY} limite={LIMIT} />);
    expect(screen.queryByTestId("memoria-peso-aviso")).toBeNull();
  });

  it("Expired learning does not light up the warning that the current one would light up", () => {
    const large = "b".repeat(6_000);
    const { unmount } = render(
      <PesoDaMemoria
        content="Regra."
        entries={[entry({ body: large, valid_until: "2026-10-01" })]}
        hoje={TODAY}
        limite={LIMIT}
      />,
    );
    expect(screen.queryByTestId("memoria-peso-aviso")).toBeNull();
    unmount();
    render(<PesoDaMemoria content="Regra." entries={[entry({ body: large })]} hoje={TODAY} limite={LIMIT} />);
    expect(screen.getByTestId("memoria-peso-aviso")).not.toBeNull();
  });
});

describe("MemoryWeight — the limit is that of the organization", () => {

  const text = "c".repeat(3_500);

  it("a limit configured BELOW the weight lights up the warning that the recommended one would not light up", () => {
    const weight = pesoDaMemoriaEmTokens(text, [], TODAY);
    expect(weight).toBeLessThan(LIMIT);
    expect(weight).toBeGreaterThan(800);
    const { unmount } = render(<PesoDaMemoria content={text} entries={[]} hoje={TODAY} limite={LIMIT} />);
    expect(screen.queryByTestId("memoria-peso-aviso")).toBeNull();
    unmount();
    render(<PesoDaMemoria content={text} entries={[]} hoje={TODAY} limite={800} />);
    expect(screen.getByTestId("memoria-peso-aviso")).not.toBeNull();
  });

  it("a limit configured OVER weight erases the warning that the recommended one would light", () => {
    const large = "d".repeat(7_000);
    expect(pesoDaMemoriaEmTokens(large, [], TODAY)).toBeGreaterThan(LIMIT);
    const { unmount } = render(<PesoDaMemoria content={large} entries={[]} hoje={TODAY} limite={LIMIT} />);
    expect(screen.getByTestId("memoria-peso-aviso")).not.toBeNull();
    unmount();
    render(<PesoDaMemoria content={large} entries={[]} hoje={TODAY} limite={5_000} />);
    expect(screen.queryByTestId("memoria-peso-aviso")).toBeNull();
  });
});

describe("LimiteDoAviso — the current limit and the recommendation", () => {
  it("whoever does not publish the memory sees the limit and the recommendation, without a field", () => {
    render(<LimiteDoAviso limite={3_000} podeEditar={false} onSalvo={() => {}} />);
    expect(screen.getByTestId("memoria-limite").textContent).toBe(
      "Show the weight warning above 3,000 tokens",
    );
    expect(screen.queryByRole("spinbutton")).toBeNull();

    expect(screen.getByText(/Recommended:/).textContent).toBe(
      "Recommended: 1,500 tokens. The memory goes in full into every reply from every agent; the warning only informs, nothing is cut.",
    );
    expect(screen.getByText("Applies to the whole company. Only administrators can change it.")).toBeTruthy();
  });

  it("whoever publishes chooses the number; the screen records the action and passes the value forward", async () => {
    setValue.mockResolvedValue({ ok: true, valor: 3_000, mudou: true });
    const onSaved = vi.fn();
    render(<LimiteDoAviso limite={LIMIT} podeEditar onSalvo={onSaved} />);
    const field = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(field.value).toBe(String(LIMIT));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "3000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(3_000));
    expect(setValue).toHaveBeenCalledWith(3_000);
    expect(toastFalse.success).toHaveBeenCalledWith("Saved");
  });

  it("server refusal says the reason and does not change the current limit", async () => {
    setValue.mockResolvedValue({ ok: false, erro: "sem_permissao" });
    const onSaved = vi.fn();
    render(<LimiteDoAviso limite={LIMIT} podeEditar onSalvo={onSaved} />);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(toastFalse.error).toHaveBeenCalledWith("Only an administrator can change this limit."),
    );
    expect(onSaved).not.toHaveBeenCalled();
  });
});
