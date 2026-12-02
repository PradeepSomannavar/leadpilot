import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fireEvent, render, screen, cleanup, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { NAV_GROUPS } from "@/lib/navigation/catalogo";
import { NAV_DESTINATIONS } from "@/lib/navigation/registry";



const crm = NAV_GROUPS.find((g) => g.id === "crm")!;
const stages = NAV_DESTINATIONS.find((d) => d.href === "/app/settings/tenant/pipelines")!;
const WHERE_REGISTER = `add it in ${crm.label} › ${crm.hub!.label} › ${stages.label}.`;
import { afterEach, describe, expect, it, vi } from "vitest";

import { LoseLeadDialog } from "@/components/kanban/LoseLeadDialog";
import { chaveDoQuadro } from "@/hooks/kanban/useBoard";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";
import { motivosDoFunil } from "@/lib/leads/motivos-de-perda-do-funil";
import { MOTIVO_DA_TRANSFERENCIA } from "@/lib/leads/motivo-da-perda";
import type { BoardData } from "@/lib/kanban/types";

const { apiPost } = vi.hoisted(() => ({


  apiPost: vi.fn(async (...argsLocal: unknown[]) => ({ data: {} })),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    post: (...args: unknown[]) => apiPost(...(args as [string, unknown])),
    patch: vi.fn(async () => ({ data: {} })),
    get: vi.fn(async () => ({ data: {} })),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/kanban/local-echo", () => ({
  marcarEcoLocal: vi.fn(),
  liberarEcoLocal: vi.fn(),
  ehEcoLocal: () => false,
}));

if (!("ResizeObserver" in globalThis)) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
}

const PIL = "funil-da-918";
const LEAD = "lead-da-918";

afterEach(() => {
  cleanup();
  apiPost.mockClear();
});


function withPipeline(settings: Record<string, unknown>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  qc.setQueryData(chaveDoQuadro(PIL), { pipeline: { settings } } as unknown as BoardData);
  return qc;
}

function open(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <LoseLeadDialog open onOpenChange={() => {}} leadId={LEAD} pipelineId={PIL} />
    </QueryClientProvider>,
  );
}


const valuesOfReasons = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('input[name="lost-reason"]')).map(
    (r) => r.value,
  );

const radio = (value: string) =>
  document.querySelector<HTMLInputElement>(`input[name="lost-reason"][value="${value}"]`)!;

const confirm = () => screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;

