import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/provision", () => ({ ensureTenantForUser: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.exemplo.com.br" } }));

import { GET, POST } from "@/app/auth/confirm/route";

type Result = { data: { user: unknown }; error: { message: string } | null };

const REFUSAL: Result = { data: { user: null }, error: { message: "Token has expired" } };

function supabaseThat(answer: Result, alreadyLogged: unknown = null) {
  const verifyOtp = vi.fn(async () => answer);
  const exchangeCodeForSession = vi.fn(async () => answer);
  const getUser = vi.fn(async () => ({ data: { user: alreadyLogged } }));
  vi.mocked(createClient).mockResolvedValue({
    auth: { verifyOtp, exchangeCodeForSession, getUser },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  return { verifyOtp, exchangeCodeForSession, getUser };
}

const call = (query: string) => {
  const params = new URLSearchParams(query);
  if (!params.has("token_hash")) {
    return GET(new NextRequest(`https://crm.exemplo.com.br/auth/confirm${query}`));
  }
  return POST(
    new NextRequest("https://crm.exemplo.com.br/auth/confirm", {
      method: "POST",
      body: params,
      headers: { "content-type": "application/x-www-form-urlencoded" },
    }),
  );
};


async function destination(query: string): Promise<string> {
  const res = await call(query);
  return new URL(res.headers.get("location") ?? "").search;
}

describe("/auth/confirm names the reason for refusal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("token_hash that failed is still `link_invalido` — asking for another one resolves", () => {
    supabaseThat(REFUSAL);
    return expect(destination("?token_hash=abc&type=recovery")).resolves.toBe("?error=link_invalido");
  });

  it("code that failed turns into `template_padrao` — asking for another one DOES NOT resolve", async () => {
    supabaseThat(REFUSAL);
    expect(await destination("?code=pkce_abc")).toBe("?error=template_padrao");
  });

  it("link without any token remains `link_invalido` and does not call Supabase", async () => {
    const { verifyOtp, exchangeCodeForSession } = supabaseThat(REFUSAL);
    expect(await destination("")).toBe("?error=link_invalido");
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("the audit records WHICH format failed — without this, the screening starts from scratch", async () => {
    supabaseThat(REFUSAL);
    await call("?code=pkce_abc");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.email_link_rejected",
        metadata: expect.objectContaining({ formato: "code" }),
      }),
    );

    vi.clearAllMocks();
    supabaseThat(REFUSAL);
    await call("?token_hash=abc&type=signup");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth.email_link_rejected",
        metadata: expect.objectContaining({ formato: "token_hash" }),
      }),
    );
  });

  it("the login screen has text for the new code — otherwise the refusal will remain silent", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "app/(public)/login/page.tsx"),
      "utf8",
    );
    expect(source).toContain('error === "template_padrao"');
    expect(source).toContain("marca-emails.sh");
  });
});
