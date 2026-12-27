import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type {
  ExtensionListView,
  ExtensionOperationView,
  InstalledExtensionView,
} from "@/lib/extensions/view";

import { ExtensionsManager } from "./ExtensionsManager";

const { router, toast } = vi.hoisted(() => ({
  router: { refresh: vi.fn() },
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

const ACTOR = "00000000-0000-4000-8000-000000000010";
const ORG_A = "00000000-0000-4000-8000-000000000001";
const INSTALLATION = "00000000-0000-4000-8000-000000000003";
const CATALOG = "00000000-0000-4000-8000-000000000009";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

function installation(overrides: Partial<InstalledExtensionView> = {}): InstalledExtensionView {
  return {
    id: INSTALLATION,
    catalog_id: CATALOG,
    origin: "https://extensions.example/catalog.json",
    publisher: "equipe-exemplo",
    name: "rotina-comercial",
    version: "1.0.0",
    display: {
      title: { "pt-BR": "Rotina comercial" },
      summary: { "pt-BR": "Organiza o trabalho." },
      category: "sales",
      icon: "ListChecks",
    },
    permissions: ["navigation.tasks"],
    enabled: false,
    revision: 1,
    configuration: { density: "comfortable", show_description: true },
    theme_palette: null,
    compatible: true,
    compatibility_reason: null,
    installation_revision: 1,
    previous: null,
    active_organizations: 1,
    removed_at: null,
    deactivated_by_removal_at: null,
    ...overrides,
  };
}

function list(item: InstalledExtensionView = installation()): ExtensionListView {
  return {
    organization_id: ORG_A,
    can_manage: true,
    can_install: false,
    catalogs: [],
    installations: [item],
    removed_installations: [],
    operations: [],
  };
}

function operation(id: string): ExtensionOperationView {
  return {
    id,
    organization_id: ORG_A,
    actor_id: ACTOR,
    kind: "configure",
    status: "completed",
    catalog_id: null,
    installation_id: INSTALLATION,
    publisher: "equipe-exemplo",
    name: "rotina-comercial",
    version: "1.0.0",
    error_code: null,
    error_message: null,
    from_revision: null,
    from_version: null,
    to_version: null,
    organizations_affected: null,
    created_at: "2026-09-15T00:00:00.000Z",
    updated_at: "2026-09-15T00:01:00.000Z",
  };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function saveCard(
  item: InstalledExtensionView,
  change: (user: ReturnType<typeof userEvent.setup>) => Promise<void>,
): Promise<Record<string, unknown>> {
  let bodyLocal: Record<string, unknown> = {};
  let deliver: (value: Record<string, unknown>) => void = () => {};
  const sent = new Promise<Record<string, unknown>>((resolve) => {
    deliver = resolve;
  });
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ data: list(item) }))
    .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
      bodyLocal = JSON.parse(String(init?.body)) as Record<string, unknown>;
      deliver(bodyLocal);
      const id = new Headers(init?.headers).get("Idempotency-Key") ?? "";
      return Promise.resolve(json({ data: operation(id) }));
    })
    .mockResolvedValue(json({ data: list(item) }));
  vi.stubGlobal("fetch", fetchMock);

  const user = userEvent.setup();
  render(
    <IdiomaProvider locale="pt-BR">
      <ExtensionsManager organizationId={ORG_A} actorId={ACTOR} />
    </IdiomaProvider>,
  );
  await screen.findByTestId(`extension-installed-${INSTALLATION}`);
  await change(user);
  await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));
  return sent;
}

beforeEach(() => {
  window.localStorage.clear();
  toast.error.mockReset();
  toast.info.mockReset();
  toast.success.mockReset();
  toast.warning.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Extension palette on the card (issue #3792)", () => {
  it("Saving density PRESERVES the theme enabled through the organization API", async () => {
    const bodyLocal2 = await saveCard(
      installation({
        configuration: { density: "comfortable", show_description: true, theme: "sage" },
        theme_palette: "sage",
      }),
      async (user) => {
        await user.click(screen.getByTestId(`extension-density-${INSTALLATION}`));
        await user.click(await screen.findByRole("option", { name: "Compact" }));
      },
    );

    expect(bodyLocal2).toEqual({
      expected_revision: 1,
      enabled: false,
      configuration: { density: "compact", show_description: true, theme: "sage" },
    });
  });

  it("The MANIFEST palette appears on the card and choosing it saves the theme", async () => {
    const bodyLocal3 = await saveCard(installation({ theme_palette: "clay" }), async (user) => {
      await user.click(screen.getByTestId(`extension-theme-${INSTALLATION}`));
      await user.click(await screen.findByRole("option", { name: "Clay" }));
    });

    expect(bodyLocal3).toEqual({
      expected_revision: 1,
      enabled: false,
      configuration: { density: "comfortable", show_description: true, theme: "clay" },
    });
  });

  it("Choosing none removes the theme without leaving the key behind", async () => {
    const bodyLocal4 = await saveCard(
      installation({
        configuration: { density: "comfortable", show_description: true, theme: "sage" },
        theme_palette: "sage",
      }),
      async (user) => {
        await user.click(screen.getByTestId(`extension-theme-${INSTALLATION}`));
        await user.click(
          await screen.findByRole("option", { name: "None (product default)" }),
        );
      },
    );

    expect(bodyLocal4).toEqual({
      expected_revision: 1,
      enabled: false,
      configuration: { density: "comfortable", show_description: true },
    });
  });

  it("A stored palette absent from the current manifest is not removed when density is saved", async () => {
    const bodyLocal5 = await saveCard(
      installation({
        configuration: { density: "comfortable", show_description: true, theme: "plum" },
        theme_palette: "clay",
      }),
      async (user) => {
        await user.click(screen.getByTestId(`extension-density-${INSTALLATION}`));
        await user.click(await screen.findByRole("option", { name: "Compact" }));
      },
    );

    expect(screen.getByTestId(`extension-theme-${INSTALLATION}`)).toHaveTextContent(
      "None (product default)",
    );
    expect(bodyLocal5).toEqual({
      expected_revision: 1,
      enabled: false,
      configuration: { density: "compact", show_description: true, theme: "plum" },
    });
  });

  it("An extension WITHOUT a manifest theme gets no phantom field or key", async () => {
    const bodyLocal6 = await saveCard(installation({ theme_palette: null }), async (user) => {
      await user.click(screen.getByTestId(`extension-density-${INSTALLATION}`));
      await user.click(await screen.findByRole("option", { name: "Compact" }));
    });

    expect(screen.queryByTestId(`extension-theme-${INSTALLATION}`)).toBeNull();
    expect(bodyLocal6).toEqual({
      expected_revision: 1,
      enabled: false,
      configuration: { density: "compact", show_description: true },
    });
  });
});
