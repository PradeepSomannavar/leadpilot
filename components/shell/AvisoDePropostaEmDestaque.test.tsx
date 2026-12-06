import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentInboxItem } from "@/hooks/ai/useAgentInbox";

const box = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/hooks/ai/useAgentInbox", () => ({ useAgentInbox: () => ({ data: box.data }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "user-1", is_platform_admin: false, support: null },
    activeOrg: { orgId: "org-1", name: "Imobiliária Rio", role: "agent" },
  }),
  usePermission: () => true,
}));
vi.mock("@/lib/navigation/interface", () => ({ interfaceDestinations: () => [{ href: "/app/ai/inbox" }] }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/app/inbox",
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
      {children}
    </a>
  ),
}));

import { AvisoDePropostaEmDestaque } from "./AvisoDePropostaEmDestaque";

const OLD: AgentInboxItem = {
  id: "antigo-1",
  kind: "proposta_pronta_para_revisao",
  severity: "info",
  title: "Proposta antiga — Casa do Ipê",
  body: null,
  ref_kind: "proposal",
  ref_id: "prop-antiga",
  status: "open",
  created_at: "2026-09-20T10:00:00Z",
  destination: { estado: "indisponivel", orientacao: "" },
};

const NEW: AgentInboxItem = {
  id: "novo-1",
  kind: "proposta_pronta_para_revisao",
  severity: "info",
  title: "Proposta da Ana — Condomínio Alvorada",
  body: null,
  ref_kind: "proposal",
  ref_id: "prop-nova",
  status: "open",
  created_at: "2026-09-27T10:00:00Z",
  destination: { estado: "disponivel", rotulo: "Open proposal", href: "/app/proposals/prop-nova" },
};

const OF_OTHER_KIND: AgentInboxItem = {
  ...NEW,
  id: "novo-2",
  kind: "budget_exceeded",
  title: "Orçamento de IA estourado",
  destination: { estado: "indisponivel", orientacao: "" },
};

function openItems(items: AgentInboxItem[]) {
  return { items, open_count: items.length, unseen_count: items.length };
}

const card = () => screen.queryByTestId("aviso-proposta-destaque");

describe("Highlighted proposal notice", () => {
  beforeEach(() => {
    box.data = undefined;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Initial load with a proposal notice does NOT show the card", () => {
    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();

    box.data = openItems([OLD]);
    rerender(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();
  });

  it("A list arriving AFTER mount is the initial load: an old notice does not become a card", async () => {
    box.data = undefined;
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();

    box.data = openItems([OLD]);
    rerender(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();

    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);
    expect(await screen.findByTestId("aviso-proposta-destaque")).toHaveTextContent(
      "Proposta da Ana — Condomínio Alvorada",
    );
  });

  it("A subsequent load with a NEW notice shows the card with title and destination", async () => {
    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();

    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);

    const notice = await screen.findByTestId("aviso-proposta-destaque");
    expect(notice).toHaveTextContent("Proposta da Ana — Condomínio Alvorada");
    expect(notice).toHaveTextContent("The AI prepared a proposal. Check it before sending.");
    expect(screen.getByRole("link", { name: "Open proposal" })).toHaveAttribute(
      "href",
      "/app/proposals/prop-nova",
    );
  });

  it("A NEW notice of another kind does not show the card", () => {
    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);

    box.data = openItems([OLD, OF_OTHER_KIND]);
    rerender(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();
  });

  it("Dismissing hides the card and it does not return on the next load", async () => {
    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);
    await screen.findByTestId("aviso-proposta-destaque");

    fireEvent.click(await screen.findByTestId("aviso-proposta-dispensar"));
    expect(card()).toBeNull();

    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();
  });

  it("The card PORTALS into `document.body` — inside a backdrop-blur header it was clipped", async () => {
    box.data = openItems([OLD]);
    const { rerender } = render(
      <header data-testid="barra-do-topo" className="sticky top-0 backdrop-blur">
        <AvisoDePropostaEmDestaque />
      </header>,
    );
    box.data = openItems([OLD, NEW]);
    rerender(
      <header data-testid="barra-do-topo" className="sticky top-0 backdrop-blur">
        <AvisoDePropostaEmDestaque />
      </header>,
    );

    const noticeLocal = await screen.findByTestId("aviso-proposta-destaque");
    expect(document.body.contains(noticeLocal)).toBe(true);
    expect(screen.getByTestId("barra-do-topo").contains(noticeLocal)).toBe(false);
  });

  it("Opening a proposal also dismisses it so the handled notice does not return on the next poll", async () => {
    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);
    await screen.findByTestId("aviso-proposta-destaque");

    fireEvent.click(screen.getByRole("link", { name: "Open proposal" }));
    expect(card()).toBeNull();

    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);
    expect(card()).toBeNull();
  });

  it("On mobile, the card stays ABOVE the tab bar using the footer reservation", async () => {
    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);

    const c = ((await screen.findByTestId("aviso-proposta-destaque")).getAttribute("class") ?? "").split(/\s+/);
    expect(c).toContain("max-md:bottom-[calc(var(--rodape-ocupado,0px)+1rem)]");
    expect(c).toContain("bottom-4");
  });

  it("The card makes NO sound or system notification of its own — the bell owns that", async () => {
    const notified: string[] = [];
    vi.stubGlobal(
      "Notification",
      class {
        static permission = "granted";
        constructor(titleLocal: string) {
          notified.push(titleLocal);
        }
      },
    );
    let contextCreated = 0;
    vi.stubGlobal(
      "AudioContext",
      class {
        createOscillator() {
          contextCreated += 1;
          return { connect: () => undefined, start: () => undefined, stop: () => undefined };
        }
        createGain() {
          return { connect: () => undefined };
        }
        get currentTime() {
          return 0;
        }
        get destination() {
          return undefined;
        }
        close() {
          return Promise.resolve();
        }
      },
    );

    box.data = openItems([OLD]);
    const { rerender } = render(<AvisoDePropostaEmDestaque />);
    box.data = openItems([OLD, NEW]);
    rerender(<AvisoDePropostaEmDestaque />);

    expect(await screen.findByTestId("aviso-proposta-destaque")).toHaveTextContent(
      "Proposta da Ana — Condomínio Alvorada",
    );
    expect(notified).toEqual([]);
    expect(contextCreated).toBe(0);
  });
});
