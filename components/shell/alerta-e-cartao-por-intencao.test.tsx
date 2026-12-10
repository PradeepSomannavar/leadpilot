import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentInboxItem } from "@/hooks/ai/useAgentInbox";

const schedule = vi.hoisted(() => ({
  rsc: [] as string[],
  intencao: [] as string[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    prefetch: (href: string) => schedule.intencao.push(href),
    push: () => undefined,
    refresh: () => undefined,
  }),
  usePathname: () => "/app/inbox",
}));

vi.mock("next/link", async () => {
  const { useEffect } = await import("react");
  function DoubleOfLink({
    href,
    prefetch,
    children,
    ...rest
  }: {
    href: string;
    prefetch?: boolean;
    children: React.ReactNode;
  }) {
    const requestsOnMount = prefetch !== false;
    useEffect(() => {
      if (requestsOnMount) schedule.rsc.push(href);
    }, [requestsOnMount, href]);
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  }
  return { default: DoubleOfLink };
});

const box = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/hooks/ai/useAgentInbox", () => ({ useAgentInbox: () => ({ data: box.data }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "pessoa-1", is_platform_admin: false, support: null },
    activeOrg: { orgId: "org-1", role: "agent" },
  }),
  usePermission: () => true,
}));
vi.mock("@/lib/navigation/interface", () => ({
  interfaceDestinations: () => [{ href: "/app/ai/inbox" }],
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/notifications/useNotificationCenterSounds", () => ({ useCentralSounds: () => undefined }));

import Link from "next/link";

import { AlertsBell } from "./AlertsBell";
import { FeaturedProposalNotice } from "./NoticeOfProposalInHighlight";

const CENTER = "/app/ai/inbox";

const NEW: AgentInboxItem = {
  id: "novo-1",
  kind: "proposta_pronta_para_revisao",
  severity: "info",
  title: "Proposta da Ana — Condomínio Alvorada",
  body: null,
  ref_kind: "proposal",
  ref_id: "prop-nova",
  status: "open",
  created_at: "2026-11-12T10:00:00Z",
  destination: { estado: "disponivel", rotulo: "Open proposal", href: "/app/proposals/prop-nova" },
};

function openItems(items: AgentInboxItem[]) {
  return { items, open_count: items.length, unseen_count: items.length };
}

describe("#3170 — the shell requests the destination through intent, not mounting", () => {
  beforeEach(() => {
    schedule.rsc = [];
    schedule.intencao = [];
    box.data = undefined;
  });

  it("Calibration: a <Link> without prefetch={false} IS counted as an RSC request", () => {
    render(<Link href="/app/qualquer">tela</Link>);
    expect(schedule.rsc).toEqual(["/app/qualquer"]);
  });

  it("Bell: mounting does not request the center — only pointer and focus do", () => {
    render(<AlertsBell />);
    const bell = screen.getByTestId("alerts-bell");
    expect(bell).toBeTruthy();
    expect(schedule.rsc).toEqual([]);
    expect(schedule.intencao).toEqual([]);

    fireEvent.pointerEnter(bell);
    expect(schedule.intencao).toEqual([CENTER]);
    fireEvent.pointerEnter(bell);
    fireEvent.focus(bell);
    expect(schedule.intencao).toEqual([CENTER]);
  });

  it("Proposal card: appearing does not request the destination — focusing the link does", () => {
    box.data = openItems([]);
    const { rerender } = render(<FeaturedProposalNotice />);
    box.data = openItems([NEW]);
    rerender(<FeaturedProposalNotice />);

    const card = screen.getByTestId("aviso-proposta-destaque");
    expect(card).toBeTruthy();
    expect(schedule.rsc).toEqual([]);

    const open = screen.getByRole("link", { name: "Open proposal" });
    fireEvent.focus(open);
    expect(schedule.intencao).toEqual([NEW.destination.estado === "disponivel" ? NEW.destination.href : CENTER]);
  });

  it("Both halves travel together: `prefetch={false}` on each component's <Link>", () => {
    render(<AlertsBell />);
    expect(screen.getByTestId("alerts-bell").closest("a")).toBeTruthy();
    expect(schedule.rsc).toEqual([]);
  });
});
