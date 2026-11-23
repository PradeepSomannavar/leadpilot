import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { createClientDeEntradaComGoogle } from "@/lib/supabase/server";

vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/server", () => ({ createClientDeEntradaComGoogle: vi.fn() }));

const signInWithOAuth = vi.fn();
const URL_GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x";

/** The exact shape `GET /auth/v1/settings` returns — only `external` matters. */
function settings(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function stubFetch(response: Response | Error) {
  const mockFetch = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal("fetch", mockFetch);
  return mockFetch;
}

beforeEach(() => {
  signInWithOAuth.mockReset().mockResolvedValue({ data: { url: URL_GOOGLE }, error: null });
  vi.mocked(redirect).mockClear();
  vi.mocked(audit).mockClear();
  vi.mocked(headers).mockResolvedValue({ get: () => null } as never);
  vi.mocked(createClientDeEntradaComGoogle).mockResolvedValue({
    auth: { signInWithOAuth },
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signInWithGoogle with Google disabled", () => {
  it("⭐ returns google_indisponivel before building the URL and does not redirect", async () => {
    const mockFetch = stubFetch(settings({ external: { google: false } }));

    const { signInWithGoogle } = await import("./signInWithGoogle");
    const res = await signInWithGoogle();

    expect(res).toEqual({ ok: false, error: "google_indisponivel" });
    // Neither OAuth (which would build the /authorize URL) nor a redirect:
    // the user stays on the screen that shows the message below the button.
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    // No audit either: the action is public and has no attempt limit, so each
    // anonymous click would become 1 append-only row in `api_audit_log`.
    expect(audit).not.toHaveBeenCalled();

    // The read uses the correct public route with the anon key, not a guess.
    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "")}/auth/v1/settings`);
    expect((init.headers as Record<string, string>).apikey).toBe(
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    );
  });

  it("CONTROL — with Google ENABLED, returns its URL without calling the router redirect()", async () => {
    stubFetch(settings({ external: { google: true }, disable_signup: false }));

    const { signInWithGoogle } = await import("./signInWithGoogle");
    const res = await signInWithGoogle({ next: "/app/inbox" });

    expect(res).toEqual({ ok: true, url: URL_GOOGLE });
    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: expect.stringContaining("/auth/callback") },
    });
    // A Server Action's `redirect()` to a same-origin URL becomes internal Next
    // navigation and stalls the screen (see header). The screen navigates instead.
    expect(redirect).not.toHaveBeenCalled();
  });
});

describe("preserves existing behavior if settings cannot be read", () => {
  it("⭐ continues to Google on network failure instead of assuming Google is disabled", async () => {
    stubFetch(new TypeError("fetch failed"));

    const { signInWithGoogle } = await import("./signInWithGoogle");
    const res = await signInWithGoogle();

    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ ok: true, url: URL_GOOGLE });
  });

  it.each([
    ["HTTP 500", settings({ error: "boom" }, 500)],
    ["corpo sem o campo google", settings({ external: { github: true } })],
    ["corpo que não é JSON", { ok: true, status: 200, json: async () => { throw new SyntaxError("unexpected token"); } } as unknown as Response],
  ])("%s: comportamento atual, não regressão", async (_label, response) => {
    stubFetch(response);

    const { signInWithGoogle } = await import("./signInWithGoogle");
    const res = await signInWithGoogle();

    expect(signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ ok: true, url: URL_GOOGLE });
  });
});
