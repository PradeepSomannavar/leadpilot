import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ apiClient: { get: deps.get, post: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { vetoReason } from "@/lib/agent-engine/agent/reply-suggestion";
import { ReplyReviewPanel } from "./ReplyReviewPanel";

const GENERIC = "Check the agent's settings and try generating again.";
const REWRITING = /An earlier version of this suggestion was blocked/;

const draft = (extra: Record<string, unknown> = {}) => ({
  id: "d1",
  revision: "1",
  status: "failed",
  original_body: null,
  edited_body: null,
  error_code: null,
  proposals: [],
  ...extra,
});

function mount(drafts: unknown[]) {
  deps.get.mockResolvedValue({ data: { drafts } });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReplyReviewPanel conversationId="c1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("The panel states WHICH veto blocked the suggestion (issue #2975)", () => {
  it("⭐ failed with a known code shows the cause, not generic wording", async () => {
    mount([draft({ error_code: "messaging_window_closed" })]);

    expect(await screen.findByText(/The 24-hour window with this contact has closed:/)).toBeTruthy();
    expect(screen.queryByText(GENERIC)).toBeNull();
  });

  it("failed WITHOUT a code retains existing wording", async () => {
    mount([draft({ error_code: null })]);

    expect(await screen.findByText(GENERIC)).toBeTruthy();
  });

  it("failed with an UNKNOWN code also falls back to existing wording", async () => {
    mount([draft({ error_code: "veto_novo_sem_par" })]);

    expect(await screen.findByText(GENERIC)).toBeTruthy();
  });

  const FAMILIES: Array<[string, string, RegExp, RegExp]> = [
    [
      "contato bloqueado (opt-out)",
      "contato_bloqueado",
      /not to receive messages/,
      /CONTRADICTS|no support/,
    ],
    ["LGPD anonimizado", "lgpd_anonymized", /anonymized/, /CONTRADICTS|no support/],
    ["janela de 24h fechada", "messaging_window_closed", /24-hour window/, /CONTRADICTS/],
    ["promessa fora da tabela", "promise_out_of_table", /outside the approved table/, /CONTRADICTS/],
    [
      "#2231 afirmação CONTRADITA",
      "factual_claim_contradicted",
      /CONTRADICTS/,
      /no support in the reference material/,
    ],
    [
      "#2231 afirmação SEM APOIO",
      "factual_claim_unsupported",
      /no support in the reference material/,
      /CONTRADICTS/,
    ],
    ["falha de geração", "generation_failed", /Suggestion generation failed/, /CONTRADICTS/],
  ];

  it.each(FAMILIES)(
    "Family %s: the panel shows its own wording, not a neighboring family's",
    async (_family, code, contains, notContains) => {
      mount([draft({ error_code: code })]);

      const cause = await screen.findByText(contains);
      expect(cause.textContent).not.toMatch(notContains);
      expect(screen.queryByText(GENERIC)).toBeNull();
    },
  );

  it("Pending with text and code explains that an earlier version was blocked and why", async () => {
    mount([draft({ status: "pending", original_body: "Oi", error_code: "messaging_window_closed" })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    const notice = screen.getByText(REWRITING);
    expect(notice.textContent).toMatch(/24-hour window/);
    expect(screen.queryByText(GENERIC)).toBeNull();
  });
});

describe("A suggestion arriving after a blocked version warns in the panel (doc 234, issue #2975)", () => {
  it("⭐ An unsupported claim blocked and rewritten: the notice uses the correct family reason", async () => {
    mount([
      draft({
        status: "pending",
        original_body: "Temos o plano anual com desconto.",
        error_code: "factual_claim_unsupported",
      }),
    ]);

    const noticeLocal = await screen.findByText(REWRITING);
    expect(noticeLocal.textContent).toMatch(/not supported by the reference material/);
    expect(noticeLocal.textContent).not.toMatch(/CONTRADICTS/);
    expect(screen.getByRole("button", { name: "Approve and send" })).toBeTruthy();
  });

  it("CONTROL: pending without a code shows no notice", async () => {
    mount([draft({ status: "pending", original_body: "Oi", error_code: null })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REWRITING)).toBeNull();
  });

  it("CONTROL: pending with only a proposal after deciding not to reply does not mention rewriting", async () => {
    mount([
      draft({
        status: "pending",
        original_body: "",
        error_code: "no_candidate",
        proposals: [{ tool: "crm_request_human_handoff", arguments: {} }],
      }),
    ]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REWRITING)).toBeNull();
  });

  it("CONTROL: an unknown preview tool is not a blocked version", async () => {
    mount([draft({ status: "pending", original_body: "Oi, tudo bem?", error_code: "unknown_preview_tool" })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REWRITING)).toBeNull();
    expect(screen.queryByText(/action the preview does not recognize/)).toBeNull();
  });

  it("CONTROL: an unknown code while pending does not invent a reason", async () => {
    mount([draft({ status: "pending", original_body: "Oi", error_code: "veto_novo_sem_par" })]);

    expect(await screen.findByText("Suggestion to review")).toBeTruthy();
    expect(screen.queryByText(REWRITING)).toBeNull();
  });
});

describe("The blocked-version notice neither instructs action nor asserts unknown facts (doc 234)", () => {
  it.each(["factual_claim_unsupported", "factual_claim_contradicted", "messaging_window_closed"])(
    "%s: the notice gives the short cause without instructions",
    async (codeLocal) => {
      mount([draft({ status: "pending", original_body: "Oi, tudo bem?", error_code: codeLocal })]);

      const noticeLocal2 = await screen.findByText(REWRITING);
      const causeLocal = vetoReason(codeLocal)!.causa!;
      expect(noticeLocal2.textContent).toBe(
        `An earlier version of this suggestion was blocked: ${causeLocal}. Check it before sending.`,
      );
      expect(noticeLocal2.textContent).not.toMatch(/regenerate/i);
      expect(noticeLocal2.textContent).not.toMatch(/nothing was sent/i);
      expect(noticeLocal2.textContent).not.toMatch(/is the rewrite/);
    },
  );

  it.each(["approved", "failed"])(
    "CONTROL: %s with text and a veto code shows no notice",
    async (status) => {
      mount([
        draft({ status, original_body: "Temos o plano anual.", error_code: "factual_claim_unsupported" }),
      ]);

      expect(
        await screen.findByText(
          status === "approved"
            ? "Reply approved: waiting to send"
            : "Couldn't complete the suggestion or the send",
        ),
      ).toBeTruthy();
      expect(screen.queryByText(REWRITING)).toBeNull();
    },
  );
});
