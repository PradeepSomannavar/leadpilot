import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, describe, expect, it, vi, beforeEach } from "vitest";

const setActiveOrg = vi.fn(async () => ({ ok: true }));
const replace = vi.fn();

vi.mock("@/app/actions/shell/setActiveOrg", () => ({
  setActiveOrg: (...args: unknown[]) => setActiveOrg(...(args as [])),
}));
vi.mock("@/components/shell/OrganizationTransitionProvider", () => ({
  useOrganizationTransition: () => ({ begin: vi.fn(), cancel: vi.fn() }),
}));
const realWindow = window;
vi.stubGlobal("window", new Proxy(realWindow, {
  get(target, property) {
    if (property === "location") return { ...target.location, assign: replace };
    return Reflect.get(target, property, target);
  },
}));

import { OtherOrganizations } from "@/app/onboarding/_components/OtherOrganizations";

afterEach(cleanup);
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  setActiveOrg.mockClear();
  replace.mockClear();
});

describe("the wizard output", () => {
  it("does not exist for those who only have this organization", () => {
    render(<OtherOrganizations outras={[]} />);
    expect(screen.queryByTestId("sair-do-onboarding")).toBeNull();
  });

  it("with an organization, the label says WHERE you are going", () => {


    render(<OtherOrganizations outras={[{ id: "o1", nome: "Clínica Vida" }]} />);
    expect(screen.getByTestId("sair-do-onboarding")).toHaveTextContent("Back to Clínica Vida");
  });

  it("clicking changes the organization AND NAVIGATE — both", async () => {


    render(<OtherOrganizations outras={[{ id: "o1", nome: "Clínica Vida" }]} />);
    fireEvent.click(screen.getByTestId("sair-do-onboarding"));

    await waitFor(() => expect(setActiveOrg).toHaveBeenCalledWith("o1"));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/app/inbox"));
  });

  it("with several, it becomes a menu — and each organization is a destination", async () => {
    const user = userEvent.setup();
    render(
      <OtherOrganizations
        outras={[
          { id: "o1", nome: "Clínica Vida" },
          { id: "o2", nome: "Studio Norte" },
        ]}
      />,
    );
    const trigger = screen.getByTestId("sair-do-onboarding");
    expect(trigger).toHaveTextContent("Go to another organization");
    await user.click(trigger);


    expect(await screen.findByTestId("sair-do-onboarding-item-o1")).toBeInTheDocument();
    expect(screen.getByTestId("sair-do-onboarding-item-o2")).toBeInTheDocument();
  });
});
