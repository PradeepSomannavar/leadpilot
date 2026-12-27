import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ConversationParticipants } from "./ConversationParticipants";
import { ApiError } from "@/lib/api/types";
import { apiClient } from "@/lib/api/client";

const state = vi.hoisted(() => ({
  participantes: [] as {
    id: string;
    user_id: string;
    invited_by: string | null;
    joined_at: string;
  }[],
  membros: [] as { user_id: string; role: string; full_name: string | null }[],
  erro: null as Error | null,
  podeVerParticipantes: true,
  canais: new Map<string, () => void>(),
}));

vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { name: string; onChange: () => void }) => {
    state.canais.set(opts.name, opts.onChange);
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: (action: string) =>
    action === "inbox.participantes.view" ? state.podeVerParticipantes : false,
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async (url: string) => {
      if (url.includes("/participants")) return { data: { participantes: state.participantes } };
      if (url === "/api/v1/team/assignable") return { data: state.membros };
      throw new Error(`url inesperada no teste: ${url}`);
    }),
    post: vi.fn(async (_url: string, body: { user_id: string }) => {
      if (state.erro) throw state.erro;
      state.participantes = [
        ...state.participantes,
        {
          id: `p-${body.user_id}`,
          user_id: body.user_id,
          invited_by: "u1",
          joined_at: new Date().toISOString(),
        },
      ];
      return {};
    }),
    delete: vi.fn(async (_url: string, bodyLocal: { user_id: string }) => {
      if (state.erro) throw state.erro;
      state.participantes = state.participantes.filter((p) => p.user_id !== bodyLocal.user_id);
      return { data: { removidos: 1 } };
    }),
  },
}));

function member(userId: string, nameLocal: string) {
  return { user_id: userId, role: "agent", full_name: nameLocal };
}

function participate(userId: string) {
  return { id: `p-${userId}`, user_id: userId, invited_by: "u1", joined_at: "2026-10-21T12:00:00Z" };
}

function renderScreen(canInvite = true, attendantId = "u1", onlyRead = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ConversationParticipants conversationId="conv-1" podeConvidar={canInvite} atendenteId={attendantId} somenteLeitura={onlyRead} />
    </QueryClientProvider>,
  );
}

function openSelector() {
  const trigger = screen.getByTestId("select-colega");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "Enter" });
}

function chooseColleague(nameLocal2: string) {
  openSelector();
  fireEvent.click(screen.getByRole("option", { name: nameLocal2 }));
}