describe("loss reasons configured in the funnel", () => {
  it("offers REGISTERED people in the funnel and disappears with the product standard", () => {
    open(withPipeline({ lost_reasons: ["No budget", "Fora do perfil"] }));

    expect(valuesOfReasons()).toEqual(["No budget", "Fora do perfil", "other"]);

    expect(screen.queryByText("Payment failed")).toBeNull();
  });

  it("engrave the chosen funnel motif, with its text", async () => {
    open(withPipeline({ lost_reasons: ["No budget", "Fora do perfil"] }));

    fireEvent.click(radio("Fora do perfil"));
    fireEvent.click(confirm());

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/lose`, {
      lost_reason: "Fora do perfil",
    });
  });

  it("⭐ with funnel configured, 'Other' WITHOUT detail writes `other` — the escape that the server accepts", async () => {
    open(withPipeline({ lost_reasons: ["No budget"] }));

    fireEvent.click(radio("other"));
    expect(confirm().disabled).toBe(false);

    fireEvent.click(confirm());
    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/lose`, { lost_reason: "other" });
  });

  it("with funnel configured, 'Other' refuses BEFORE CLICK the text that the server would deny", () => {
    open(withPipeline({ lost_reasons: ["No budget"] }));

    fireEvent.click(radio("other"));

    const detail = screen.getByLabelText(/Detail \(optional\)/);
    fireEvent.change(detail, { target: { value: "No budget" } });
    expect(confirm().disabled).toBe(false);

    fireEvent.change(detail, { target: { value: "Cliente mudou de ideia" } });
    expect(confirm().disabled).toBe(true);
    expect(apiPost).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "That loss reason isn't on this pipeline's list — choose one of the configured reasons.",
    );
  });

  it("with funnel configured, 'Other' tells WHERE to register a new reason", () => {


    open(withPipeline({ lost_reasons: ["No budget"] }));
    fireEvent.click(radio("other"));
    expect(screen.getByText(WHERE_REGISTER, { exact: false })).toBeTruthy();
  });

  it("Without a funnel configured, the phrase DOES NOT appear before typing — nothing to correct yet", () => {
    open(withPipeline({}));
    fireEvent.click(radio("other"));
    expect(screen.queryByText(WHERE_REGISTER, { exact: false })).toBeNull();
  });

  it("REPRODUCED BUG (crm.fabrasoftware.com.br): without funnel configured, free text in 'Other' is rejected BEFORE the click, not 500 after", () => {
    open(withPipeline({}));

    fireEvent.click(radio("other"));
    const detail = screen.getByLabelText(/Detail \(optional\)/);
    fireEvent.change(detail, { target: { value: "Lead optou em outra solução" } });

    expect(confirm().disabled).toBe(true);
    expect(apiPost).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe(
      "That loss reason isn't on this pipeline's list — choose one of the configured reasons.",
    );
    expect(screen.getByText(WHERE_REGISTER, { exact: false })).toBeTruthy();
  });

  it("without a funnel configured, the product default and the empty 'other' remain valid", async () => {
    open(withPipeline({}));
    expect(valuesOfReasons()).toEqual(
      CANONICAL_LOST_REASONS.filter((reason) => reason !== MOTIVO_DA_TRANSFERENCIA),
    );

    fireEvent.click(radio("other"));
    expect(confirm().disabled).toBe(false);
    fireEvent.click(confirm());

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith(`/api/v1/leads/${LEAD}/lose`, { lost_reason: "other" });
  });

  it("funnel with EMPTY list falls into default — never in a window for no reason", () => {
    open(withPipeline({ lost_reasons: [] }));
    expect(valuesOfReasons()).toEqual(
      CANONICAL_LOST_REASONS.filter((reason) => reason !== MOTIVO_DA_TRANSFERENCIA),
    );
  });

  it("⭐ SYSTEM reason is not offered — neither without a configured funnel, nor with it registered", () => {
    open(withPipeline({}));
    expect(valuesOfReasons()).not.toContain(MOTIVO_DA_TRANSFERENCIA);

    expect(screen.queryByText("Moved to another pipeline")).toBeNull();

    cleanup();


    open(withPipeline({ lost_reasons: [MOTIVO_DA_TRANSFERENCIA, "No budget"] }));
    expect(valuesOfReasons()).toEqual(["No budget", "other"]);
  });
});

describe("motivesDoFunil (the reading ruler)", () => {
  it("keeps the text as it is in the database and deduplicates it, ignoring spaces", () => {
    expect(
      motivosDoFunil({
        lost_reasons: ["No budget", "No budget", "", "Fora do perfil"],
      }),
    ).toEqual(["No budget", "Fora do perfil"]);
  });

  it("the frame key cannot be literal again anywhere", () => {
    const root = process.cwd();
    for (const file of [
      "hooks/kanban/useMotivosDePerdaDoFunil.ts",
      "tests/unit/kanban-motivos-de-perda-do-funil.test.tsx",
    ]) {
      expect(readFileSync(join(root, file), "utf8"), file).toContain("chaveDoQuadro(");
    }
    const hook = readFileSync(join(root, "hooks/kanban/useMotivosDePerdaDoFunil.ts"), "utf8");
    expect(hook.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")).not.toContain('"board"');
  });

  it("garbage in settings becomes an empty list, not a reason on the screen", () => {
    expect(motivosDoFunil(null)).toEqual([]);
    expect(motivosDoFunil({})).toEqual([]);
    expect(motivosDoFunil({ lost_reasons: "No budget" })).toEqual([]);
  });
});

it("identifies the deal without changing the selected reason or cancellation", () => {
  const qc = withPipeline({ lost_reasons: ["No budget"] });
  const close = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <LoseLeadDialog
        open
        onOpenChange={close}
        leadId={LEAD}
        pipelineId={PIL}
        leadLabel="Negócio de teste"
      />
    </QueryClientProvider>,
  );
  expect(screen.getByText("Negócio de teste")).toBeInTheDocument();
  expect(valuesOfReasons()).toEqual(["No budget", "other"]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(close).toHaveBeenCalledWith(false);
  expect(apiPost).not.toHaveBeenCalled();
});
