import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const mocks = vi.hoisted(() => ({
  encerrar: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/app/providers", () => ({ Providers: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { refreshSession: vi.fn() } }),
  resetRealtimeAuthentication: vi.fn(),
}));
vi.mock("@/lib/notifications/push_client", () => ({ encerrarPushDesteAparelho: mocks.encerrar }));
vi.mock("@/app/actions/auth/signOut", () => ({ signOut: mocks.signOut }));

import { AuthProvider, useAuth } from "./AuthProvider";

let exit: () => Promise<void> = async () => {};

function build() {
  const { result } = renderHook(() => useAuth(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthProvider user={{ id: "u1", idioma: "pt-BR", support: null } as never} activeOrg={null}>
        {children}
      </AuthProvider>
    ),
  });
  exit = () => result.current.signOut();
}

beforeEach(() => {
  order.length = 0;
  vi.clearAllMocks();
  mocks.encerrar.mockImplementation(async () => {
    order.push("encerrar");
  });
  mocks.signOut.mockImplementation(async () => {
    order.push("signOut");
  });
});

describe("AuthProvider.signOut", () => {
  it("ends device push before invoking the sign-out action", async () => {
    build();
    await act(async () => {
      await exit();
    });
    expect(order).toEqual(["encerrar", "signOut"]);
  });

  it("only invokes the action after shutdown completes", async () => {
    let finish: () => void = () => {};
    mocks.encerrar.mockImplementation(
      () =>
        new Promise<void>((r) => {
          finish = () => {
            order.push("encerrar");
            r();
          };
        }),
    );
    build();
    let output: Promise<void> = Promise.resolve();
    await act(async () => {
      output = exit();
      await Promise.resolve();
    });
    expect(mocks.signOut).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      await output;
    });
    expect(order).toEqual(["encerrar", "signOut"]);
  });

  it("a shutdown that achieved nothing (returns without throwing) does not prevent sign-out", async () => {
    mocks.encerrar.mockResolvedValue(undefined);
    build();
    await act(async () => {
      await exit();
    });
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
  });
});
