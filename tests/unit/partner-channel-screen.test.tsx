import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
  },
}));
const toastOk = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (m: string) => toastOk(m), error: (m: string) => toastError(m) },
}));
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: vi.fn(async () => true) }));
const replaceMock = vi.fn();
const router = { replace: (...a: unknown[]) => replaceMock(...a) };
let paramsOfUrl = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => paramsOfUrl,
}));

import { PartnerChannelClient } from "@/components/connections/PartnerChannelClient";

const desconectado = {
  data: {
    label: "Zernio",
    connected: false,
    account_id: null,
    phone_number: null,
    display_name: null,
    status: null,
    has_api_key: false,
    webhook_url: null,
  },
};

const connected = {
  data: {
    ...desconectado.data,
    connected: true,
    account_id: "acc_1",
    phone_number: "+19392301037",
    display_name: "MP wp",
    status: "WORKING",
    has_api_key: true,
    webhook_url: "https://crm.exemplo/api/v1/webhooks/channel/tok123",
  },
};

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  toastOk.mockReset();
  toastError.mockReset();
  replaceMock.mockReset();
  paramsOfUrl = new URLSearchParams();
});

describe("initial state", () => {
  it("shows the brand that came from the SERVER, not a string from the screen", async () => {


    getMock.mockResolvedValue(desconectado);
    render(<PartnerChannelClient />);
    expect(await screen.findByText(/Connect via Zernio/)).toBeInTheDocument();
  });

  it("says it's not connected when it's not", async () => {
    getMock.mockResolvedValue(desconectado);
    render(<PartnerChannelClient />);
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
  });

  it("shows the number when already connected", async () => {
    getMock.mockResolvedValue(connected);
    render(<PartnerChannelClient />);
    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText(/\+19392301037/)).toBeInTheDocument();
  });

  it("with a recorded key, the field says it exists — it never shows which one it is", async () => {
    getMock.mockResolvedValue(connected);
    render(<PartnerChannelClient />);
    const field = await screen.findByLabelText(/API key/);
    await waitFor(() =>
      expect(field).toHaveAttribute("placeholder", "saved — fill in to replace it"),
    );
    expect((field as HTMLInputElement).value).toBe("");
    expect(field).toHaveAttribute("type", "password");
  });

  it("failure to read the status does not lock the screen — the form continues to serve", async () => {
    getMock.mockRejectedValue(new Error("500"));
    render(<PartnerChannelClient />);
    expect(await screen.findByLabelText(/API key/)).toBeInTheDocument();
  });
});

