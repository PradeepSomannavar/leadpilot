import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


const scene = vi.hoisted(() => ({
  modo: "aberto" as "aberto" | "com_aprovacao" | "so_convite",
  settings: undefined as unknown,
  redeFora: false,
  http: 200,
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("a tela de admin não pode cair em notFound neste teste");
  }),
  redirect: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: "usuario-1", is_platform_admin: true, idioma: "pt-BR" })),
}));
vi.mock("@/lib/auth/registration-policy", () => ({
  signupMode: vi.fn(async () => scene.modo),
}));
vi.mock("@/lib/auth/registration-requests", () => ({
  listPendingRegistrationRequests: vi.fn(async () => []),
}));
vi.mock("@/app/actions/settings/updateSignupMode", () => ({
  updateSignupMode: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/app/actions/registration/decides", () => ({
  decideRegistrationRequest: vi.fn(async () => ({ ok: true })),
}));


vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { updateSignupMode } from "@/app/actions/settings/updateSignupMode";
import { expectedDisableSignup } from "@/lib/auth/mode-switch-notice";

import Page from "@/app/admin/(protected)/cadastro/page";

const TITULO = "The mode change hasn't reached the server yet.";
const PHRASE_OF_ISSUE =
  /Apply the matching sign-up setting in Supabase Auth/;
const COMMAND = "bash hostgator-setup-kit/update.sh";
const KEY_OF_LABEL = "Who can create an account on this installation.";


async function openScreen() {
  render(await Page());
  expect(screen.getByText(KEY_OF_LABEL)).toBeInTheDocument();
}

beforeEach(() => {
  scene.modo = "aberto";
  scene.settings = undefined;
  scene.redeFora = false;
  scene.http = 200;


  vi.stubEnv("SINGLE_SERVER", "1");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (scene.redeFora) throw new Error("rede fora");
      return {
        ok: scene.http >= 200 && scene.http < 300,
        status: scene.http,
        json: async () => scene.settings,
      } as unknown as Response;
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the warning when GoTrue did not track the exchange", () => {
  it("bank in 'invitation only' and direct registration opened on GoTrue → the notice explains the setting", async () => {
    scene.modo = "so_convite";
    scene.settings = { disable_signup: false };

    await openScreen();

    expect(screen.getByText(TITULO)).toBeInTheDocument();
    expect(screen.getByText(PHRASE_OF_ISSUE)).toBeInTheDocument();
    expect(screen.getByText("DISABLE_SIGNUP=true")).toBeInTheDocument();
    expect(screen.queryByText(COMMAND)).toBeNull();
  });

  it("open bank and direct registration CLOSED on GoTrue → it is also a divergence, and the warning appears", async () => {
    scene.modo = "aberto";
    scene.settings = { disable_signup: true };

    await openScreen();

    expect(screen.getByText(TITULO)).toBeInTheDocument();
  });

  it("bank in 'with_approval' and open GoTrue → the kit mode is the same as 'open': without warning", async () => {
    scene.modo = "com_aprovacao";
    scene.settings = { disable_signup: false };

    await openScreen();

    expect(screen.queryByText(TITULO)).toBeNull();
  });

  it("'invitation only' with GoTrue already closed (kit synced) → no warning", async () => {
    scene.modo = "so_convite";
    scene.settings = { disable_signup: true };

    await openScreen();

    expect(screen.queryByText(TITULO)).toBeNull();
  });

  it("settings unreadable (network out, HTTP 500, field missing) → no false warning, with the screen standing", async () => {
    const readings = [
      () => {
        scene.redeFora = true;
      },
      () => {
        scene.http = 500;
        scene.settings = { message: "oops" };
      },
      () => {
        scene.settings = {};
      },
      () => {
        scene.settings = undefined;
      },
    ];

    for (const preparar of readings) {
      cleanup();
      scene.modo = "so_convite";
      scene.redeFora = false;
      scene.http = 200;
      preparar();

      await openScreen();

      expect(screen.queryByText(TITULO)).toBeNull();
      expect(screen.queryByText(PHRASE_OF_ISSUE)).toBeNull();
    }
  });

  it("the warning asks GoTrue for the public endpoint, and doesn't write anything", async () => {
    scene.modo = "so_convite";
    scene.settings = { disable_signup: false };

    await openScreen();

    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "")}/auth/v1/settings`,
    );
    expect(updateSignupMode).not.toHaveBeenCalled();
  });
});

describe("with separate Supabase, update.sh does not bring mode to GoTrue", () => {
  const PANEL = /Authentication → Sign In \/ Up/;

  for (const value of ["0", undefined]) {
    it(`SINGLE_SERVER=${String(value)} and 'invitation only' with GoTrue open → teaches you how to TURN OFF in the panel, without update.sh`, async () => {
      if (value === undefined) delete process.env.SINGLE_SERVER;
      else vi.stubEnv("SINGLE_SERVER", value);
      scene.modo = "so_convite";
      scene.settings = { disable_signup: false };

      await openScreen();

      expect(screen.getByText(TITULO)).toBeInTheDocument();
      expect(screen.getByText(PANEL).textContent).toMatch(/In the Supabase dashboard, under Authentication → Sign In \/ Up, turn off "Allow new users to sign up"\./);
      expect(screen.getByText("DISABLE_SIGNUP=true")).toBeInTheDocument();
      expect(screen.queryByText(COMMAND)).toBeNull();
      expect(document.body.textContent).not.toMatch(/update\.sh/);
    });
  }

  it("'open' with GoTrue closed → teaches you how to TURN ON the panel", async () => {
    vi.stubEnv("SINGLE_SERVER", "0");
    scene.modo = "aberto";
    scene.settings = { disable_signup: true };

    await openScreen();

    expect(screen.getByText(PANEL).textContent).toMatch(/\bturn on "Allow new users to sign up"/);
    expect(screen.getByText("DISABLE_SIGNUP=false")).toBeInTheDocument();
    expect(screen.queryByText(COMMAND)).toBeNull();
  });
});

describe("the warning ruler is the same as the kit (#1665)", () => {
  it("only 'invite only' mode expects disable_signup=true", () => {
    expect(expectedDisableSignup("so_convite")).toBe(true);
    expect(expectedDisableSignup("aberto")).toBe(false);
    expect(expectedDisableSignup("com_aprovacao")).toBe(false);
  });
});
