import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({
      data: {
        fuso: "Asia/Tokyo",
        agendas: [
          {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            channel_session_id: STORE,
            starts_at: "2026-10-10T18:00:00.000Z",
            ends_at: "2026-10-10T20:00:00.000Z",
            status: "scheduled",
          },
        ],
      },
    })),
    post: vi.fn(),
    delete: vi.fn(),
  },
}));

import { AgendaDePausa, paredeParaInstante } from "./AgendaDePausa";

const STORE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const WITHOUT_NAME = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

describe("paredeParaInstante — typed time becomes an instant in the organization timezone", () => {
  it("03:00 in São Paulo is 06:00 UTC, not 03:00 UTC", () => {
    expect(paredeParaInstante("2026-10-10T03:00", "America/Sao_Paulo")).toBe("2026-10-10T06:00:00.000Z");
  });

  it("03:00 in Tokyo is 18:00 UTC on the previous day", () => {
    expect(paredeParaInstante("2026-10-10T03:00", "Asia/Tokyo")).toBe("2026-10-09T18:00:00.000Z");
  });

  it("A value outside the datetime-local format is null", () => {
    expect(paredeParaInstante("", "America/Sao_Paulo")).toBeNull();
    expect(paredeParaInstante("2026-10-10 03:00", "America/Sao_Paulo")).toBeNull();
  });
});

describe("AgendaDePausa — what the operator reads", () => {
  it(
    "The selector shows the connection name and the list shows time in the organization timezone",
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup({ delay: null });
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <AgendaDePausa
            canais={[
              { id: STORE, display_name: "Loja Centro", phone_number: "5511999990000" },
              { id: WITHOUT_NAME, display_name: null, phone_number: "5511888880000" },
            ]}
          />
        </QueryClientProvider>,
      );

      await user.click(screen.getByRole("button", { name: "Schedule pause" }));

      const row = await screen.findByText(/Loja Centro/);
      expect(row.textContent).toMatch(/10\/11\/26.*3:00 AM/);

      await user.click(screen.getByRole("combobox"));
      const options = (await screen.findAllByRole("option")).map((o) => o.textContent);
      expect(options).toEqual(["For all connections", "Loja Centro", "5511888880000"]);
      expect(options.join(" ")).not.toContain(STORE);
    },
  );
});
