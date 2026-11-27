import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AddCredentialDialog } from "./AddCredentialDialog";
import type { ProvedorComChave } from "@/lib/ai/pontos/provedores";

const api = vi.hoisted(() => ({ post: vi.fn() }));
/** Assert against `toast`, which displays the subscription provider notice (#2952). */
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../_actions", () => ({ refreshCredentialsView: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("sonner", () => ({ toast }));

function mount(initialProvider?: ProvedorComChave) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <AddCredentialDialog open onOpenChange={() => {}} providerInicial={initialProvider} />
    </QueryClientProvider>,
  );
}

describe("AddCredentialDialog — provider guidance", () => {
  it("explains when to use the selected provider, defaulting to Anthropic", () => {
    mount();
    expect(screen.getByText(/The recommended default for talking with the customer:/)).toBeInTheDocument();
  });

  it("links to where the selected provider issues keys", () => {
    mount();
    expect(screen.getByRole("link", { name: "Where to get the key" })).toHaveAttribute(
      "href",
      "https://console.anthropic.com/settings/keys",
    );
  });

  it("saves with just a key and uses the provider name if no name is entered", async () => {
    // Observed in use: people pasted just the key and got stuck on a required
    // "Name" field they did not understand.
    api.post.mockResolvedValue({ data: { id: "c1" } });
    mount("typesafe");
    expect(screen.getByLabelText("Name")).not.toBeRequired();
    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "apikey_0123456789abcdef" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith("/api/v1/ai/credentials", {
      provider: "typesafe",
      label: "Jev (TypeSafe AI)",
      api_key: "apikey_0123456789abcdef",
    });
  });

  it("uses the provider's key prefix instead of a generic 'sk-...' placeholder", () => {
    mount();
    expect(screen.getByLabelText("Key")).toHaveAttribute("placeholder", "sk-ant-…");
  });

  it("asks for the custom provider's base URL and saves only after a successful test", async () => {
    // The operator chooses the address, so validate it first. Here the
    // connectivity test fails and creation is never called.
    api.post.mockClear();
    api.post.mockImplementation((url: string) =>
      url.endsWith("/credentials/test")
        ? Promise.resolve({ data: { ok: false, models: [], error: "provider_status_404" } })
        : Promise.resolve({ data: { id: "c1" } }),
    );
    mount("custom");

    expect(screen.getByLabelText("Address (base URL)")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Key"), {
      target: { value: "sk-gateway-0123456789" },
    });
    fireEvent.change(screen.getByLabelText("Address (base URL)"), {
      target: { value: "https://gw.exemplo/v1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/api/v1/ai/credentials/test", {
        base_url: "https://gw.exemplo/v1",
        api_key: "sk-gateway-0123456789",
      }),
    );

    // The failed connectivity test prevents creation.
    expect(api.post).not.toHaveBeenCalledWith("/api/v1/ai/credentials", expect.anything());

    // Explain the failure on the field the person just filled in.
    expect(await screen.findByText(/não respondeu em \/models/)).toBeInTheDocument();
  });

  it("creates the custom provider credential after the connectivity test succeeds", async () => {
    api.post.mockClear();
    api.post.mockImplementation((url: string) =>
      url.endsWith("/credentials/test")
        ? Promise.resolve({ data: { ok: true, models: ["gpt-x"], error: null } })
        : Promise.resolve({ data: { id: "c2" } }),
    );
    mount("custom");

    fireEvent.change(screen.getByLabelText("Key"), {
      target: { value: "sk-gateway-0123456789" },
    });
    fireEvent.change(screen.getByLabelText("Address (base URL)"), {
      target: { value: "https://gw.exemplo/v1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/api/v1/ai/credentials", {
        provider: "custom",
        label: "Custom provider (OpenAI-compatible)",
        api_key: "sk-gateway-0123456789",
        base_url: "https://gw.exemplo/v1",
      }),
    );
  });
});

describe("AddCredentialDialog — subscription provider credentials (#2952)", () => {
  const SUBSCRIPTION_MESSAGE =
    "The ChatGPT account isn't registered by pasting a key: it connects through the login button in AI › Credentials.";

  it("accepts a blank key and explains where to connect the account", async () => {
    api.post.mockClear();
    toast.error.mockClear();
    mount("openai-assinatura");

    // There is no key to paste, so the field is optional and the screen explains where to connect.
    expect(screen.getByLabelText("Key")).not.toBeRequired();
    expect(screen.getByText(SUBSCRIPTION_MESSAGE)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }));

    // A blank key causes no field error and sends no request. Posting an
    // empty key would only make the route return the same message.
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(SUBSCRIPTION_MESSAGE),
    );
    expect(screen.queryByText("Key too short")).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("still requires a key with the same minimum length for other providers", async () => {
    api.post.mockClear();
    mount("anthropic");

    expect(screen.getByLabelText("Key")).toBeRequired();

    fireEvent.change(screen.getByLabelText("Key"), { target: { value: "curta" } });
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }));

    expect(await screen.findByText("Key too short")).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });
});
