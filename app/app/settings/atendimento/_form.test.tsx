import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CustomerServiceForm, type CustomerServiceConfig } from "./_form";
import {
  MAX_DEADLINE_MINUTES,
  MAX_RETURN_DEADLINE_MINUTES,
} from "@/lib/escalation/devolucao-automatica";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const fetcher = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset();
  fetcher.mockResolvedValue({ ok: true, json: async () => ({ data: {} }) });
});

const inicial: CustomerServiceConfig = {
  mode: "manual",
  max_retries: 5,
  backoff_seconds: 60,
  visibility_mode: "all",
  handoff_return_after_minutes: null,
  conversation_stays_with_attendant: false,
  manual_reply_silence_minutes: null,
};

function corpoDoPatch(): Record<string, unknown> {
  const chamada = fetcher.mock.calls[0];
  expect(chamada, "o PATCH não saiu").toBeDefined();
  return JSON.parse((chamada![1] as { body: string }).body) as Record<string, unknown>;
}

describe("Customer service distribution — return to the agent automatically", () => {
  it("disabled by default: no minutes field, and the saved body carries null", async () => {
    render(<CustomerServiceForm initial={{ ...inicial, mode: "round_robin" }} />);
    expect(screen.getByTestId("devolver-sozinho")).not.toBeChecked();
    expect(screen.queryByLabelText("Minutes without a reply from the team")).not.toBeInTheDocument();

    // Mexe em outra coisa só para o Salvar destravar.
    fireEvent.click(screen.getByTestId("opcao-modo-manual"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ mode: "manual", handoff_return_after_minutes: null });
  });

  it("enabling suggests 60 min, accepts another value and saves the minutes in the body", async () => {
    render(<CustomerServiceForm initial={inicial} />);
    fireEvent.click(screen.getByTestId("devolver-sozinho"));

    const minutos = screen.getByLabelText("Minutes without a reply from the team");
    expect(minutos).toHaveValue(60);
    fireEvent.change(minutos, { target: { value: "45" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ handoff_return_after_minutes: 45 });
  });

  it("disabling again restores null — does not retain a hidden number", async () => {
    render(<CustomerServiceForm initial={{ ...inicial, handoff_return_after_minutes: 90 }} />);
    expect(screen.getByLabelText("Minutes without a reply from the team")).toHaveValue(90);
    fireEvent.click(screen.getByTestId("devolver-sozinho"));
    expect(screen.queryByLabelText("Minutes without a reply from the team")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ handoff_return_after_minutes: null });
  });

  it("accepts 5.000 minutes: saves 5.000 in the body and the field reports the 30-day cap", async () => {
    render(<CustomerServiceForm initial={inicial} />);
    fireEvent.click(screen.getByTestId("devolver-sozinho"));

    const minutos = screen.getByLabelText("Minutes without a reply from the team");
    expect(minutos).toHaveAttribute("max", String(MAX_RETURN_DEADLINE_MINUTES));
    fireEvent.change(minutos, { target: { value: "5000" } });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ handoff_return_after_minutes: 5000 });
  });

  it("a company with 5.000 saved minutes sees 5.000 in the field after reloading", () => {
    render(<CustomerServiceForm initial={{ ...inicial, handoff_return_after_minutes: 5000 }} />);
    expect(screen.getByLabelText("Minutes without a reply from the team")).toHaveValue(5000);
  });

  it("control for the other setting: mobile silence still has a 24 h cap", () => {
    render(<CustomerServiceForm initial={inicial} />);
    expect(screen.getByLabelText("Minutes of AI silence after a reply from the phone")).toHaveAttribute(
      "max",
      String(MAX_DEADLINE_MINUTES),
    );
  });
});

describe("Customer service distribution — the conversation stays with the person who handled it", () => {
  it("disabled by default, and saving another setting sends false", async () => {
    render(<CustomerServiceForm initial={inicial} />);
    expect(screen.getByTestId("fica-com-quem-atendeu")).not.toBeChecked();
    fireEvent.click(screen.getByTestId("opcao-modo-round_robin"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ conversation_stays_with_attendant: false });
  });

  it("enabling sends true", async () => {
    render(<CustomerServiceForm initial={inicial} />);
    fireEvent.click(screen.getByTestId("fica-com-quem-atendeu"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ conversation_stays_with_attendant: true });
  });

  it("a company with the setting enabled sees the checkbox selected", () => {
    render(<CustomerServiceForm initial={{ ...inicial, conversation_stays_with_attendant: true }} />);
    expect(screen.getByTestId("fica-com-quem-atendeu")).toBeChecked();
  });
});

describe("Customer service distribution — AI silence after a mobile reply (#2005)", () => {
  const ROTULO = "Minutes of AI silence after a reply from the phone";

  it("a company without a setting sees the default 60, and saving another setting records no number", async () => {
    render(<CustomerServiceForm initial={inicial} />);
    expect(screen.getByLabelText(ROTULO)).toHaveValue(60);
    fireEvent.click(screen.getByTestId("opcao-modo-round_robin"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ manual_reply_silence_minutes: null });
  });

  it("entering 15 sends 15 in the saved body", async () => {
    render(<CustomerServiceForm initial={inicial} />);
    fireEvent.change(screen.getByLabelText(ROTULO), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(corpoDoPatch()).toMatchObject({ manual_reply_silence_minutes: 15 });
  });

  it("a company with 15 min saved sees 15 in the field", () => {
    render(<CustomerServiceForm initial={{ ...inicial, manual_reply_silence_minutes: 15 }} />);
    expect(screen.getByLabelText(ROTULO)).toHaveValue(15);
  });
});

describe("What each attendant sees — sector mode belongs to the sectors module (#4022)", () => {
  const TITULO = "Yours and your department's";
  it("module disabled: sector mode is not offered", () => {
    render(<CustomerServiceForm initial={inicial} />);
    expect(screen.queryByText(TITULO)).toBeNull();
  });
  it("module enabled: sector mode appears", () => {
    render(<CustomerServiceForm initial={inicial} setoresLigado />);
    expect(screen.getByText(TITULO)).toBeInTheDocument();
  });
  it("module disabled with the mode ALREADY saved: stays visible so the company can change it", () => {
    render(<CustomerServiceForm initial={{ ...inicial, visibility_mode: "own_and_sector" }} />);
    expect(screen.getByText(TITULO)).toBeInTheDocument();
  });
});
