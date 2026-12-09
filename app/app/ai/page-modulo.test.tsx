import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { modulosLigadosMock: enabledModulesMock } = vi.hoisted(() => ({ modulosLigadosMock: vi.fn() }));

vi.mock("@/lib/auth/server", () => ({
  requireAuth: vi.fn().mockResolvedValue({ idioma: "pt-BR", is_platform_admin: false, support: false }),
  resolveActiveOrg: vi.fn().mockResolvedValue({ role: "admin", interface_settings: undefined }),
}));
vi.mock("@/lib/installation/modulos", () => ({ enabledModules: enabledModulesMock }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import AiHubPage from "./page";

afterEach(cleanup);

const supportFlowsLink = () => document.querySelector('a[href="/app/ai/atendimento"]');

describe("support flows module on the AI hub", () => {
  it("hides the card when the module is disabled", async () => {
    enabledModulesMock.mockResolvedValue([]);
    render(await AiHubPage());
    // Positive control: the hub rendered, as shown by the neighboring routers link.
    expect(document.querySelector('a[href="/app/ai/routers"]')).not.toBeNull();
    expect(supportFlowsLink()).toBeNull();
    expect(screen.queryByText("Support flows")).toBeNull();
  });

  it("shows the card when the module is enabled", async () => {
    enabledModulesMock.mockResolvedValue(["fluxos_atendimento"]);
    render(await AiHubPage());
    expect(supportFlowsLink()).not.toBeNull();
  });
});
