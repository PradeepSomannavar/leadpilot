import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const CIPHER_OF_SECRET = "\\x_cifra_do_segredo_da_meta";
const CIPHER_OF_TOKEN = "\\x_cifra_do_token_da_meta";
const SECRET_OF_ENV = "segredo-do-env-que-nao-pode-vazar";
const TOKEN_OF_ENV = "token-do-env-que-nao-pode-vazar";
const TOKEN_GENERATED = "tOkEn_gerado_pelo_servidor_0123456789abcdef";

let row: Record<string, string | null> | null = null;
let errorOfReading: { code: string; message: string } | null = null;
let user: { is_platform_admin: boolean; idioma: "pt-BR" } | null = null;

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => user }));

vi.mock("@/lib/supabase/admin", () => ({

  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: row, error: errorOfReading }) }),
      }),
    }),
  }),
}));

const decode = vi.fn();
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: (...a: unknown[]) => decode(...a) }));

const updateGoalApp = vi.fn();
const rotacionarVerifyTokenOfGoal = vi.fn();
vi.mock("@/app/actions/settings/updateMetaApp", () => ({
  updateMetaApp: (...a: unknown[]) => updateGoalApp(...a),
  rotacionarVerifyTokenDaMeta: (...a: unknown[]) => rotacionarVerifyTokenOfGoal(...a),
}));

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: (m: string) => toastError(m) } }));

const copy = vi.fn(async (value: string) => true);
vi.mock("@/lib/clipboard", () => ({ copyToClipboard: (v: string) => copy(v) }));

import Page from "@/app/admin/(protected)/meta/page";
import { FormularioDaMeta } from "@/app/admin/(protected)/meta/_form";

const ORIGINAL = { ...process.env };

beforeEach(() => {
  user = { is_platform_admin: true, idioma: "pt-BR" };
  row = null;
  errorOfReading = null;
  process.env.META_APP_SECRET = SECRET_OF_ENV;
  process.env.META_WEBHOOK_VERIFY_TOKEN = TOKEN_OF_ENV;
  decode.mockReset();
  updateGoalApp.mockReset();
  rotacionarVerifyTokenOfGoal.mockReset();
  refresh.mockReset();
  toastError.mockReset();
  copy.mockClear();
});

afterEach(() => {
  cleanup();
  process.env = { ...ORIGINAL };
});

type Props = Parameters<typeof FormularioDaMeta>[0];

async function propsOfPage(): Promise<Props> {
  const element = (await Page()) as { type: unknown; props: Props };
  expect(element.type).toBe(FormularioDaMeta);
  return element.props;
}

