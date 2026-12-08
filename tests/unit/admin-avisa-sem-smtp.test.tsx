import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

type RowSmtp = {
  smtp_host: string | null;
  smtp_port: number;
  smtp_security: "starttls";
  smtp_username: string | null;
  smtp_password_encrypted: string | null;
  from_email: string | null;
  from_name: string | null;
};
type AnswerDatabase =
  | { data: RowSmtp | null; error: null }
  | { data: null; error: { message: string } }
  | "lanca";

const ROW_WITH_SMTP: RowSmtp = {
  smtp_host: "smtp.revenda.com.br",
  smtp_port: 587,
  smtp_security: "starttls",
  smtp_username: "nao-responda@revenda.com.br",
  smtp_password_encrypted: null,
  from_email: "nao-responda@revenda.com.br",
  from_name: "Revenda",
};

const state = {
  banco: { data: null, error: null } as AnswerDatabase,
  resend: false,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (state.banco === "lanca") throw new Error("conexão recusada");
            return state.banco;
          },
        }),
      }),
    }),
  }),
}));
vi.mock("@/lib/email/resend", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  isEmailConfigured: async () => state.resend,
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => "",
  encryptWebhookSecret: async () => "",
}));



vi.mock("next/navigation", () => ({ usePathname: () => "/admin/inbox" }));



window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
})) as unknown as typeof window.matchMedia;

import { AdminShell } from "@/components/admin/AdminShell";
import { installationWithoutSmtp } from "@/lib/email/estado";
import { ThemeProvider } from "@/lib/theme";


async function buildPanelOfAdmin() {
  const withoutSmtp = await installationWithoutSmtp();
  render(
    <ThemeProvider>
      <AdminShell userEmail="dono@revenda.test" semSmtp={withoutSmtp}>
        <p>conteúdo da tela</p>
      </AdminShell>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  state.banco = { data: null, error: null };
  state.resend = false;

  vi.stubEnv("SINGLE_SERVER", "1");
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("admin panel — the 'no SMTP' sign (#2755, item 3)", () => {
  it("⭐ without SMTP the warning appears and points to /admin/email", async () => {
    await buildPanelOfAdmin();

    expect(screen.getByRole("status")).toBeInTheDocument();
    const remediacao = screen.getByRole("link", { name: /admin\/email/ });
    expect(remediacao).toHaveAttribute("href", "/admin/email");
  });

  it("⭐ CONTROL — with SMTP configured, the warning DOES NOT appear", async () => {
    state.banco = { data: ROW_WITH_SMTP, error: null };

    await buildPanelOfAdmin();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("host WITHOUT sender does not count as SMTP (same rule as kit)", async () => {
    state.banco = { data: { ...ROW_WITH_SMTP, from_email: null }, error: null };

    await buildPanelOfAdmin();

    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it.each([
    ["devolve erro", { data: null, error: { message: "relation does not exist" } }],
    ["lança", "lanca"],
  ] as const)("the bank that %s does NOT become 'without SMTP' — without warning", async (_, database) => {
    state.banco = database;

    await buildPanelOfAdmin();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("⭐ single server with Resend and without SMTP, without stripe: the kit takes Resend to login (#3039)", async () => {
    state.resend = true;

    await buildPanelOfAdmin();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("outside the single server WITH Resend, without stripe: the login has its own email and the rest goes through Resend", async () => {
    vi.stubEnv("SINGLE_SERVER", "");
    state.resend = true;

    await buildPanelOfAdmin();

    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("⭐ outside the single server WITHOUT Resend and without SMTP, the stripe APPEARS: invitations and notices do not go out", async () => {
    vi.stubEnv("SINGLE_SERVER", "");

    await buildPanelOfAdmin();

    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
