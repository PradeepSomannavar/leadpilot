import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { UpdatePanel } from "./UpdatePanel";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/system/useSystemVersion", () => ({
  useSystemVersion: () => ({
    data: {
      current_version: "1.0.0",
      latest_version: "1.2.0",
      update_available: true,
      notes: {
        requires_attention: [
          { version: "1.1.0", texto: "**Back up the database.**" },
          { version: "1.2.0", texto: "**Check the mail server.**" },
        ],
        sections: [{ version: "1.2.0", body: "Updated deployment instructions." }],
        complete: true,
      },
    },
  }),
}));

it("shows version information and every release warning without deployment controls", () => {
  render(<UpdatePanel />);

  expect(screen.getByText("1.0.0")).toBeInTheDocument();
  expect(screen.getByText("New version: 1.2.0")).toBeInTheDocument();
  expect(screen.getByText(/Back up the database/)).toBeInTheDocument();
  expect(screen.getByText(/Check the mail server/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Read the deployment instructions" }))
    .toHaveAttribute("href", expect.stringContaining("/docs/runbooks/manual-docker-updates.md"));
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