describe("/admin/meta — what the page delivers to the browser", () => {
  it("⭐ with everything configured, no secrets get through — neither encrypted nor .env", async () => {
    row = {
      app_secret_encrypted: CIPHER_OF_SECRET,
      verify_token_encrypted: CIPHER_OF_TOKEN,
      verify_token_created_at: "2026-09-15T13:00:00.000Z",
      updated_at: "2026-09-15T13:00:00.000Z",
    };

    const props = await propsOfPage();
    const payload = JSON.stringify(props);

    for (const secret of [CIPHER_OF_SECRET, CIPHER_OF_TOKEN, SECRET_OF_ENV, TOKEN_OF_ENV]) {
      expect(payload, `a página entregou ${secret} ao navegador`).not.toContain(secret);
    }

    expect(props).toMatchObject({
      temSegredoSalvo: true,
      temTokenSalvo: true,
      temNoAmbiente: true,
      leituraFalhou: false,
    });
    expect(props.tokenGeradoEm).toBe("9/15/26, 10:00 AM");
    expect(decode).not.toHaveBeenCalled();
  });

  it("installation that you never configured: everything is false, and the .env appears as a reserve", async () => {
    const props = await propsOfPage();

    expect(props).toMatchObject({
      temSegredoSalvo: false,
      temTokenSalvo: false,
      tokenGeradoEm: null,
      atualizadoEm: null,
      temNoAmbiente: true,
      leituraFalhou: false,
    });
  });

  it("reading that fails does not become 'never configured' without warning", async () => {
    errorOfReading = { code: "42P01", message: 'relation "platform_meta_app" does not exist' };

    expect((await propsOfPage()).leituraFalhou).toBe(true);
  });

  it("Those who don't manage the installation don't see the screen", async () => {
    user = { is_platform_admin: false, idioma: "pt-BR" };

    await expect(Page()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

const NADA_CONFIGURED: Props = {
  temSegredoSalvo: false,
  temTokenSalvo: false,
  tokenGeradoEm: null,
  atualizadoEm: null,
  temNoAmbiente: false,
  leituraFalhou: false,
};

const EVERYTHING_CONFIGURED: Props = {
  ...NADA_CONFIGURED,
  temSegredoSalvo: true,
  temTokenSalvo: true,
  tokenGeradoEm: "15/09/2026, 10:00",
  atualizadoEm: "15/09/2026, 10:00",
};

describe("/admin/meta — the form", () => {
  it("without anything configured: asks for the key, explains that the token is born alone and does not offer rotation", async () => {
    render(<FormularioDaMeta {...NADA_CONFIGURED} />);

    expect(screen.getByTestId("meta-token-estado").textContent).toMatch(/It doesn't exist yet\./);
    expect(screen.queryByTestId("meta-gerar-token")).toBeNull();
    expect(screen.queryByTestId("meta-token-gerado")).toBeNull();

    const save = screen.getByTestId("meta-salvar") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText("App secret key"), "curta");
    expect(save.disabled).toBe(true);
  });

  it("configured: says it exists and when it was born, without showing any value", () => {
    render(<FormularioDaMeta {...EVERYTHING_CONFIGURED} />);

    expect(screen.getByLabelText("App secret key").getAttribute("placeholder")).toMatch(
      /••••••••  \(already registered\)/,
    );
    expect(screen.getByTestId("meta-token-estado").textContent).toBe("Generated on 15/09/2026, 10:00.");
    expect(screen.getByTestId("meta-gerar-token").textContent).toBe("Generate new token");
    expect(screen.queryByTestId("meta-token-gerado")).toBeNull();
  });

  it("⭐ the first save shows the token the server generated, ready to copy — without reading anything back", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    updateGoalApp.mockResolvedValue({ ok: true, verifyToken: TOKEN_GENERATED });
    render(<FormularioDaMeta {...NADA_CONFIGURED} />);

    await userEvent.type(
      screen.getByLabelText("App secret key"),
      "0123456789abcdef0123456789abcdef",
    );
    await userEvent.click(screen.getByTestId("meta-salvar"));

    const field = (await screen.findByTestId("meta-token-gerado")) as HTMLInputElement;
    expect(field.value).toBe(TOKEN_GENERATED);
    expect(updateGoalApp).toHaveBeenCalledWith({ app_secret: "0123456789abcdef0123456789abcdef" });
    expect(screen.getByText("Copy it now.")).toBeTruthy();

    await userEvent.click(screen.getByTestId("meta-copiar-token"));
    expect(copy).toHaveBeenCalledWith(TOKEN_GENERATED);



    expect(screen.getByTestId("meta-abrir-conexoes").getAttribute("target")).toBe("_blank");


    expect(fetch).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    fetch.mockRestore();
  });

  it("generating new token asks for confirmation with the effect, and only then runs", async () => {
    rotacionarVerifyTokenOfGoal.mockResolvedValue({ ok: true, verifyToken: TOKEN_GENERATED });
    render(<FormularioDaMeta {...EVERYTHING_CONFIGURED} />);

    await userEvent.click(screen.getByTestId("meta-gerar-token"));

    expect(await screen.findByText(/The current token stops working immediately\./)).toBeTruthy();
    expect(rotacionarVerifyTokenOfGoal).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId("meta-confirmar-novo-token"));

    await waitFor(() => expect(rotacionarVerifyTokenOfGoal).toHaveBeenCalledTimes(1));
    expect(((await screen.findByTestId("meta-token-gerado")) as HTMLInputElement).value).toBe(TOKEN_GENERATED);
  });

  it("refusal of the action becomes a phrase for laymen, and no token appears", async () => {
    updateGoalApp.mockResolvedValue({ ok: false, error: "invalid_input" });
    render(<FormularioDaMeta {...NADA_CONFIGURED} />);

    await userEvent.type(screen.getByLabelText("App secret key"), "0123456789abcdef-x");
    await userEvent.click(screen.getByTestId("meta-salvar"));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/32 characters/)));
    expect(screen.queryByTestId("meta-token-gerado")).toBeNull();
  });
});
