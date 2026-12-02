import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { toast } from "sonner";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import { ApiError } from "@/lib/api/types";

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const ANSWER = { leads: [], orders: [], activities: [], demandas: [] };

const FLOW = {
  id: "f0000000-0000-4000-8000-0000000000aa",
  name: "Recuperação de carrinho",
  status: "active",
  active_version_id: "v-1",
  handoff_policy: "pause",
  updated_at: "2026-08-01T00:00:00Z",
};

const ENROLLMENT = {
  id: "e0000000-0000-4000-8000-0000000000bb",
  pointer_id: FLOW.id,
  version_id: "v-1",
  contact_id: CONTACT,
  status: "active",
  current_node_id: "n-1",
  next_eval_at: null,
  outcome: null,
  started_at: "2026-08-01T00:00:00Z",
  completed_at: null,
  updated_at: "2026-08-01T00:00:00Z",
};


let authUser: Record<string, unknown> = { support: null };

let authRole = "manager";

const get = vi.fn();
const post = vi.fn();
const patch = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: (...args: unknown[]) => patch(...args),
  },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));


vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }),
}));


vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: authUser, activeOrg: { role: authRole } }),
}));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

function serveApi(opts: {
  enrollments?: unknown[];
  flows?: unknown[];
  podeInscrever?: boolean;
}) {
  get.mockImplementation((url: string) => {
    if (url.includes("/followups/enrollments")) {
      return Promise.resolve({
        data: opts.enrollments ?? [],
        meta: { pode_inscrever: opts.podeInscrever ?? true },
      });
    }
    if (url.includes("/followup-flows")) return Promise.resolve({ data: opts.flows ?? [] });
    return Promise.resolve({ data: ANSWER });
  });
}

beforeEach(() => {
  authUser = { support: null };
  authRole = "manager";
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  post.mockResolvedValue({ data: { id: "e-novo" } });


  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});

