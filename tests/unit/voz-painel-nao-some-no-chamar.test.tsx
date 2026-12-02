import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  realtime: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: spy.get, post: spy.post, delete: spy.del },
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (options: { enabled?: boolean; onChange?: (p: unknown) => void }) => {
    spy.realtime(options);
    return { status: "SUBSCRIBED" };
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/app/providers", () => ({
  Providers: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
  resetRealtimeAuthentication: vi.fn(),
}));

import { AuthProvider } from "@/hooks/auth/AuthProvider";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { useVoiceCallSession } from "@/hooks/voice/useVoiceCallSession";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const CONTACT = "55555555-5555-4555-8555-555555555555";

function build() {
  const user = {
    id: EU,
    email: "quem@exemplo.com",
    full_name: "Quem Liga",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [],
  } as AuthUser;
  const activeOrg: ActiveOrg = { orgId: ORG, name: "Org de teste", role: "agent" };
  const ref = { current: null };
  return renderHook(() => useVoiceCallSession(ref), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthProvider user={user} activeOrg={activeOrg}>
        {children}
      </AuthProvider>
    ),
  });
}


function deliverByRealtime(row: Record<string, unknown>) {
  const connected = spy.realtime.mock.calls
    .map((c) => c[0] as { enabled?: boolean; onChange?: (p: unknown) => void })
    .filter((o) => o.enabled && o.onChange);
  connected.at(-1)!.onChange!({ new: row });
}

beforeEach(() => {
  vi.clearAllMocks();
  spy.get.mockResolvedValue({ data: [] });
});

describe("Call: the response arrives after the Realtime line", () => {
  it("the answer without an owner does not remove the panel from the person who dialed", async () => {
    let responder!: (v: unknown) => void;
    spy.post.mockImplementationOnce(() => new Promise((r) => (responder = r)));
    const { result, unmount } = build();
    await waitFor(() => expect(spy.get).toHaveBeenCalled());

    let calling!: Promise<void>;
    act(() => {
      calling = result.current.startCall(CONTACT);
    });

    act(() =>
      deliverByRealtime({
        id: "c1",
        contact_id: CONTACT,
        direction: "outbound",
        peer_phone: "553198966398",
        status: "ringing",
        end_reason: null,
        started_at: "2026-09-15T13:42:24.000Z",
        answered_at: null,
        owner_user_id: EU,
        created_by: null,
      }),
    );
    expect(result.current.minha).toBe(true);

    await act(async () => {
      responder({ data: { id: "c1", status: "starting", callId: "up-1" } });
      await calling;
    });

    expect(result.current.minha, "o painel de quem discou sumiu com a resposta").toBe(true);
    expect(result.current.call?.owner_user_id).toBe(EU);
    expect(result.current.call?.status).toBe("ringing");
    unmount();
  });
});
