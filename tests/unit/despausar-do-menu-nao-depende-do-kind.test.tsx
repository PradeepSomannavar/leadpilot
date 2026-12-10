import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const pause = vi.hoisted(() => vi.fn());
const unpause = vi.hoisted(() => vi.fn());
const archive = vi.hoisted(() => vi.fn());
const rename = vi.hoisted(() => vi.fn());
const duplicate = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));
vi.mock("@/app/app/ai/agents/_actions", () => ({
  pauseAgentAction: pause,
  unpauseAgentAction: unpause,
  archiveAgentAction: archive,
  renameAgentAction: rename,
  duplicateAgentAction: duplicate,
}));

import { toast } from "sonner";

import { AgentRowMenu } from "@/app/app/ai/agents/_components/AgentRowMenu";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { AgentRow } from "@/hooks/ai/useAgent";

const ID = "11111111-1111-4111-8111-111111111111";

const AGENT = {
  id: ID,
  organization_id: "org-1",
  name: "Support",
  description: null,
  model: "anthropic/claude-sonnet-4-6",
  system_prompt: "oi",
  is_active: true,
  is_default: true,
  kind: "mcp_agent",
  priority: 0,
  published_version_id: "v7",
  paused_at: null,
  archived_at: null,
  config: {},
  guardrails: {},
  active_kb_version_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
} as unknown as AgentRow;

function isBlocked(item: HTMLElement): boolean {
  return item.hasAttribute("data-disabled") || item.getAttribute("aria-disabled") === "true";
}

async function openMenu(over: Partial<AgentRow>) {
  const user = userEvent.setup();
  render(

    <QueryClientProvider client={new QueryClient()}>
      <IdiomaProvider locale="pt-BR">
        <AgentRowMenu agent={{ ...AGENT, ...over } as AgentRow} />
      </IdiomaProvider>
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Actions menu" }));
  return user;
}

beforeEach(() => {
  pause.mockReset();
  unpause.mockReset();
  archive.mockReset();
  rename.mockReset();
  duplicate.mockReset();
  pause.mockResolvedValue({ ok: true });
  unpause.mockResolvedValue({ ok: true });
  (toast.error as ReturnType<typeof vi.fn>).mockReset();
  (toast.success as ReturnType<typeof vi.fn>).mockReset();
});

describe("agent menu — Pause in list (issue #1141)", () => {
  it('⭐ mcp_agent paused, with published version: "Unpause" is enabled and unpauses', async () => {
    const user = await openMenu({
      kind: "mcp_agent",
      published_version_id: "v7",
      paused_at: "2026-09-10T12:00:00Z",
    });

    const item = await screen.findByRole("menuitem", { name: "Resume" });
    expect(isBlocked(item)).toBe(false);

    await user.click(item);
    await waitFor(() => expect(unpause).toHaveBeenCalledWith(ID));
    expect(pause).not.toHaveBeenCalled();
  });

  it('⭐ mcp_agent paused, no version published: it remains clickable and the reason for refusal appears on the screen', async () => {


    unpause.mockResolvedValue({
      ok: false,
      error: "publish_required",
      message: "Conclua a configuração e publique uma versão.",
    });

    const user = await openMenu({
      kind: "mcp_agent",
      published_version_id: null,
      paused_at: "2026-09-10T12:00:00Z",
    });

    const item = await screen.findByRole("menuitem", { name: "Resume" });
    expect(isBlocked(item)).toBe(false);

    await user.click(item);
    await waitFor(() => expect(unpause).toHaveBeenCalledWith(ID));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Conclua a configuração e publique uma versão."),
    );
  });

  it("CONTROL: paused rag_bot was already unpausing through the list — and continues to unpause", async () => {

    const user = await openMenu({
      kind: "rag_bot",
      published_version_id: "v7",
      paused_at: "2026-09-10T12:00:00Z",
    });

    const item = await screen.findByRole("menuitem", { name: "Resume" });
    expect(isBlocked(item)).toBe(false);

    await user.click(item);
    await waitFor(() => expect(unpause).toHaveBeenCalledWith(ID));
  });

  it("CONTROL: ARCHIVED agent menu remains locked (isArchived preserved)", async () => {


    const user = await openMenu({ archived_at: "2026-09-01T00:00:00Z" });

    const pauseItem = await screen.findByRole("menuitem", { name: "Pause" });
    const archiveItem = await screen.findByRole("menuitem", { name: "Archive" });
    expect(isBlocked(pauseItem)).toBe(true);
    expect(isBlocked(archiveItem)).toBe(true);

    await user.click(pauseItem);
    await new Promise((r) => setTimeout(r, 0));
    expect(pause).not.toHaveBeenCalled();
  });

  it("CONTROL: active mcp_agent pauses through the list — the Pause/Unpause pair is symmetrical", async () => {
    const user = await openMenu({ kind: "mcp_agent", published_version_id: "v7", paused_at: null });

    const item = await screen.findByRole("menuitem", { name: "Pause" });
    expect(isBlocked(item)).toBe(false);

    await user.click(item);
    await waitFor(() => expect(pause).toHaveBeenCalledWith(ID));
  });
});
