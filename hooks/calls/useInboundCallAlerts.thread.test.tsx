import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const fakes = vi.hoisted(() => ({
  onChange: null as null | ((payload: unknown) => void),
  avisos: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (cfg: { onChange?: (payload: unknown) => void }) => {
    fakes.onChange = cfg.onChange ?? null;
  },
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ orgId: "org-do-fio-alerta" }),
  usePermission: () => true,
}));

vi.mock("@/lib/notifications/prefs", () => ({
  isChannelEnabled: () => true,
}));

vi.mock("@/lib/notifications/deliver", () => ({
  deliverNotice: (notice: Record<string, unknown>) => {
    fakes.avisos.push(notice);
  },
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  }),
}));

import { useInboundCallAlerts } from "./useInboundCallAlerts";

const row = (fields: Record<string, unknown>) => ({ new: { provider: "sip", ...fields } });

async function unload() {
  await new Promise((r) => setTimeout(r, 20));
}

describe("incoming call alert wiring", () => {
  beforeEach(() => {
    fakes.avisos = [];
    renderHook(() => useInboundCallAlerts());
    if (!fakes.onChange) throw new Error("onChange não capturado");
  });

  it("a refused blocked call does not notify", async () => {
    fakes.onChange!({
      new: {
        provider: "sip",
        direction: "inbound",
        status: "ended",
        end_reason: "contact_blocked",
        peer_phone: "+5511999999999",
        contact_id: "contato-bloq",
        id: "chamada-1",
      },
    });
    await unload();
    expect(fakes.avisos).toHaveLength(0);
  });

  it("normal ringing notifies", async () => {
    fakes.onChange!(
      row({
        direction: "inbound",
        status: "ringing",
        peer_phone: "+5511999999999",
        contact_id: null,
        id: "chamada-2",
      }),
    );
    await waitFor(() => expect(fakes.avisos).toHaveLength(1));
  });
});