describe("conectar", () => {
  const fill = async () => {
    fireEvent.change(await screen.findByLabelText("Account"), { target: { value: "acc_1" } });
    fireEvent.change(screen.getByLabelText(/API key/), { target: { value: "sk_live_x" } });
  };

  it("the button is disabled without both fields", async () => {
    getMock.mockResolvedValue(desconectado);
    render(<PartnerChannelClient />);
    const button = await screen.findByRole("button", { name: /Connect/i });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Account"), { target: { value: "acc_1" } });
    expect(button).toBeDisabled();
  });

  it("send account and key for the route", async () => {
    getMock.mockResolvedValue(desconectado);
    postMock.mockResolvedValue({
      data: {
        webhook_url: "https://x/w/1",
        webhook_secret: "s3cr3t",
        phone_number: null,
        quality_rating: null,
      },
    });
    render(<PartnerChannelClient />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: /Connect/i }));

    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/channels/partner", {
        account_id: "acc_1",
        api_key: "sk_live_x",
      }),
    );
  });

  it("AFTER connecting, it shows the URL and secret, with the warning that without this you will not receive", async () => {
    getMock.mockResolvedValue(desconectado);
    postMock.mockResolvedValue({
      data: {
        webhook_url: "https://crm.exemplo/api/v1/webhooks/channel/tok123",
        webhook_secret: "segredo-do-webhook",
        phone_number: "+19392301037",
        quality_rating: "GREEN",
      },
    });
    render(<PartnerChannelClient />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: /Connect/i }));

    expect(await screen.findByText(/Receiving isn't connected yet/)).toBeInTheDocument();
    expect(
      screen.getByText("https://crm.exemplo/api/v1/webhooks/channel/tok123"),
    ).toBeInTheDocument();
    expect(screen.getByText("segredo-do-webhook")).toBeInTheDocument();

    expect(screen.getByText(/sends but doesn't receive/)).toBeInTheDocument();
  });

  it("the key leaves the field after being recorded — it does not leave an additional copy of the secret", async () => {
    getMock.mockResolvedValue(desconectado);
    postMock.mockResolvedValue({ data: { webhook_url: "https://x/w/1", webhook_secret: "s" } });
    render(<PartnerChannelClient />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: /Connect/i }));

    await waitFor(() =>
      expect((screen.getByLabelText(/API key/) as HTMLInputElement).value).toBe(""),
    );
  });

  it("credential refused shows the provider's reason, not a generic error", async () => {
    getMock.mockResolvedValue(desconectado);
    postMock.mockRejectedValue(new Error("Key refused by the provider."));
    render(<PartnerChannelClient />);
    await fill();
    fireEvent.click(screen.getByRole("button", { name: /Connect/i }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Key refused by the provider."));

    expect(screen.queryByText(/Receiving isn't connected yet/)).not.toBeInTheDocument();
  });

  it("already connected shows the webhook URL but NOT the secret", async () => {
    getMock.mockResolvedValue(connected);
    render(<PartnerChannelClient />);
    expect(
      await screen.findByText("https://crm.exemplo/api/v1/webhooks/channel/tok123"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Secret \(signature\)/)).not.toBeInTheDocument();
  });
});

describe("one click, through the installation provider's account", () => {
  const withOneClick = { data: { ...desconectado.data, um_clique: true } };
  const assign = vi.fn();
  beforeEach(() => {
    assign.mockReset();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...window.location, assign },
    });
  });

  it("no connection: the one-click button appears, and the self-key is one step away", async () => {
    getMock.mockResolvedValue(withOneClick);
    render(<PartnerChannelClient />);
    expect(
      await screen.findByRole("button", { name: "Connect my WhatsApp" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/The number already uses the WhatsApp Business app/)).toBeChecked();
    expect(screen.queryByLabelText(/API key/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /use my key/ }));
    expect(screen.getByLabelText(/API key/)).toBeInTheDocument();
  });

  it("the button asks the server for the page, with the coexistence choice, and navigates to it", async () => {
    getMock.mockResolvedValue(withOneClick);
    postMock.mockResolvedValue({ data: { url: "https://provedor.test/cadastro?x=1" } });
    render(<PartnerChannelClient />);
    fireEvent.click(await screen.findByLabelText(/New number, or one already on the official API/));
    fireEvent.click(screen.getByRole("button", { name: "Connect my WhatsApp" }));
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/channels/partner/um-clique", {
        acao: "iniciar",
        coexistencia: false,
      }),
    );
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://provedor.test/cadastro?x=1"));
  });

  it("The return URL is delivered to the server once, and the URL is cleaned", async () => {
    paramsOfUrl = new URLSearchParams({
      aba: "parceiro",
      parceiro_estado: "estado-assinado",
      parceiro_conta: "b".repeat(24),
      parceiro_perfil: "a".repeat(24),
    });
    getMock.mockResolvedValue(withOneClick);
    postMock.mockResolvedValue({ data: { connected: true } });
    render(<PartnerChannelClient />);
    await waitFor(() =>
      expect(postMock).toHaveBeenCalledWith("/api/v1/channels/partner/um-clique", {
        acao: "concluir",
        estado: "estado-assinado",
        account_id: "b".repeat(24),
        profile_id: "a".repeat(24),
        erro: undefined,
      }),
    );
    expect(replaceMock).toHaveBeenCalledWith("?aba=parceiro", { scroll: false });
    await waitFor(() => expect(toastOk).toHaveBeenCalled());
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it("returns with Meta refusal: the server's reason appears", async () => {
    paramsOfUrl = new URLSearchParams({
      aba: "parceiro",
      parceiro_estado: "e",
      parceiro_erro: "connection_cancelled",
    });
    getMock.mockResolvedValue(withOneClick);
    postMock.mockRejectedValue(new Error("The connection was canceled in the Meta window."));
    render(<PartnerChannelClient />);
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("The connection was canceled in the Meta window."),
    );
    expect(postMock.mock.calls[0]?.[1]).toMatchObject({
      acao: "concluir",
      erro: "connection_cancelled",
    });
  });

  it("connected by installation: without key field, with reconnect and automatic webhook", async () => {
    getMock.mockResolvedValue({
      data: {
        ...connected.data,
        has_api_key: false,
        um_clique: true,
        pela_instalacao: true,
        webhook_automatico: true,
      },
    });
    render(<PartnerChannelClient />);
    expect(
      await screen.findByRole("button", { name: "Reconnect my WhatsApp" }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/API key/)).not.toBeInTheDocument();
    expect(screen.getByText(/Set up automatically at the provider:/)).toBeInTheDocument();

    expect(
      screen.queryByText("https://crm.exemplo/api/v1/webhooks/channel/tok123"),
    ).not.toBeInTheDocument();
  });
});

describe("own key with webhook registered by route", () => {
  it("does not ask to paste anything when the provider accepted the webhook", async () => {
    getMock.mockResolvedValue(desconectado);
    postMock.mockResolvedValue({
      data: {
        webhook_url: "https://x/w/1",
        webhook_secret: null,
        phone_number: null,
        quality_rating: null,
        webhook_automatico: true,
      },
    });
    render(<PartnerChannelClient />);
    fireEvent.change(await screen.findByLabelText("Account"), { target: { value: "acc_1" } });
    fireEvent.change(screen.getByLabelText(/API key/), { target: { value: "sk_live_x" } });
    fireEvent.click(screen.getByRole("button", { name: /Connect/i }));
    expect(await screen.findByText("Webhook configured")).toBeInTheDocument();
    expect(screen.queryByText(/Receiving isn't connected yet/)).not.toBeInTheDocument();
  });
});
