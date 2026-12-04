import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { signInviteToken } from "@/lib/auth/invite-token";

const visitor = vi.hoisted(() => ({ idioma: "pt-BR" as "pt-BR" | "es" }));
beforeEach(() => {
  visitor.idioma = "pt-BR";
});

vi.mock("@/lib/branding/saida", () => ({
  marcaDaSaida: async () => ({ nome: "Marca sintética" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock("@/lib/auth/rate-limit", () => ({
  authRateLimited: async () => false,
  AUTH_LIMITS: { invite_accept: {} },
}));
vi.mock("@/lib/i18n/idiomaAnonimo", () => ({ idiomaDoVisitante: async () => visitor.idioma }));
vi.mock("@/lib/auth/politica-de-cadastro", () => ({ modoDeCadastro: async () => "aberto" }));
vi.mock("@/components/auth/LoginForm", () => ({
  LoginForm: ({ email, next }: { email?: string; next?: string }) => (
    <input data-next={next} defaultValue={email} />
  ),
}));
vi.mock("@/components/auth/SignupForm", () => ({ SignupForm: () => null }));
vi.mock("@/components/auth/EntrarComGoogle", () => ({ EntrarComGoogle: () => null }));
vi.mock("@/app/team/accept-invite/[token]/AcceptInviteForm", () => ({
  AcceptInviteForm: () => null,
}));

const token = signInviteToken({
  invite_id: "e9f1fd0c-8d64-4d33-b7e2-793856166df2",
  organization_id: "9093db4b-9d09-4a65-8f76-caf4c0b09a13",
  email: "pessoa@example.test",
  role: "agent",
  exp: Math.floor(Date.now() / 1000) + 3600,
});
const destination = `/team/accept-invite/${token}`;

describe("invitation goes both ways", () => {
  it("highlights create account and preserve the token in both options", async () => {
    const Page = (await import("@/app/team/accept-invite/[token]/page")).default;
    const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) }));
    const doc = new DOMParser().parseFromString(html, "text/html");
    const links = doc.querySelectorAll("a");
    expect(links[0]?.textContent).toBe("Create my account");
    expect(links[0]?.className).toContain("bg-primary");
    expect(links[0]?.getAttribute("href")).toBe(`/signup?invite=${encodeURIComponent(token)}`);
    expect(links[1]?.textContent).toBe("Already have an account? Sign in");
    expect(links[1]?.getAttribute("href")).toBe(`/login?next=${encodeURIComponent(destination)}`);
    expect(html).toContain("pessoa@example.test");
  });
  it("login only fills in valid invitation email and keeps registration linked", async () => {
    const Page = (await import("@/app/(public)/login/page")).default;
    const html = renderToStaticMarkup(
      await Page({ searchParams: Promise.resolve({ next: destination }) }),
    );
    expect(html).toContain('value="pessoa@example.test"');
    expect(html).toContain(`/signup?invite=${encodeURIComponent(token)}`);
    const invalido = renderToStaticMarkup(
      await Page({ searchParams: Promise.resolve({ next: destination + "x" }) }),
    );
    expect(invalido).not.toContain('value="pessoa@example.test"');
    const withoutInvitation = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(withoutInvitation).not.toContain('value="pessoa@example.test"');
    expect(withoutInvitation).toContain('href="/signup"');
    const won = signInviteToken({
      invite_id: "e9f1fd0c-8d64-4d33-b7e2-793856166df2",
      organization_id: "9093db4b-9d09-4a65-8f76-caf4c0b09a13",
      email: "pessoa@example.test",
      role: "agent",
      exp: 1,
    });
    const expired = renderToStaticMarkup(
      await Page({
        searchParams: Promise.resolve({ next: `/team/accept-invite/${won}` }),
      }),
    );
    expect(expired).not.toContain('value="pessoa@example.test"');
    expect(expired).toContain('href="/signup"');
  });
  it("registration retains invitation when the person decides to enter", async () => {
    const Page = (await import("@/app/(public)/signup/page")).default;
    const html = renderToStaticMarkup(
      await Page({ searchParams: Promise.resolve({ invite: token }) }),
    );
    expect(html).toContain(`/login?next=${encodeURIComponent(destination)}`);
  });
  it("the two invitation paths are translated for those arriving in Spanish", async () => {
    visitor.idioma = "es";
    const Page = (await import("@/app/team/accept-invite/[token]/page")).default;
    const doc = new DOMParser().parseFromString(
      renderToStaticMarkup(await Page({ params: Promise.resolve({ token }) })),
      "text/html",
    );
    expect(doc.querySelectorAll("a")[0]?.textContent).toBe("Create my account");
    expect(doc.querySelectorAll("a")[1]?.textContent).toBe("Already have an account? Sign in");
    expect(doc.body.textContent).toContain("Use the email");
    expect(doc.body.textContent).toContain("to join the team that invited you");
  });
});
