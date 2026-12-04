import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const record = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("@/lib/notifications/service_worker", () => ({ ensureNotifyServiceWorker: record }));
vi.mock("@/components/shell/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/shell/TopBar", () => ({ TopBar: () => null }));
vi.mock("@/components/shell/BarraDeProgressoNavegacao", () => ({ BarraDeProgressoNavegacao: () => null }));
vi.mock("@/components/shell/BarraInferior", () => ({ BarraInferior: () => null }));
vi.mock("@/hooks/atendimento/useSinalDePresenca", () => ({ useSinalDePresenca: () => {} }));
vi.mock("@/hooks/notifications/useInboundMessageAlerts", () => ({ useInboundMessageAlerts: () => {} }));
vi.mock("@/hooks/notifications/useCrmAlerts", () => ({ useCrmAlerts: () => {} }));
vi.mock("@/hooks/calls/useInboundCallAlerts", () => ({ useInboundCallAlerts: () => {} }));
vi.mock("@/lib/notifications/notify_open", () => ({ useNotifyOpenFromServiceWorker: () => {} }));

import { AppShell } from "@/app/app/_components/AppShell";
import { ProvedorDaOcupacaoDoRodape } from "@/lib/ui/rodape-ocupado";

describe("service worker across /app", () => {
  it("logs when assembling the shell, without waiting for warnings permission", () => {
    expect(typeof Notification === "undefined" || Notification.permission !== "granted").toBe(true);
    render(
      <ProvedorDaOcupacaoDoRodape>
        <AppShell sidebarCollapsed={false} podeAtender={false}>
          <p>conteúdo</p>
        </AppShell>
      </ProvedorDaOcupacaoDoRodape>,
    );
    expect(record).toHaveBeenCalledTimes(1);
  });
});
