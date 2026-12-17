import { renderHook, waitFor } from "@testing-library/react";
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
  useRealtimeChannel: (options: { enabled?: boolean }) => {
    spy.realtime(options);
    return { status: "SUBSCRIBED" };
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
// The real AuthProvider renders `<Providers>` (react-query, theme…) and instantiates the

vi.mock("@/app/providers", () => ({
  Providers: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
  resetRealtimeAuthentication: vi.fn(),
}));

import { AuthProvider } from "@/hooks/auth/AuthProvider";
import type { AuthUser, ActiveOrg, Role } from "@/lib/auth/types";
import { useVoiceCallSession } from "@/hooks/voice/useVoiceCallSession";

const ORG = "11111111-1111-4111-8111-111111111111";

function userLocal(support?: AuthUser["support"]): AuthUser {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    email: "quem@exemplo.com",
    full_name: "Quem Testa",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [],
    ...(support ? { support } : {}),
  } as AuthUser;
}

function org(role: Role): ActiveOrg {
  return { orgId: ORG, name: "Org de teste", role };
}

function build(user: AuthUser, activeOrg: ActiveOrg) {
  const ref = { current: null };
  return renderHook(() => useVoiceCallSession(ref), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthProvider user={user} activeOrg={activeOrg}>
        {children}
      </AuthProvider>
    ),
  });
}


function signaturesConnected(): number {
  return spy.realtime.mock.calls.filter((c) => (c[0] as { enabled?: boolean })?.enabled).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  spy.get.mockResolvedValue({ data: [] });
});

describe("the voice call session only exists for those who can answer", () => {
  it("attendant checks the history and signs the table", async () => {
    const { unmount } = build(userLocal(), org("agent"));
    await waitFor(() => expect(spy.get).toHaveBeenCalledTimes(1));
    expect(spy.get.mock.calls[0]?.[0]).toContain("/api/v1/voice/calls/history");
    expect(signaturesConnected()).toBeGreaterThan(0);
    unmount();
  });

  it("organization read-only does not probe or sign", async () => {
    const { unmount } = build(userLocal(), org("viewer"));


    await waitFor(() => expect(spy.realtime).toHaveBeenCalled());
    expect(spy.get).not.toHaveBeenCalled();
    expect(signaturesConnected()).toBe(0);
    unmount();
  });

  it("Read-only administrative tracking does not probe or sign", async () => {


    const supportLocal = {
      id: "33333333-3333-4333-8333-333333333333",
      organization_id: ORG,
      actor_user_id: "22222222-2222-4222-8222-222222222222",
      auth_session_id: "44444444-4444-4444-8444-444444444444",
      previous_organization_id: null,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      name: "Org observada",
      locale: null,
      access_mode: "support_readonly",
      status: "active",
    } as NonNullable<AuthUser["support"]>;
    const { unmount } = build(userLocal(supportLocal), org("viewer"));
    await waitFor(() => expect(spy.realtime).toHaveBeenCalled());
    expect(spy.get).not.toHaveBeenCalled();
    expect(signaturesConnected()).toBe(0);
    unmount();
  });

  it("platform administrator WITHIN a follow-up does not escape through the bypass", async () => {
    const base = userLocal({
      id: "33333333-3333-4333-8333-333333333333",
      organization_id: ORG,
      actor_user_id: "22222222-2222-4222-8222-222222222222",
      auth_session_id: "44444444-4444-4444-8444-444444444444",
      previous_organization_id: null,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      name: "Org observada",
      locale: null,
      access_mode: "support_readonly",
      status: "active",
    } as NonNullable<AuthUser["support"]>);
    const { unmount } = build({ ...base, is_platform_admin: true }, org("viewer"));
    await waitFor(() => expect(spy.realtime).toHaveBeenCalled());
    expect(spy.get).not.toHaveBeenCalled();
    unmount();
  });

  it("Those who cannot call also cannot initiate a call", async () => {
    const { result, unmount } = build(userLocal(), org("viewer"));
    await waitFor(() => expect(spy.realtime).toHaveBeenCalled());
    await result.current.startCall("55555555-5555-4555-8555-555555555555");
    expect(spy.post).not.toHaveBeenCalled();
    unmount();
  });
});
