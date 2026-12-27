import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CommandPalette } from "@/components/shell/CommandPalette";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

const push = vi.fn();
const authRef: { user: Pick<AuthUser, "is_platform_admin">; activeOrg: ActiveOrg | null } = {
  user: { is_platform_admin: false },
  activeOrg: { orgId: "org-1", name: "Org", role: "admin" },
};

vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => authRef }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function howRole(role: ActiveOrg["role"]) {
  authRef.activeOrg = { orgId: "org-1", name: "Org", role };
}

afterEach(() => {
  cleanup();
  push.mockClear();
  howRole("admin");
});

function open() {
  return render(<CommandPalette open onOpenChange={() => {}} />);
}

describe("CommandPalette", () => {
  it("finds a screen that the sidebar doesn't show", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "knowledge");
    expect(screen.getByRole("option", { name: /Knowledge/ })).toBeTruthy();
  });

  it("ignore accent, because no one types accent in a hurry", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "budget");
    expect(screen.getByRole("option", { name: /Usage and budget/ })).toBeTruthy();
  });

  it("also search the description, not just the label", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "Radar");
    expect(screen.getByRole("option", { name: /Radar/ })).toBeTruthy();
  });

  it("finds Jev by name, even though he doesn't have his own screen", async () => {
    const user = userEvent.setup();
    open();


    await user.type(screen.getByRole("combobox"), "jev");
    const option = screen.getByRole("option", { name: /Providers/ });

    const description = option.querySelector("p")!.textContent!;
    expect(description.indexOf("Jev"), description).toBeGreaterThanOrEqual(0);
    expect(description.indexOf("Jev"), "o Jev tem de vir no começo").toBeLessThan(20);
  });

  it("the highlighted item's supporting text uses the highlight's foreground color, not gray", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "jev");
    const destacada = screen.getByRole("option", { selected: true });


    for (const support of [destacada.querySelector("p")!, destacada.querySelector("span.uppercase")!]) {
      expect(support.classList).toContain("text-accent-foreground");
      expect(support.className).not.toMatch(/text-accent-foreground\//);
      expect(support.className).not.toContain("text-muted-foreground");
    }
  });

  it("respect the role", async () => {
    howRole("agent");
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "audit");
    expect(screen.queryByRole("option", { name: /Audit Log/ })).toBeNull();
  });

  it("Enter navigates to the highlighted item", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "knowledge");
    await user.keyboard("{Enter}");
    expect(push).toHaveBeenCalledWith("/app/ai/knowledge/sources");
  });

  it("Down arrow moves highlight before Enter", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "a");
    await user.keyboard("{ArrowDown}{Enter}");
    const second = screen.getAllByRole("option")[1];
    expect(second).toBeDefined();
    expect(push).toHaveBeenCalledWith(second?.getAttribute("data-href"));
  });

  it("no text, offers work of the day instead of empty screen", () => {
    open();
    expect(screen.getByRole("option", { name: /Inbox/ })).toBeTruthy();
  });

  it("say when you didn't find it, instead of disappearing without explanation", async () => {
    const user = userEvent.setup();
    open();
    await user.type(screen.getByRole("combobox"), "zzzzzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(/Nothing found/i)).toBeTruthy();
  });

  it("allows you to filter by categories using the buttons", async () => {
    const user = userEvent.setup();
    open();
    const btnService = screen.getByRole("button", { name: /Support/i });
    expect(btnService).toBeTruthy();
    await user.click(btnService);

    expect(screen.getByRole("option", { name: /Inbox/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Contacts/ })).toBeNull();
  });

  it("in the catalogue, open in Customer Service and the arrow follows the order of the screen", async () => {
    const user = userEvent.setup();
    open();


    const options = screen.getAllByRole("option");
    expect(options[0]?.getAttribute("data-href")).toBe("/app/inbox");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(push).toHaveBeenCalledWith(options[1]?.getAttribute("data-href"));
  });
});
