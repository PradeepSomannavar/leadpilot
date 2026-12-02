import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  STATUS_QUE_VALE_REPETIR,
  statusValeRepetir,
  statusValeRepetirEscrita,
  tipoDeFalha,
} from "@/lib/api/retentativa";
import { textoDaFalhaDaLista } from "@/lib/inbox/falha-da-lista";
import type { ConversationsFilters } from "@/hooks/inbox/useConversationsRealtime";



function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fetchThatEstoura(init: { signal: AbortSignal }): Promise<Response> {
  return new Promise((resolve, refuse) => {
    init.signal.addEventListener("abort", () => refuse(init.signal.reason), { once: true });
  });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});


const DEADLINE = { timeoutMs: 10 };

describe("1. two failures and the third responds — the screen shows the data", () => {
  it("the HTTP client insists and returns the list; the list renders the conversation", async () => {
    let attempt = 0;
    fetchMock.mockImplementation((url: string, init: { signal: AbortSignal }) => {
      attempt += 1;
      if (attempt <= 2) return fetchThatEstoura(init);
      return Promise.resolve(
        jsonResponse(200, {
          data: [{ id: "conv-1", status: "open", last_message_at: "2026-11-12T12:00:00Z" }],
          meta: { has_more: false },
        }),
      );
    });

    const answer = await apiClient.get<{ data: { id: string }[] }>(
      "/api/v1/conversations?limit=50",
      DEADLINE,
    );

    expect(attempt).toBe(3);
    expect(answer.data.map((c) => c.id)).toEqual(["conv-1"]);


    buildList({
      data: { pages: [{ data: answer.data, meta: { has_more: false } }] },
    });
    expect(screen.getByTestId("linha")).toHaveTextContent("conv-1");
    expect(screen.queryByText(/No conversations here yet/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("2. three failures in a row — visible failure, never empty list", () => {
  it("says the time has run out, notifies you that the data is saved and offers to try again", async () => {
    fetchMock.mockImplementation((url: string, init: { signal: AbortSignal }) =>
      fetchThatEstoura(init),
    );

    const error: unknown = await apiClient
      .get("/api/v1/conversations?limit=50", DEADLINE)
      .catch((e: unknown) => e);


    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect((error as { name?: string }).name).toBe("TimeoutError");

    buildList({ isError: true, error: error });


    expect(screen.getByRole("alert")).toHaveTextContent(
      "The conversations query timed out.",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The conversations are still saved.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();


    expect(screen.queryByText(/No conversations here yet/i)).not.toBeInTheDocument();
  });

  it("the transient failure warning is not 'Unexpected error'", () => {
    const withoutTranslation = (text: string) => text;
    const timeout = new DOMException("The request didn't respond within 10000ms.", "TimeoutError");
    expect(textoDaFalhaDaLista(timeout, withoutTranslation)).toBe(
      "The conversations query timed out.",
    );
    expect(textoDaFalhaDaLista(new TypeError("fetch failed"), withoutTranslation)).toBe(
      "We couldn't reach the server. Check your connection.",
    );

    expect(textoDaFalhaDaLista(new Error("qualquer coisa"), withoutTranslation)).toBe(
      "Error loading conversations.",
    );
  });
});

describe("3. contract error — no retry", () => {
  it("400 is sent ONLY once", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, { error: { code: "invalid_request", message: "invalid cursor" } }),
    );

    const error: unknown = await apiClient
      .get("/api/v1/conversations?cursor=xx", DEADLINE)
      .catch((e: unknown) => e);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
  });

  it("the ruler closes 400/401/403/404/422 and opens 429/502/503/504", () => {
    for (const status of [400, 401, 403, 404, 409, 422]) {
      expect(statusValeRepetir(status)).toBe(false);
    }
    for (const status of [429, 502, 503, 504]) {
      expect(statusValeRepetir(status)).toBe(true);
    }


    expect(STATUS_QUE_VALE_REPETIR.has(500)).toBe(false);



    expect(statusValeRepetirEscrita(429)).toBe(true);
    expect(statusValeRepetirEscrita(503)).toBe(true);
    expect(statusValeRepetirEscrita(502)).toBe(false);
    expect(statusValeRepetirEscrita(504)).toBe(false);
  });

  it("the 400 screen names the rejected request, not a timeout", () => {
    buildList({
      isError: true,
      error: new ApiError(400, "invalid_request", undefined, "r-1", "invalid cursor"),
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The conversation list request was rejected.",
    );
    expect(screen.queryByText(/tempo limite/i)).not.toBeInTheDocument();
  });
});

describe("4. reading insists; written only when the server says nothing happened", () => {
  it("GET with 502 repeats — this is the state the report requests", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(502, { error: { code: "bad_gateway", message: "x" } }),
    );
    await apiClient.get("/api/v1/conversations", DEADLINE).catch(() => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("POST with 503 repeats (the server SAID it did not process, as in the dialer)", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(503, { error: { code: "wacalls_not_connected", message: "x" } }),
      )
      .mockResolvedValueOnce(jsonResponse(201, { data: { id: "c1" } }));
    await apiClient.post("/api/v1/voice/calls", { contactId: "x" }, DEADLINE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("POST with 504 DOES NOT repeat — the destination may have processed and only the response disappeared", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse(504, { error: { code: "gateway_timeout", message: "x" } }),
    );
    await apiClient.post("/api/v1/messages", { texto: "oi" }, DEADLINE).catch(() => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("5. Already loaded list survives crash", () => {
  it("error in refetch keeps the lines on the screen", () => {
    buildList({
      isError: true,
      error: new DOMException("tempo esgotado", "TimeoutError"),
      data: {
        pages: [
          { data: [{ id: "conv-1", status: "open" }], meta: { has_more: false } },
        ],
      },
    });
    expect(screen.getByTestId("linha")).toHaveTextContent("conv-1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("classification from end to end", () => {
  it("timeout, server and session are different states", () => {
    expect(tipoDeFalha(new DOMException("x", "TimeoutError"))).toBe("tempo_esgotado");
    expect(tipoDeFalha(new ApiError(503, "service_unavailable", undefined, "r"))).toBe("servidor");
    expect(tipoDeFalha(new ApiError(502, "bad_gateway", undefined, "r"))).toBe("servidor");
    expect(tipoDeFalha(new ApiError(401, "unauthenticated", undefined, "r"))).toBe("sessao");
    expect(tipoDeFalha(new ApiError(403, "forbidden", undefined, "r"))).toBe("permissao");
  });
});



vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: false }) }));
vi.mock("@/components/inbox/ConversationListItem", () => ({
  ConversationListItem: ({ conversation }: { conversation: { id: string } }) => (
    <div data-testid="linha">{conversation.id}</div>
  ),
}));
vi.mock("@/hooks/inbox/useMarcarComoExemplo", () => ({
  useMarcarComoExemplo: () => ({ alternar: () => undefined, salvando: false }),
}));

const { ConversationList } = await import("@/components/inbox/ConversationList");

function buildList(state: Record<string, unknown>) {
  return render(
    <ConversationList
      listQuery={
        {
          data: undefined,
          isPending: false,
          isError: false,
          hasNextPage: false,
          isFetchingNextPage: false,
          fetchNextPage: vi.fn(),
          refetch: vi.fn(),
          ...state,
        } as never
      }
      filters={{} as ConversationsFilters}
      selectedId={null}
      onSelect={() => undefined}
    />,
  );
}
