import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { PainelDeLoginCodex } from "@/app/app/ai/credentials/_components/PainelDeLoginCodex";

const connect = vi.hoisted(() => vi.fn(async (entry: unknown) => ({ ok: true } as const)));
const disconnect = vi.hoisted(() => vi.fn(async () => ({ ok: true } as const)));

vi.mock("@/app/actions/settings/conectarLoginCodex", () => ({
  conectarLoginCodex: connect,
  desconectarLoginCodexAgora: disconnect,
}));

describe("the company connection panel", () => {
  it("shows SIWC notice, paste field and account status", () => {
    render(
      <PainelDeLoginCodex url="https://auth.openai.com/api/accounts/authorize?x=1" codeVerifier={"v".repeat(60)} conectado={false} validada={false} siwcAutorizado={false} />,
    );
    expect(screen.getByTestId("painel-login-codex")).toBeTruthy();
    expect(screen.getByTestId("aviso-login-codex").textContent).toContain(
      "Access depends on the subscription's terms and usage limits and may change according to OpenAI's rules.",
    );
    expect(screen.getByLabelText("Address where the browser stopped")).toBeTruthy();
    expect(screen.getByTestId("estado-login-codex").textContent).toContain(
      "No account connected in this company yet.",
    );
    cleanup();
  });

  it("says that the connected account belongs to the COMPANY and offers to disconnect", () => {
    render(
      <PainelDeLoginCodex url="u" codeVerifier={"v".repeat(60)} conectado={true} validada={true} siwcAutorizado={true} />,
    );
    expect(screen.getByTestId("estado-login-codex").textContent).toContain(
      "Account connected in this company, stored encrypted.",
    );
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy();
    cleanup();
  });

  it("identifies a legacy login that needs to be reconnected with SIWC", () => {
    render(
      <PainelDeLoginCodex url="u" codeVerifier={"v".repeat(60)} conectado={true} validada={true} siwcAutorizado={false} />,
    );
    expect(screen.getByTestId("estado-login-codex").textContent).toContain(
      "There's a previous saved login, but it hasn't authorized use of the ChatGPT plan yet.",
    );
    cleanup();
  });

  it("connects with the pasted code and disconnects using the same company action", async () => {
    render(
      <PainelDeLoginCodex url="u" codeVerifier={"v".repeat(60)} conectado={true} validada={true} siwcAutorizado={true} />,
    );
    await userEvent.type(screen.getByLabelText("Address where the browser stopped"), "abc");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await vi.waitFor(() => expect(connect).toHaveBeenCalled());
    const call = connect.mock.calls[0]![0] as { codeVerifier: string };
    expect(call.codeVerifier).toHaveLength(60);

    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await vi.waitFor(() => expect(disconnect).toHaveBeenCalled());
    cleanup();
  });
});

describe("where the panel and switch live (#1672, items 1 and 6)", () => {
  const admin = readFileSync("app/admin/(protected)/sistema/page.tsx", "utf8");
  const creds = readFileSync("app/app/ai/credentials/page.tsx", "utf8");
  const form = readFileSync("app/admin/(protected)/sistema/_form.tsx", "utf8");

  it("the module switch remains in /admin/system", () => {
    expect(form).toContain('modulo: "login_codex"');
    expect(form).toContain("When on, each company sees in Credentials the panel to connect its own Codex account.");
  });

  it("the panel is LEFT from /admin/system", () => {
    expect(admin).not.toContain("PainelDeLoginCodex");
    expect(admin).not.toContain("createPkceSession");
  });

  it("the ENTER panel under Credentials, behind the installation module", () => {
    expect(creds).toContain("PainelDeLoginCodex");
    expect(creds).toContain('isModuleEnabled(createAdminClient(), "login_codex")');

    expect(creds).toContain("SUBSCRIPTION_PROVIDER");
  });
});
