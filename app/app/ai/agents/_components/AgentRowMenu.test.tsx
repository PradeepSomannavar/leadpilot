import { render as renderBruto, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentRow } from "@/hooks/ai/useAgent";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("../_actions", () => ({
  archiveAgentAction: vi.fn(),
  duplicateAgentAction: vi.fn(),
  pauseAgentAction: vi.fn(),
  renameAgentAction: vi.fn(),
  unpauseAgentAction: vi.fn(),
}));

import { toast } from "sonner";
import { archiveAgentAction, duplicateAgentAction, renameAgentAction } from "../_actions";
import { agentsListQueryKey } from "@/hooks/ai/useAgents";
import { AgentRowMenu } from "./AgentRowMenu";

let queryClient: QueryClient;
function render(ui: ReactElement) {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderBruto(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const FRASE = "The organization's default agent can't be archived.";

function agent(isDefault: boolean): AgentRow {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    organization_id: "00000000-0000-4000-8000-000000000002",
    name: "Agent",
    description: null,
    model: "anthropic/claude-sonnet-4-6",
    system_prompt: "",
    is_active: true,
    is_default: isDefault,
    config: {},
    guardrails: null,
    active_kb_version_id: null,
    published_version_id: "00000000-0000-4000-8000-000000000003",
    archived_at: null,
    created_at: "2026-09-01T00:00:00Z",
    updated_at: "2026-09-01T00:00:00Z",
  };
}

async function openMenu(isDefault: boolean) {
  const user = userEvent.setup({ delay: null });
  render(<AgentRowMenu agent={agent(isDefault)} />);
  await user.click(screen.getByRole("button", { name: "Actions menu" }));
  return { user, arquivar: await screen.findByRole("menuitem", { name: "Archive" }) };
}

describe("AgentRowMenu — o agente padrão não se arquiva", () => {
  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
    vi.mocked(archiveAgentAction).mockReset();
  });

  it("desabilita Arquivar para o padrão e diz por quê, com hover possível", async () => {
    const { arquivar: archive } = await openMenu(true);

    expect(archive).toHaveAttribute("aria-disabled", "true");
    expect(archive).toHaveAttribute("title", FRASE);
    expect(archive.className).toContain("data-[disabled]:pointer-events-auto");
    expect(archive.className).not.toContain("data-[disabled]:pointer-events-none");
  });

  it("não desabilita Arquivar para agente comum", async () => {
    const { arquivar: archive } = await openMenu(false);

    expect(archive).not.toHaveAttribute("aria-disabled");
    expect(archive).not.toHaveAttribute("title");
  });

  it("recusa cannot_archive_default vira frase, nunca o código cru", async () => {
    vi.mocked(archiveAgentAction).mockResolvedValue({ ok: false, error: "cannot_archive_default" });
    const { user, arquivar: archive } = await openMenu(false);

    await user.click(archive);
    await user.click(await screen.findByRole("button", { name: "Archive" }));

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith(FRASE);
  });
});

describe("AgentRowMenu — o ⋯ cabe o dedo no celular", () => {
// Unprefixed `size-8` overrode the `h-11 w-11` of the `icon` size at every width:
// the mobile trigger was 32px. With `md:`, desktop stays the same.
  it("o gatilho não encolhe abaixo de md", () => {
    render(<AgentRowMenu agent={agent(false)} />);
    const classes = screen.getByRole("button", { name: "Actions menu" }).className.split(/\s+/);

    expect(classes).not.toContain("size-8");
    expect(classes).toContain("h-11");
    expect(classes).toContain("md:size-8");
  });
});

describe("AgentRowMenu — a lista acompanha a ação sem F5", () => {
  beforeEach(() => {
    vi.mocked(duplicateAgentAction).mockReset();
    vi.mocked(renameAgentAction).mockReset();
  });

  it("duplicar invalida a lista de agentes", async () => {
    vi.mocked(duplicateAgentAction).mockResolvedValue({ ok: true, data: { new_id: "x" } });
    const user = userEvent.setup({ delay: null });
    render(<AgentRowMenu agent={agent(false)} />);
    const invalidar = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Actions menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await vi.waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith({ queryKey: agentsListQueryKey }),
    );
  });

  it("renomear invalida a lista de agentes", async () => {
    vi.mocked(renameAgentAction).mockResolvedValue({ ok: true });
    const user = userEvent.setup({ delay: null });
    render(<AgentRowMenu agent={agent(false)} />);
    const invalidar = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Actions menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const field = await screen.findByLabelText("Name");
    await user.clear(field);
    await user.type(field, "Atendente novo");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(invalidar).toHaveBeenCalledWith({ queryKey: agentsListQueryKey }),
    );
    expect(renameAgentAction).toHaveBeenCalledWith(agent(false).id, "Atendente novo");
  });

  it("falha na ação não recarrega a lista", async () => {
    vi.mocked(duplicateAgentAction).mockResolvedValue({ ok: false, error: "internal_error" });
    const user = userEvent.setup({ delay: null });
    render(<AgentRowMenu agent={agent(false)} />);
    const invalidar = vi.spyOn(queryClient, "invalidateQueries");

    await user.click(screen.getByRole("button", { name: "Actions menu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(invalidar).not.toHaveBeenCalled();
  });
});
