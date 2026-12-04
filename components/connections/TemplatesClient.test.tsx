import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";

const mutateAsync = vi.fn();
const savedItems: { valores: Record<string, string> } = { valores: {} };

vi.mock("@/hooks/channels/useTemplates", () => ({
  useTemplates: () => ({
    isPending: false,
    data: {
      data: {
        waba: "123",
        templates: [
          {
            name: "aviso_debriefing_adv",
            language: "pt_BR",
            status: "APPROVED",
            category: "UTILITY",
            rejectedReason: null,
            qualityScore: null,
            parameterFormat: "POSITIONAL",
            contractHash: "h",
            syncedAt: "2026-09-23T00:00:00Z",
            slots: [{ key: "1", expects: "image", onde: "header", valueKey: "header:1" }],
            previews: [],
            savedValues: savedItems.valores,
          },
        ],
      },
    },
  }),
  useSyncTemplates: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveTemplateValues: () => ({ mutateAsync, isPending: false }),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TemplatesClient as TemplatesClientSemProvider } from "./TemplatesClient";

function TemplatesClient() {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <TemplatesClientSemProvider />
    </QueryClientProvider>
  );
}

describe("TemplatesClient — media link saved in the template", () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue({ data: { savedValues: {} } });
    savedItems.valores = {};
  });

  it("Saves the link under the address key without sending anything", async () => {
    render(<TemplatesClient />);
    const field = screen.getByTestId("template-link-midia");
    const button = screen.getByTestId("btn-salvar-link");
    expect(button).toBeDisabled();

    await userEvent.type(field, "https://exemplo.com/banner.jpg");
    expect(button).toBeEnabled();
    await userEvent.click(button);

    expect(mutateAsync).toHaveBeenCalledWith({
      name: "aviso_debriefing_adv",
      language: "pt_BR",
      values: { "header:1": "https://exemplo.com/banner.jpg" },
    });
  });

  it("Starts with the saved link; an empty field removes it", async () => {
    savedItems.valores = { "header:1": "https://exemplo.com/antigo.jpg" };
    render(<TemplatesClient />);
    const fieldLocal = screen.getByTestId("template-link-midia");
    expect(fieldLocal).toHaveValue("https://exemplo.com/antigo.jpg");

    await userEvent.clear(fieldLocal);
    const buttonLocal = screen.getByTestId("btn-salvar-link");
    expect(buttonLocal).toHaveTextContent("Remove link");
    await userEvent.click(buttonLocal);

    expect(mutateAsync).toHaveBeenCalledWith({
      name: "aviso_debriefing_adv",
      language: "pt_BR",
      values: { "header:1": "" },
    });
  });

  it("A non-https link warns in the field and prevents saving", async () => {
    render(<TemplatesClient />);
    await userEvent.type(screen.getByTestId("template-link-midia"), "http://exemplo.com/a.jpg");
    expect(screen.getByTestId("btn-salvar-link")).toBeDisabled();
    expect(screen.getByText(/Use a public link that starts with https:\/\//)).toBeInTheDocument();
  });

  it("When another entry point changes the link, the field follows instead of retaining the old value", () => {
    savedItems.valores = { "header:1": "https://exemplo.com/x1.jpg" };
    const { rerender } = render(<TemplatesClient />);
    savedItems.valores = { "header:1": "https://exemplo.com/x2.jpg" };
    rerender(<TemplatesClient />);
    expect(screen.getByTestId("template-link-midia")).toHaveValue("https://exemplo.com/x2.jpg");
    expect(screen.getByTestId("btn-salvar-link")).toBeDisabled();
  });
});
