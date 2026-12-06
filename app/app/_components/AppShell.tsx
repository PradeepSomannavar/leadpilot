"use client";
import { useEffect, type ReactNode } from "react";
import { Sidebar } from "@/components/shell/Sidebar";
import { TopBar } from "@/components/shell/TopBar";
import { BarraInferior } from "@/components/shell/BarraInferior";
import { BarraDeProgressoNavegacao } from "@/components/shell/BarraDeProgressoNavegacao";
import { useSinalDePresenca } from "@/hooks/atendimento/useSinalDePresenca";
import { useInboundMessageAlerts } from "@/hooks/notifications/useInboundMessageAlerts";
import { useInboundCallAlerts } from "@/hooks/calls/useInboundCallAlerts";
import { useCrmAlerts } from "@/hooks/notifications/useCrmAlerts";
import { useNotifyOpenFromServiceWorker } from "@/lib/notifications/notify_open";
import { ensureNotifyServiceWorker } from "@/lib/notifications/service_worker";
import { reservedSpaceStyle, useFooterOccupancy } from "@/lib/ui/rodape-ocupado";

interface AppShellProps {
  sidebarCollapsed: boolean;
  /**
   * Can this person handle customer service (agent+)? Use the role resolved in the layout, not
   * a query from this shell.
   */
  podeAtender: boolean;
  children: ReactNode;
}

export function AppShell({ sidebarCollapsed, podeAtender: canProvideService, children }: AppShellProps) {
  useInboundMessageAlerts();
  useInboundCallAlerts();
  useCrmAlerts();
  useNotifyOpenFromServiceWorker();
  // Run the SW throughout /app, not just after notification permission is granted:
  useEffect(() => {
    void ensureNotifyServiceWorker();
  }, []);
  // The PRESENCE SIGNAL (issue #996) starts here because presence means "this tab
  // is open", not "the person is on the Team page".
  useSinalDePresenca(canProvideService);
  // The space the fixed footer components say they currently occupy (issue #1305).
  const footerOccupancy = useFooterOccupancy();
  return (
    /*
     * `min-h-dvh`, not `min-h-screen`: `100vh` on mobile is the viewport with the
     * address bar COLLAPSED, a value the browser never corrects. …
     */
    <div className="flex min-h-[calc(100dvh-var(--faixas-de-cima,0px))] w-full bg-background">
      <BarraDeProgressoNavegacao />
      <div className="hidden md:block">
        <Sidebar collapsed={sidebarCollapsed} />
      </div>
      {/*
        `min-w-0` lets the content column SHRINK. A flex item
        starts with `min-width: auto`, so it is never narrower than its content.
        Any wide block (a row of tabs, a table) pushed the WHOLE PAGE sideways
        instead of scrolling within its own container, and the content
        disappeared with no indication that it existed.

        Measured at 390x844 on the agent detail page, which has six tabs: the page
        overflowed by 476px horizontally; with this class, 212px. The remaining
        overflow comes from the header, also present on pages without tabs (the agent list
        overflows by 236px). Checked each ancestor separately: this is the one that matters.
      */}
      {/*
        No `md:ml-*`: the sidebar takes up space in the row again (see the comment
        in `Sidebar.tsx`), so this column gets exactly the space the sidebar
        did not use. The margin compensated for a `fixed` sidebar and was a
        SECOND measurement of the same thing; it disagreed and left the sidebar
        on top of the list.
      */}
      <div className="flex min-h-[calc(100dvh-var(--faixas-de-cima,0px))] min-w-0 flex-1 flex-col">
        <TopBar />
        {/*
          THE FOOTER ALLOWS FOR SPACE TAKEN BY FIXED COMPONENTS (issue #1305).

          `estiloDaReserva` returns `undefined` when no component is registered:
          no inline style, leaving the bottom area to `pb-area-segura`. With a
          component present, it returns `padding-bottom` using
          `--rodape-ocupado`. The reserved space is also in the
          `data-rodape-ocupado` attribute: the gate measures the area there
          because jsdom cannot evaluate `var()`. It is also visible
          in the inspector when someone asks how much space the footer gave up.

          `p-4 sm:p-6`: 24px of margin on both sides of a 360px screen takes
          13% of the usable width. `AdminShell` already used this pair; now the
          tenant shell uses it too.

          `pb-area-segura` sets the minimum bottom space when there is NO fixed component:
          `max(var(--space-6), env(safe-area-inset-bottom))`. Without it, on iOS
          in fullscreen, the end of the content was behind the home indicator. With a
          fixed component, the third term of the contract's `max()` handles that.
        */}
        <main
          className="flex-1 overflow-auto p-4 pb-area-segura sm:p-6"
          style={reservedSpaceStyle(footerOccupancy)}
          data-rodape-ocupado={footerOccupancy}
        >
          {children}
        </main>
      </div>
      {/*
        THE MOBILE TAB BAR is a sibling of `<main>`, not its child.

        It is `fixed`, so its place in the tree does not determine where it is drawn, but
        it determines two things that matter. Inside `<main>`, which has
        `overflow-auto`, it would join the content's scroll context. And
        `<main>` RESERVES the space the tab bar takes up, under the
        `rodape-ocupado` contract. Putting the bar inside the element that reserves its
        space would create a feedback loop.

        The bar hides itself above `md`, the same breakpoint where the
        sidebar just above it appears.
      */}
      <BarraInferior />
    </div>
  );
}
