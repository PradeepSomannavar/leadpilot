import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/app/actions/onboarding/skipWhatsapp", () => ({
  skipWhatsapp: vi.fn(),
  markWhatsappConfigured: vi.fn(),
}));

vi.mock("@/components/connections/OfficialChannelClient", () => ({
  OfficialChannelClient: () => <div data-testid="dublê-oficial" />,
}));
vi.mock("@/components/connections/PartnerChannelClient", () => ({
  PartnerChannelClient: () => <div data-testid="dublê-parceiro" />,
}));

import { ConnectWhatsappClient } from "@/app/onboarding/connect-whatsapp/_client";


let calls: string[] = [];

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown, init?: { method?: string }) => {
      calls.push(`${init?.method ?? "GET"} ${String(url)}`);
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { status: "SCAN_QR_CODE", session: "org_teste" } }),
      } as unknown as Response;
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function build(props?: { oficialPodeReceber?: boolean }) {
  return render(
    <ConnectWhatsappClient
      wahaConfigured
      sessionName="org_teste"
      oficialPodeReceber={props?.oficialPodeReceber ?? true}
    />,
  );
}


function callsOfSession(): string[] {
  return calls.filter((c) => c.includes("/onboarding/whatsapp/session"));
}

describe("the phone step asks how the person already uses the number", () => {
  it("opens with the question and the three forms, not the code", () => {
    build();

    expect(screen.getByText(/How do you already use that number\?/i)).toBeTruthy();
    expect(screen.getByTestId("forma-qr")).toBeTruthy();
    expect(screen.getByTestId("forma-oficial")).toBeTruthy();
    expect(screen.getByTestId("forma-parceiro")).toBeTruthy();


    expect(screen.queryByAltText(/código qr/i)).toBeNull();
  });

  it("DO NOT create the channel session while no one chose it", () => {
    build();


    expect(callsOfSession()).toEqual([]);
  });

  it("Choosing the code on your cell phone is what makes the session go up", async () => {
    build();
    expect(callsOfSession()).toEqual([]);

    fireEvent.click(screen.getByTestId("forma-qr").querySelector("input")!);

    await waitFor(() => {
      expect(callsOfSession().some((c) => c.startsWith("POST"))).toBe(true);
    });
  });

  it("choosing official account takes you to the official channel, and does NOT create a code session", async () => {
    build();

    fireEvent.click(screen.getByTestId("forma-oficial").querySelector("input")!);

    await waitFor(() => expect(screen.getByTestId("dublê-oficial")).toBeTruthy());
    expect(screen.queryByTestId("dublê-parceiro")).toBeNull();


    expect(callsOfSession()).toEqual([]);
  });

  it("choosing partner provider leads to partner channel", async () => {
    build();

    fireEvent.click(screen.getByTestId("forma-parceiro").querySelector("input")!);

    await waitFor(() => expect(screen.getByTestId("dublê-parceiro")).toBeTruthy());
    expect(screen.queryByTestId("dublê-oficial")).toBeNull();
    expect(callsOfSession()).toEqual([]);
  });

  it("You can go back and change forms — choosing doesn't lock the door", async () => {
    build();

    fireEvent.click(screen.getByTestId("forma-oficial").querySelector("input")!);
    await waitFor(() => expect(screen.getByTestId("dublê-oficial")).toBeTruthy());

    fireEvent.click(screen.getByTestId("voltar-para-escolha"));



    await waitFor(() => expect(screen.getByText(/How do you already use that number\?/i)).toBeTruthy());
    expect(screen.getByTestId("forma-qr")).toBeTruthy();
  });

  it("the solutions already exist in the question — no state is an alley", () => {
    build();



    expect(screen.getByRole("button", { name: /Skip for now/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /I connected somewhere else/i })).toBeTruthy();
  });

  it("warns that the server still does not receive it via the official route, BEFORE the form", async () => {
    build({ oficialPodeReceber: false });

    fireEvent.click(screen.getByTestId("forma-oficial").querySelector("input")!);

    await waitFor(() =>
      expect(screen.getByText(/This server isn't ready to RECEIVE through this path yet\./i)).toBeTruthy(),
    );
  });

  it("with the server ready, the warning does not appear", async () => {
    build({ oficialPodeReceber: true });

    fireEvent.click(screen.getByTestId("forma-oficial").querySelector("input")!);

    await waitFor(() => expect(screen.getByTestId("dublê-oficial")).toBeTruthy());
    expect(screen.queryByText(/ainda não está pronto para RECEBER/i)).toBeNull();
  });
});
