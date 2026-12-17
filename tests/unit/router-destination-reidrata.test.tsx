import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getMock, putMock, authMock, flowsMock } = vi.hoisted(() => ({
  getMock: vi.fn(),
  putMock: vi.fn(),
  authMock: vi.fn(),
  flowsMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => authMock(), usePermission: () => true, useActiveOrgCountry: () => "BR" }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/followup/useFollowupFlows", () => ({ useFollowupFlows: flowsMock }));


vi.mock("@/lib/api/client", () => ({
  apiClient: { get: getMock, post: vi.fn(), put: putMock, patch: vi.fn(), delete: vi.fn() },
}));

import { makeQueryClient } from "@/lib/query/client";
import { RouterEditorClient } from "@/app/app/ai/routers/[id]/_client";

const ROUTER = {
  id: "r1",
  name: "Router",
  channel_session_id: "s1",
  is_active: true,
  config: {},
  fallback_agent_id: null,
  passagem_ao_cliente: null,
};


const MEMBER_OF_API = {
  id: "m1",
  agent_id: "a1",
  intent_name: "financiamento",
  intent_description: "quer financiar",
  examples: [],
  position: 0,
  flow_pointer_id: null,
  pipeline_id: "p1",
  stage_id: "e1",
};


const MEMBER_DO_SSR = {
  id: "m1",
  agent_id: "a1",
  intent_name: "financiamento",
  intent_description: "quer financiar",
  examples: [],
  position: 0,
  flow_pointer_id: null,
} as typeof MEMBER_OF_API;

function responsesOfApi() {
  getMock.mockImplementation(async (url: string) => {
    if (url === "/api/v1/ai/routers/r1") {
      return { data: { router: ROUTER, members: [MEMBER_OF_API] } };
    }
    if (url === "/api/v1/pipelines") {
      return { data: [{ id: "p1", name: "Funil Vendas" }] };
    }
    if (url === "/api/v1/pipelines/p1/board") {
      return { data: { stages: [{ id: "e1", name: "Prospecting" }] } };
    }
    return { data: null };
  });
  putMock.mockResolvedValue({ data: { count: 1 } });
}


function renderEditor(initialState: { router: typeof ROUTER; members: typeof MEMBER_OF_API[] }) {
  const client = makeQueryClient();
  return render(
    <QueryClientProvider client={client}>
      <RouterEditorClient
        routerId="r1"
        initialState={initialState}
        agents={[{ id: "a1", name: "Agent" }]}
        channelSessions={[]}
        classifierModels={[]}
      />
    </QueryClientProvider>,
  );
}

const selectorOfDestination = () =>
  screen.getByRole("combobox", { name: "Destination pipeline (optional)" });

beforeEach(() => {
  getMock.mockReset();
  putMock.mockReset();
  responsesOfApi();
  authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
  flowsMock.mockReturnValue({ data: undefined });
});

afterEach(cleanup);

describe("funnel target in router editor (#2569)", () => {
  it("control: SSR already with destination shows the funnel without needing the API details", async () => {
    renderEditor({ router: ROUTER, members: [{ ...MEMBER_DO_SSR, pipeline_id: "p1", stage_id: "e1" }] });
    await waitFor(() => expect(selectorOfDestination()).toHaveTextContent("Funil Vendas"));
  });

  it("the target that only the API has rehydrates the draft: neither 'No target' nor pipeline_id null when saving", async () => {
    renderEditor({ router: ROUTER, members: [MEMBER_DO_SSR] });


    await waitFor(() => expect(selectorOfDestination()).toHaveTextContent("Funil Vendas"));
    expect(getMock).toHaveBeenCalledWith("/api/v1/ai/routers/r1");


    fireEvent.change(screen.getByDisplayValue("financiamento"), {
      target: { value: "financiamento novo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(putMock).toHaveBeenCalledTimes(1));
    const body = putMock.mock.calls[0]?.[1] as
      | { members: Array<{ pipeline_id: string | null; stage_id: string | null }> }
      | undefined;
    expect(body?.members[0]?.pipeline_id).toBe("p1");
    expect(body?.members[0]?.stage_id).toBe("e1");
  });
});