describe("inbox panel — follow-up section", () => {
  it("with active flow, offers start: sends pointer_id and contact_id", async () => {
    serveApi({ flows: [FLOW] });
    renderPanel();

    const section = await screen.findByTestId("inbox-followup");
    expect(section.textContent).toMatch(/follow-up/i);

    await userEvent.selectOptions(screen.getByLabelText("Follow-up flow"), FLOW.id);
    await userEvent.click(screen.getByTestId("iniciar-followup"));

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));


    expect(post).toHaveBeenCalledWith("/api/v1/ai/followups/enrollments", {
      pointer_id: FLOW.id,
      contact_id: CONTACT,
      conversation_id: "cv-1",
    });
  });

  it("the live enrollment of the CONTACT appears and the stop calls cancel", async () => {
    serveApi({ enrollments: [ENROLLMENT] });
    renderPanel();

    const section = await screen.findByTestId("inbox-followup");

    expect(section.textContent).toMatch(/Active/i);

    await userEvent.click(screen.getByTestId("parar-followup"));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(`/api/v1/ai/followups/enrollments/${ENROLLMENT.id}/cancel`, {});
  });

  it("enrollment of ANOTHER contact is not the one in this conversation — filter by contact", async () => {
    serveApi({ enrollments: [{ ...ENROLLMENT, contact_id: "outro-contato" }] });
    renderPanel();


    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId("inbox-followup")).toBeNull();
  });

  it("without live enrollment and active flow, the section does not exist", async () => {
    serveApi({ enrollments: [], flows: [] });
    renderPanel();

    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId("inbox-followup")).toBeNull();
  });

  it("Idle flow does not offer start — nothing to do", async () => {
    serveApi({ flows: [{ ...FLOW, status: "draft", active_version_id: null }] });
    renderPanel();

    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId("inbox-followup")).toBeNull();
  });

  it("in readonly the READING stays and the WRITING disappears", async () => {
    authUser = { support: { access_mode: "support_readonly" } };
    serveApi({ enrollments: [ENROLLMENT] });
    renderPanel();

    const section = await screen.findByTestId("inbox-followup");
    expect(section.textContent).toMatch(/Active/i);
    expect(screen.queryByTestId("parar-followup")).toBeNull();
  });

  it("in readonly, without live enrollment, there is no empty writing port left", async () => {
    authUser = { support: { access_mode: "support_readonly" } };
    serveApi({ flows: [FLOW] });
    renderPanel();

    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId("inbox-followup")).toBeNull();
  });

  it("reading goes by the contact on the server (?contact_id=), without cutting by status", async () => {
    serveApi({ enrollments: [ENROLLMENT] });
    renderPanel();

    await screen.findByTestId("inbox-followup");
    const urls = get.mock.calls.map((c) => String(c[0])).filter((u) => u.includes("/followups/enrollments"));
    expect(urls).toEqual([`/api/v1/ai/followups/enrollments?contact_id=${CONTACT}`]);
  });

  it.each(["waiting_reply", "paused_manual"])(
    "enrollment in %s occupies the vacancy: shows the flow and Stop, without offering Start",
    async (status) => {
      serveApi({ enrollments: [{ ...ENROLLMENT, status }], flows: [FLOW] });
      renderPanel();

      const section = await screen.findByTestId("inbox-followup");
      expect(section.textContent).toContain(FLOW.name);
      expect(screen.getByTestId("parar-followup")).toBeTruthy();
      expect(screen.queryByTestId("escolher-fluxo-followup")).toBeNull();
      expect(screen.queryByTestId("iniciar-followup")).toBeNull();
    },
  );

  it("dormant appears with status and Stop (cancel accepts it since #3292), and Start is still offered", async () => {
    serveApi({ enrollments: [{ ...ENROLLMENT, status: "dormente" }], flows: [FLOW] });
    renderPanel();

    const section = await screen.findByTestId("inbox-followup");
    expect(section.textContent).toContain(FLOW.name);
    expect(section.textContent).toMatch(/Waiting for the follow-up date/i);

    expect(screen.getByTestId("parar-followup")).toBeTruthy();
    expect(screen.getByTestId("iniciar-followup")).toBeTruthy();
  });

  it("dormant: Stop sends cancel, enrollment leaves the scene and the section returns to select (#3375)", async () => {


    let closed = false;
    serveApi({ enrollments: [{ ...ENROLLMENT, status: "dormente" }], flows: [FLOW] });
    get.mockImplementation((url: string) => {
      if (url.includes("/followups/enrollments"))
        return Promise.resolve({
          data: closed ? [] : [{ ...ENROLLMENT, status: "dormente" }],


          meta: { pode_inscrever: true },
        });
      if (url.includes("/followup-flows")) return Promise.resolve({ data: [FLOW] });
      return Promise.resolve({ data: ANSWER });
    });
    post.mockImplementation((url: string) => {
      if (String(url).endsWith("/cancel")) {
        closed = true;
        return Promise.resolve({ data: { status: "cancelled" } });
      }
      return Promise.resolve({ data: { id: "e-novo" } });
    });

    renderPanel();
    const section = await screen.findByTestId("inbox-followup");
    expect(section.textContent).toMatch(/Waiting for the follow-up date/i);

    await userEvent.click(screen.getByTestId("parar-followup"));


    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(`/api/v1/ai/followups/enrollments/${ENROLLMENT.id}/cancel`, {});


    await waitFor(() => expect(screen.queryByTestId("parar-followup")).toBeNull());
    expect(screen.getByTestId("escolher-fluxo-followup")).toBeTruthy();
    expect(screen.getByTestId("iniciar-followup")).toBeTruthy();
  });

  it("role agent sees the live flow: Stop continues manager+ (outside the clipping of #3746)", async () => {
    authRole = "agent";
    serveApi({ enrollments: [ENROLLMENT], flows: [FLOW] });
    renderPanel();

    const section = await screen.findByTestId("inbox-followup");
    expect(section.textContent).toContain(FLOW.name);
    expect(screen.queryByTestId("parar-followup")).toBeNull();

    expect(screen.queryByTestId("iniciar-followup")).toBeNull();
  });

  it("#3746 — Customer OWNER Attendant sees Start (capability comes from the server)", async () => {
    authRole = "agent";
    serveApi({ flows: [FLOW], podeInscrever: true });
    renderPanel();

    await screen.findByTestId("inbox-followup");
    expect(screen.getByTestId("iniciar-followup")).toBeTruthy();
  });

  it("#3746 — Client's OUT Attendant does not see Start (server would say 403)", async () => {
    authRole = "agent";
    serveApi({ flows: [FLOW], podeInscrever: false });
    renderPanel();


    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId("inbox-followup")).toBeNull();
    expect(screen.queryByTestId("iniciar-followup")).toBeNull();
  });

  it("#3923 — without a number connected, the refusal becomes the CONNECT NUMBER phrase, not the generic one", async () => {
    serveApi({ flows: [FLOW] });

    post.mockRejectedValue(
      new ApiError(
        409,
        "service_channel_not_found",
        undefined,
        "req-3923",
        "Connect a WhatsApp number before starting the follow-up.",
      ),
    );
    renderPanel();

    await screen.findByTestId("inbox-followup");
    await userEvent.selectOptions(screen.getByLabelText("Follow-up flow"), FLOW.id);
    await userEvent.click(screen.getByTestId("iniciar-followup"));



    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Connect a WhatsApp number before starting the follow-up."),
    );
    expect(toast.error).not.toHaveBeenCalledWith("We couldn't start the follow-up.");
  });

  it("CONTROL: failure of another type continues in the generic phrase", async () => {
    serveApi({ flows: [FLOW] });
    post.mockRejectedValue(new ApiError(500, "internal_error", undefined, "req-2", "boom"));
    renderPanel();

    await screen.findByTestId("inbox-followup");
    await userEvent.selectOptions(screen.getByLabelText("Follow-up flow"), FLOW.id);
    await userEvent.click(screen.getByTestId("iniciar-followup"));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("We couldn't start the follow-up."),
    );
  });
});