beforeEach(() => {
  state.participantes = [];
  state.membros = [member("u2", "Bruno"), member("u3", "Carla")];
  state.erro = null;
  state.podeVerParticipantes = true;
  state.canais.clear();
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe("ParticipantesDaConversa — header list", () => {
  it("A change in another tab reloads avatars without reopening the conversation", async () => {
    state.participantes = [participate("u2")];
    renderScreen();
    await screen.findByTestId("participante-u2");
    state.participantes = [participate("u2"), participate("u3")];
    state.canais.get("conversation_participants-conv-1")!();
    expect(await screen.findByTestId("participante-u3")).toBeInTheDocument();
  });
  it("Shows participants with names resolved through the organization directory", async () => {
    state.participantes = [participate("u2"), participate("u3")];
    renderScreen();

    await screen.findByTestId("participantes-do-atendimento");
    await waitFor(() =>
      expect(screen.getByTestId("participante-u2").getAttribute("title")).toBe("Bruno"),
    );
    expect(screen.getByTestId("participante-u3").getAttribute("title")).toBe("Carla");
  });

  it("Without participants or invitation permission, renders nothing", async () => {
    renderScreen(false);
    expect(screen.queryByTestId("participantes-do-atendimento")).toBeNull();
    expect(screen.queryByTestId("convidar-participante")).toBeNull();
  });

  it("A viewer without inbox.participantes.view does NOT request the route list", async () => {
    state.podeVerParticipantes = false;
    renderScreen(false);

    await new Promise((r) => setTimeout(r, 0));
    expect(vi.mocked(apiClient.get)).not.toHaveBeenCalled();
    expect(screen.queryByTestId("participantes-do-atendimento")).toBeNull();
  });

  it("An invited user with podeConvidar=false STILL requests the list — permission is the gate", async () => {
    state.participantes = [participate("u2")];
    renderScreen(false);

    await screen.findByTestId("participantes-do-atendimento");
    expect(vi.mocked(apiClient.get)).toHaveBeenCalledWith(
      "/api/v1/conversations/conv-1/participants",
    );
  });
});

describe("ParticipantesDaConversa — removal and leaving", () => {
  it("The owner removes through the screen and the avatar leaves after rereading the server", async () => {
    state.participantes = [participate("u2")];
    renderScreen();
    const triggerLocal = await screen.findByRole("button", { name: /Who is participating in this conversation: Bruno/ });
    fireEvent.keyDown(triggerLocal, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove participant" }));
    await waitFor(() => expect(screen.queryByTestId("participante-u2")).toBeNull());
    expect(apiClient.delete).toHaveBeenCalledWith("/api/v1/conversations/conv-1/participants", { user_id: "u2" });
  });

  it("An invited user may leave but cannot remove another colleague", async () => {
    state.participantes = [participate("u2"), participate("u3")];
    renderScreen(false, "u2");
    const triggerLocal2 = await screen.findByRole("button", { name: /Who is participating in this conversation: Bruno/ });
    expect(screen.queryByRole("button", { name: /Who is participating in this conversation: Carla/ })).toBeNull();
    fireEvent.keyDown(triggerLocal2, { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Leave conversation" }));
    await waitFor(() => expect(screen.queryByTestId("participante-u2")).toBeNull());
  });

  it("Read-only support sees names without invitation or removal buttons", async () => {
    state.participantes = [participate("u2")];
    renderScreen(true, "u1", true);
    await screen.findByTestId("participante-u2");
    expect(screen.queryByTestId("convidar-participante")).toBeNull();
    expect(screen.queryByRole("button", { name: /Who is participating in this conversation:/ })).toBeNull();
  });
});

describe("ParticipantesDaConversa — invitation", () => {
  it("Invitation calls the API and the LIST UPDATES with the invitee", async () => {
    const user = userEvent.setup();
    state.participantes = [participate("u2")];
    renderScreen();

    await user.click(screen.getByTestId("convidar-participante"));
    openSelector();
    expect(screen.getByRole("option", { name: /Bruno/ })).toHaveAttribute("aria-disabled", "true");

    chooseColleague("Carla");
    await user.click(screen.getByTestId("confirmar-convite"));

    expect(vi.mocked(apiClient.post)).toHaveBeenCalledWith(
      "/api/v1/conversations/conv-1/participants",
      { user_id: "u3" },
    );
    expect((await screen.findByTestId("participante-u3")).getAttribute("title")).toBe("Carla");
  });

  it("The API error appears on screen using server-translated text", async () => {
    const user = userEvent.setup();
    state.erro = new ApiError(
      403,
      "forbidden_role",
      undefined,
      "req-1",
      "Solo el responsable de la conversación o un gestor puede invitar a colegas.",
    );
    renderScreen();

    await user.click(screen.getByTestId("convidar-participante"));
    chooseColleague("Carla");
    await user.click(screen.getByTestId("confirmar-convite"));

    expect(
      await screen.findByText(
        "Solo el responsable de la conversación o un gestor puede invitar a colegas.",
      ),
    ).toBeTruthy();
  });

  it("Existing participants appear checked in the selector using the GET response", async () => {
    const user = userEvent.setup();
    state.participantes = [participate("u3")];
    renderScreen();

    await user.click(screen.getByTestId("convidar-participante"));
    openSelector();
    const alreadyParticipates = screen.getByRole("option", { name: /Carla/ });
    expect(alreadyParticipates).toHaveAttribute("aria-disabled", "true");
    expect(alreadyParticipates.textContent).toContain("Already participating");
    expect(screen.getByRole("option", { name: /Bruno/ })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});
