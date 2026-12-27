import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { CatalogEntry } from "@/lib/extensions/manifest";
import type {
  ExtensionListView,
  ExtensionOperationView,
  InstalledExtensionView,
} from "@/lib/extensions/view";

import { ExtensionsManager } from "./ExtensionsManager";
import { persistPendingReceipt, readPendingReceipts, type PendingReceipt } from "./receipt-storage";

const { router, toast } = vi.hoisted(() => ({
  router: { refresh: vi.fn() },
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast }));

let visibility: DocumentVisibilityState = "visible";

function setVisibility(valueLocal: DocumentVisibilityState) {
  visibility = valueLocal;
  document.dispatchEvent(new Event("visibilitychange"));
}

const ACTOR = "00000000-0000-4000-8000-000000000010";
const ORG_A = "00000000-0000-4000-8000-000000000001";
const ORG_B = "00000000-0000-4000-8000-000000000002";
const INSTALLATION = "00000000-0000-4000-8000-000000000003";
const CATALOG = "00000000-0000-4000-8000-000000000009";
const RECEIPT: PendingReceipt = {
  id: "00000000-0000-4000-8000-000000000004",
  kind: "install",
  label: "equipe-exemplo/rotina-comercial@1.0.0",
  targetKey: "install:catalog:equipe-exemplo:rotina-comercial:1.0.0",
  createdAt: "2026-09-15T00:00:00.000Z",
};

const DISPLAY = {
  title: { "pt-BR": "Rotina comercial" },
  summary: { "pt-BR": "Organiza o trabalho." },
  category: "sales",
  icon: "ListChecks",
} as const;

function installation(overrides: Partial<InstalledExtensionView> = {}): InstalledExtensionView {
  return {
    id: INSTALLATION,
    catalog_id: CATALOG,
    origin: "https://extensions.example/catalog.json",
    publisher: "equipe-exemplo",
    name: "rotina-comercial",
    version: "1.0.0",
    display: { ...DISPLAY },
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

function list(
  organizationId = ORG_A,
  overrides: Partial<ExtensionListView> = {},
): ExtensionListView {
  return {
    organization_id: organizationId,
    can_manage: true,
    can_install: true,
    catalogs: [],
    installations: [installation()],
    removed_installations: [],
    operations: [],
    ...overrides,
  };
}

function operation({
  id = RECEIPT.id,
  organizationId,
  kind = "install",
  status = "completed",
  extra = {},
}: {
  id?: string;
  organizationId?: string | null;
  kind?: ExtensionOperationView["kind"];
  status?: ExtensionOperationView["status"];
  extra?: Partial<ExtensionOperationView>;
} = {}): ExtensionOperationView {
  return {
    id,
    organization_id: organizationId === undefined ? (kind === "configure" ? ORG_A : null) : organizationId,
    actor_id: ACTOR,
    kind,
    status,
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
    ...extra,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderManager() {
  return render(
    <IdiomaProvider locale="pt-BR">
      <ExtensionsManager organizationId={ORG_A} actorId={ACTOR} />
    </IdiomaProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  router.refresh.mockReset();
  toast.error.mockReset();
  toast.info.mockReset();
  toast.success.mockReset();
  toast.warning.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ExtensionsManager", () => {
  it("Sends the displayed organization as a read and configuration precondition", async () => {
    let configurationReceipt: ExtensionOperationView | null = null;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        configurationReceipt = operation({ id, kind: "configure" });
        return Promise.resolve(json({ data: configurationReceipt }));
      })
      .mockImplementationOnce(() => {
        const saves = list(ORG_A, { operations: [configurationReceipt!] });
        saves.installations[0]!.enabled = true;
        saves.installations[0]!.revision = 2;
        return Promise.resolve(json({ data: saves }));
      });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const listHeaders = new Headers((fetchMock.mock.calls[0]?.[1] as RequestInit).headers);
    const configHeaders = new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit).headers);
    expect(listHeaders.get("X-Expected-Organization-Id")).toBe(ORG_A);
    expect(configHeaders.get("X-Expected-Organization-Id")).toBe(ORG_A);
    expect(await screen.findByText("Configuration saved.")).toBeVisible();
    expect(toast.success).not.toHaveBeenCalledWith("Configuration saved.");
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "sem organization_id",
      (id: string) => {
        const { organization_id: _, ...missing } = operation({ id, kind: "configure" });
        return missing;
      },
    ],
    [
      "com organização diferente",
      (id: string) => operation({ id, kind: "configure", organizationId: ORG_B }),
    ],
  ])("Preserves the receipt without announcing configuration %s", async (_case, response) => {
    let receiptId = "";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        receiptId = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(json({ data: response(receiptId) }));
      })
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(screen.queryByText("Configuration saved.")).toBeNull();
    expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([
      expect.objectContaining({ id: receiptId, kind: "configure" }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("Invalidates the snapshot when another organization appears and removes actions", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(json({ data: list(ORG_B) }));
    vi.stubGlobal("fetch", fetchMock);
    renderManager();
    await screen.findByTestId(`extension-installed-${INSTALLATION}`);

    fireEvent(window, new Event("focus"));

    expect(await screen.findByTestId("extensions-unavailable")).toBeInTheDocument();
    expect(screen.queryByTestId(`extension-installed-${INSTALLATION}`)).toBeNull();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("Does not present initial failure as an empty list", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          json({ error: { code: "upstream_unavailable", message: "Service unavailable." } }, 503),
        ),
    );
    renderManager();

    expect(await screen.findByTestId("extensions-unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No extensions installed")).toBeNull();
    expect(screen.queryByText("No reviewed catalog available")).toBeNull();
  });

  it("Marks the previous snapshot stale and blocks mutations", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(
        json({ error: { code: "upstream_unavailable", message: "Service unavailable." } }, 503),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderManager();
    await screen.findByTestId(`extension-save-${INSTALLATION}`);

    fireEvent(window, new Event("focus"));

    expect(await screen.findByTestId("extensions-stale")).toBeInTheDocument();
    expect(screen.getByTestId(`extension-save-${INSTALLATION}`)).toBeDisabled();
    expect(screen.getByTestId(`extension-installed-${INSTALLATION}`)).toBeInTheDocument();
  });

  it("Rejects a catalog over 512 KiB before reading the file", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list() })));
    renderManager();
    const input = await screen.findByTestId("extension-catalog-file");
    const file = new File([new Uint8Array(512 * 1024 + 1)], "grande.json", {
      type: "application/json",
    });
    const arrayBuffer = vi.fn();
    Object.defineProperty(file, "arrayBuffer", { value: arrayBuffer });

    await userEvent.upload(input, file);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The file can be up to 512 KiB. Choose a smaller file.",
    );
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("Explains catalog read failure without starting admission", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    renderManager();
    const input = await screen.findByTestId("extension-catalog-file");
    const file = new File(["{}"], "catalogo.json", { type: "application/json" });
    Object.defineProperty(file, "arrayBuffer", {
      value: vi.fn().mockRejectedValue(new DOMException("unreadable", "NotReadableError")),
    });

    await userEvent.upload(input, file);
    await userEvent.click(screen.getByTestId("extension-catalog-submit"));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn't read this file. Choose the catalog again and try once more.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("Does not start a mutation when its receipt cannot be persisted", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    renderManager();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));

    expect(await screen.findByText("Requests are blocked in this browser")).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("Retains the receipt on HTML 404", async () => {
    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, RECEIPT);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(new Response("<html>proxy</html>", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    renderManager();

    await userEvent.click(await screen.findByText("Check receipt"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const operationHeaders = new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit).headers);
    expect(operationHeaders.get("X-Expected-Organization-Id")).toBe(ORG_A);
    expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([RECEIPT]);
  });

  it.each([
    [
      "sem organization_id",
      () => {
        const { organization_id: _, ...missing } = operation();
        return missing;
      },
    ],
    ["com organização diferente", () => operation({ organizationId: ORG_B })],
    ["com UUID diferente", () => operation({ id: "00000000-0000-4000-8000-000000000099" })],
  ])("Retains the receipt when GET returns DTO %s", async (_case, response) => {
    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, RECEIPT);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(json({ data: response() }));
    vi.stubGlobal("fetch", fetchMock);
    renderManager();

    await userEvent.click(await screen.findByText("Check receipt"));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([RECEIPT]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("When another tab resolves the receipt, this tab removes the notice and reloads state without resending", async () => {
    const reconciled = list();
    reconciled.installations[0]!.display = {
      ...reconciled.installations[0]!.display,
      title: { "pt-BR": "Rotina comercial, estado reconciliado" },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(json({ data: reconciled }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));

    const [pending] = await waitFor(() => {
      const receipts = readPendingReceipts(window.localStorage, ACTOR, ORG_A);
      expect(receipts).toHaveLength(1);
      return receipts;
    });
    const row = await screen.findByTestId(`extension-local-receipt-${pending!.id}`);
    expect(row).toHaveTextContent(/The connection dropped without confirmation\./);

    let keyLocal = "";
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k?.endsWith(pending!.id)) keyLocal = k;
    }
    window.localStorage.removeItem(keyLocal);
    fireEvent(window, new StorageEvent("storage", { key: keyLocal }));

    await waitFor(() => expect(screen.queryByText(/A conexão caiu sem confirmação/)).toBeNull());
    expect(await screen.findByText("Rotina comercial, estado reconciliado")).toBeVisible();
    const writes = fetchMock.mock.calls.filter(
      ([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") !== "GET",
    );
    expect(writes).toHaveLength(1);
  });

  it("409 that is not a revision conflict shows the server reason, not a concurrent-edit message", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: "extension_active_limit",
              message: "The active extension limit has been reached. Deactivate one before activating another.",
            },
          },
          409,
        ),
      )
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));

    expect(await screen.findByText(/The active extension limit has been reached/)).toBeVisible();
    expect(screen.queryByText(/Outra pessoa alterou esta extensão/)).toBeNull();
  });

  it("An incompatible extension still active can be disabled while preserving configuration", async () => {
    const broken = list();
    Object.assign(broken.installations[0]!, {
      enabled: true,
      revision: 4,
      configuration: { density: "compact", show_description: false },
      compatible: false,
      compatibility_reason: "The saved package couldn't be verified by this version of the CRM.",
    });
    let bodyLocal: unknown = null;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: broken }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        bodyLocal = JSON.parse(String(init?.body));
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(json({ data: operation({ id, kind: "configure" }) }));
      })
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-disable-incompatible-${INSTALLATION}`));

    await waitFor(() =>
      expect(bodyLocal).toEqual({
        expected_revision: 4,
        enabled: false,
        configuration: { density: "compact", show_description: false },
      }),
    );
  });

  it("Verify installation resumes the SAME receipt without a second request with a new key", async () => {
    const preparing = {
      ...operation({ kind: "install", status: "preparing" }),
      catalog_id: "00000000-0000-4000-8000-000000000009",
      installation_id: null,
    };
    const inPreparation = list(ORG_A, { operations: [preparing] });
    const keys: string[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: inPreparation }))
      .mockResolvedValueOnce(json({ data: preparing }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
        return Promise.resolve(json({ data: operation({ kind: "install", status: "completed" }) }));
      })
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-operation-verify-${preparing.id}`));

    await waitFor(() => expect(keys).toHaveLength(1));
    expect(keys[0]).toBe(preparing.id);
    const [url, init] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(String(url)).toContain("/api/v1/extensions/install");
    expect((init.method ?? "GET").toUpperCase()).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({ expected_installation_revision: null });
  });

  it("Verify update resends the same request with the revision found during preparation", async () => {
    const preparingLocal = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "1.1.0", from_revision: 3, from_version: "1.0.0" },
    });
    let bodyLocal2: unknown = null;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list(ORG_A, { operations: [preparingLocal] }) }))
      .mockResolvedValueOnce(json({ data: preparingLocal }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        bodyLocal2 = JSON.parse(String(init?.body));
        return Promise.resolve(json({ data: { ...preparingLocal, status: "completed" } }));
      })
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    const verify = await screen.findByTestId(`extension-operation-verify-${preparingLocal.id}`);
    expect(verify).toHaveTextContent("Check update");
    expect(screen.getByTestId(`extension-operation-cancel-${preparingLocal.id}`)).toHaveTextContent(
      "Cancel update",
    );
    await user.click(verify);

    await waitFor(() =>
      expect(bodyLocal2).toEqual({
        catalog_id: CATALOG,
        publisher: "equipe-exemplo",
        name: "rotina-comercial",
        version: "1.1.0",
        expected_installation_revision: 3,
      }),
    );
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("Management stays functional with update, switch, undo and removal receipts in the list", async () => {
    const receiptsLocal = [
      operation({
        id: "00000000-0000-4000-8000-000000000021",
        kind: "update",
        extra: { from_version: "1.0.0", to_version: "1.1.0", from_revision: 1, organizations_affected: 2 },
      }),
      operation({
        id: "00000000-0000-4000-8000-000000000022",
        kind: "update",
        extra: { from_version: "1.1.0", to_version: "1.0.0", from_revision: 2, organizations_affected: 1 },
      }),
      operation({
        id: "00000000-0000-4000-8000-000000000023",
        kind: "revert",
        extra: { from_version: "1.0.0", to_version: "1.1.0", from_revision: 3, organizations_affected: 1 },
      }),
      operation({
        id: "00000000-0000-4000-8000-000000000024",
        kind: "removal",
        extra: { from_revision: 4, organizations_affected: 1 },
      }),
    ];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list(ORG_A, { operations: receiptsLocal }) })));
    renderManager();

    expect(await screen.findByText("Update")).toBeVisible();
    expect(screen.getByText("Version switch")).toBeVisible();
    expect(screen.getByText("Switch undone")).toBeVisible();
    expect(screen.getByText("Removal")).toBeVisible();
    expect(
      screen.getByText("equipe-exemplo/rotina-comercial 1.0.0 → 1.1.0 · 2 organizations with it active"),
    ).toBeVisible();
    expect(screen.getByText("equipe-exemplo/rotina-comercial@1.0.0 · 1 organization deactivated")).toBeVisible();
    expect(
      screen.getByText("equipe-exemplo/rotina-comercial 1.0.0 → 1.1.0 · 1 organization with it active"),
    ).toBeVisible();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it.each(["update", "revert", "removal"] as const)(
    "A local %s receipt confirmed by the server leaves the browser",
    async (kind) => {
      persistPendingReceipt(window.localStorage, ACTOR, ORG_A, {
        ...RECEIPT,
        kind,
        targetKey: `${kind}:${INSTALLATION}:1`,
      });
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json({ data: list() }))
        .mockResolvedValueOnce(json({ data: operation({ kind }) }))
        .mockResolvedValue(json({ data: list() }));
      vi.stubGlobal("fetch", fetchMock);
      renderManager();

      await userEvent.click(await screen.findByText("Check receipt"));

      await waitFor(() => expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([]));
      expect(router.refresh).not.toHaveBeenCalled();
    },
  );

  it("The all-organizations block also appears for an incompatible version; reverting to one is blocked with the reason", async () => {
    const dataLocal = list(ORG_A, {
      installations: [
        installation({
          version: "1.1.0",
          compatible: false,
          compatibility_reason: "The saved package couldn't be verified by this version of the CRM.",
          installation_revision: 2,
          active_organizations: 3,
          previous: {
            version: "1.0.0",
            compatible: false,
            compatibility_reason: "This extension isn't compatible with the API available in this installation.",
            in_catalog: true,
          },
        }),
      ],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: dataLocal })));
    renderManager();

    expect(await screen.findByTestId(`extension-platform-${INSTALLATION}`)).toHaveTextContent(
      "3 organizations have this extension active.",
    );
    expect(screen.getByTestId(`extension-revert-${INSTALLATION}`)).toBeDisabled();
    expect(screen.getByText("Version 1.0.0 isn't compatible with this version of the CRM.")).toBeVisible();
    expect(screen.getByTestId(`extension-remove-${INSTALLATION}`)).toBeEnabled();
  });

  it("Users who do not administer the installation cannot see the all-organizations block", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        json({
          data: list(ORG_A, {
            can_install: false,
            installations: [installation({ active_organizations: null })],
          }),
        }),
      ),
    );
    renderManager();

    await screen.findByTestId(`extension-installed-${INSTALLATION}`);
    expect(screen.queryByTestId(`extension-platform-${INSTALLATION}`)).toBeNull();
    expect(screen.queryByText("In this organization")).toBeNull();
  });

  it("Undo happens only inside the dialog stating the target version and active organization count", async () => {
    const dataLocal2 = list(ORG_A, {
      installations: [
        installation({
          version: "1.1.0",
          installation_revision: 2,
          active_organizations: 1,
          previous: { version: "1.0.0", compatible: true, compatibility_reason: null, in_catalog: false },
        }),
      ],
    });
    let bodyLocal3: unknown = null;
    let destination = "";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: dataLocal2 }))
      .mockImplementationOnce((input: RequestInfo | URL, init?: RequestInit) => {
        destination = String(input);
        bodyLocal3 = JSON.parse(String(init?.body));
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(
          json({
            data: operation({
              id,
              kind: "revert",
              extra: { from_version: "1.1.0", to_version: "1.0.0", from_revision: 2, organizations_affected: 1 },
            }),
          }),
        );
      })
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-revert-${INSTALLATION}`));
    const dialog = await screen.findByTestId(`extension-revert-dialog-${INSTALLATION}`);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveTextContent("Revert Rotina comercial to version 1.0.0?");
    expect(dialog).toHaveTextContent("1 organization has this extension active.");
    expect(dialog).toHaveTextContent("Version 1.0.0 is no longer in the admitted catalog.");
    await user.click(screen.getByTestId(`extension-revert-confirm-${INSTALLATION}`));

    await waitFor(() => expect(bodyLocal3).toEqual({ expected_installation_revision: 2 }));
    expect(destination).toContain(`/api/v1/extensions/${INSTALLATION}/revert`);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Switch undone: version 1.0.0 took effect again in all organizations.",
      ),
    );
  });

  it("Removal in a stale tab warns that the extension changed and reloads without announcing removal", async () => {
    const dataLocal3 = list(ORG_A, { installations: [installation({ active_organizations: 2 })] });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: dataLocal3 }))
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: "extension_version_changed",
              message: "The extension changed in another session. Reload before continuing.",
            },
          },
          409,
        ),
      )
      .mockResolvedValue(json({ data: dataLocal3 }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-remove-${INSTALLATION}`));
    expect(await screen.findByTestId(`extension-remove-dialog-${INSTALLATION}`)).toHaveTextContent(
      "2 organizations with it active stop seeing the guides now; each one's configuration stays saved.",
    );
    await user.click(screen.getByTestId(`extension-remove-confirm-${INSTALLATION}`));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        "The extension changed in another session. We reloaded the current state; review it before repeating.",
      ),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(toast.success).not.toHaveBeenCalled();
    expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([]);
  });

  it("Removing what another session already removed reloads the screen instead of retaining actions", async () => {
    const removedNow = list(ORG_A, { installations: [] });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: "extension_removed",
              message: "The installation owner removed this extension from all organizations.",
            },
          },
          410,
        ),
      )
      .mockResolvedValue(json({ data: removedNow }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-remove-${INSTALLATION}`));
    await user.click(await screen.findByTestId(`extension-remove-confirm-${INSTALLATION}`));

    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(
        "The installation owner removed this extension from all organizations.",
      ),
    );
    await waitFor(() => expect(screen.queryByTestId(`extension-remove-${INSTALLATION}`)).toBeNull());
    expect(await screen.findByText("No extensions installed")).toBeVisible();
    expect(screen.queryByTestId("extensions-unavailable")).toBeNull();
    expect(screen.queryByTestId("extensions-stale")).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("A save message does not reappear after the same installation is removed and reinstalled", async () => {
    const active = list(ORG_A, { installations: [installation({ enabled: true, revision: 2, installation_revision: 1 })] });
    const reinstalled = list(ORG_A, {
      installations: [
        installation({
          enabled: false,
          revision: 3,
          installation_revision: 3,
          deactivated_by_removal_at: "2026-09-16T12:00:00.000Z",
        }),
      ],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(json({ data: operation({ id, kind: "configure" }) }));
      })
      .mockResolvedValueOnce(json({ data: active }))
      .mockResolvedValue(json({ data: reinstalled }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));
    expect(await screen.findByText("Configuration saved.")).toBeVisible();

    fireEvent(window, new Event("focus"));
    expect(await screen.findByTestId(`extension-reactivate-${INSTALLATION}`)).toBeVisible();
    expect(screen.queryByText("Configuration saved.")).toBeNull();
  });

  it.each([
    [
      "salva",
      (id: string) => json({ data: operation({ id, kind: "configure" }) }),
      "Configuration saved.",
    ],
    [
      "recusada por revisão divergente",
      () =>
        json(
          {
            error: {
              code: "extension_revision_conflict",
              message: "The configuration changed in another session. Reload before saving.",
            },
          },
          409,
        ),
      "Someone else changed this extension. We reloaded the current value; review it before saving again.",
    ],
  ])(
    "The %s configuration message survives when saving reloads another installation revision",
    async (_caseLocal, responseLocal, messageLocal) => {
      const after = list(ORG_A, {
        installations: [installation({ revision: 2, installation_revision: 2 })],
      });
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json({ data: list() }))
        .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) =>
          Promise.resolve(responseLocal(new Headers(init?.headers).get("Idempotency-Key")!)),
        )
        .mockResolvedValue(json({ data: after }));
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      renderManager();

      await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
      await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));

      expect(await screen.findByText(messageLocal)).toBeVisible();
    },
  );

  it("The message does not return when the installation disappears between removal and reinstallation", async () => {
    const savesLocal = list(ORG_A, {
      installations: [installation({ enabled: false, revision: 2, installation_revision: 4 })],
    });
    const withoutNothing = list(ORG_A, { installations: [] });
    const reinstalledLocal = list(ORG_A, {
      installations: [installation({ enabled: false, revision: 3, installation_revision: 6 })],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: savesLocal }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(json({ data: operation({ id, kind: "configure" }) }));
      })
      .mockResolvedValueOnce(json({ data: savesLocal }))
      .mockResolvedValueOnce(json({ data: withoutNothing }))
      .mockResolvedValue(json({ data: reinstalledLocal }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-description-${INSTALLATION}`));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));
    expect(await screen.findByText("Configuration saved.")).toBeVisible();

    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(screen.queryByTestId(`extension-installed-${INSTALLATION}`)).toBeNull());

    fireEvent(window, new Event("focus"));
    expect(await screen.findByTestId(`extension-installed-${INSTALLATION}`)).toBeVisible();
    expect(screen.queryByText("Configuration saved.")).toBeNull();
  });

  it("A save message does not cross organization switches", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(json({ data: operation({ id, kind: "configure" }) }));
      })
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(json({ data: list(ORG_B) }))
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));
    expect(await screen.findByText("Configuration saved.")).toBeVisible();

    fireEvent(window, new Event("focus"));
    expect(await screen.findByTestId("extensions-unavailable")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId(`extension-installed-${INSTALLATION}`)).toBeVisible();
    expect(screen.queryByText("Configuration saved.")).toBeNull();
  });

  it("Undoing or configuring what another session removed warns outside the card and reloads", async () => {
    const removed = {
      error: {
        code: "extension_removed",
        message: "The installation owner removed this extension from all organizations.",
      },
    };
    const withPrevious = list(ORG_A, {
      installations: [
        installation({
          installation_revision: 2,
          previous: { version: "0.9.0", compatible: true, compatibility_reason: null, in_catalog: true },
        }),
      ],
    });
    const empty = list(ORG_A, { installations: [] });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: withPrevious }))
      .mockResolvedValueOnce(json(removed, 410))
      .mockResolvedValueOnce(json({ data: withPrevious }))
      .mockResolvedValueOnce(json(removed, 410))
      .mockResolvedValue(json({ data: empty }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-revert-${INSTALLATION}`));
    await user.click(await screen.findByTestId(`extension-revert-confirm-${INSTALLATION}`));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);

    await user.click(await screen.findByRole("switch", { name: "Active in the CRM" }));
    await user.click(screen.getByTestId(`extension-save-${INSTALLATION}`));
    await waitFor(() => expect(toast.warning).toHaveBeenCalledTimes(2));
    expect(toast.warning).toHaveBeenLastCalledWith(
      "The installation owner removed this extension from all organizations.",
    );
    expect(await screen.findByText("No extensions installed")).toBeVisible();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("Preparation started in another session: 409 reloads and activates blocking with the reason", async () => {
    const preparingLocal2 = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "1.1.0", from_revision: 1, from_version: "1.0.0" },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: "extension_preparation_in_progress",
              message:
                "A preparation is already in progress. In Recent activity, whoever requested it can resume it, and any installation owner can cancel it.",
            },
          },
          409,
        ),
      )
      .mockResolvedValue(json({ data: list(ORG_A, { operations: [preparingLocal2] }) }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-remove-${INSTALLATION}`));
    await user.click(await screen.findByTestId(`extension-remove-confirm-${INSTALLATION}`));

    expect(await screen.findByTestId(`extension-platform-preparing-${INSTALLATION}`)).toBeVisible();
    expect(screen.getByTestId(`extension-remove-${INSTALLATION}`)).toBeDisabled();
    expect(toast.warning).toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("Installation canceled by another owner during download does not become a success notice", async () => {
    const entry: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "guia-novo",
      version: "1.0.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "b".repeat(64),
      byte_length: 100,
    };
    const dataLocal4 = list(ORG_A, {
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [entry],
        },
      ],
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: dataLocal4 }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(
          json({ data: operation({ id, kind: "install", status: "cancelled", extra: { name: "guia-novo" } }) }),
        );
      })
      .mockResolvedValue(json({ data: dataLocal4 }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    await user.click(await screen.findByTestId("extension-install-equipe-exemplo-guia-novo-1.0.0"));

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "The request was canceled before finishing. Nothing was installed.",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("Installation canceled by catalog readmission shows the reason and next step", async () => {
    const entryLocal: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "guia-novo",
      version: "1.0.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "b".repeat(64),
      byte_length: 100,
    };
    const dataLocal5 = list(ORG_A, {
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [entryLocal],
        },
      ],
    });
    const reason = "The catalog changed during preparation. Reload the list before installing.";
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: dataLocal5 }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(
          json({
            data: operation({
              id,
              kind: "install",
              status: "cancelled",
              extra: { name: "guia-novo", error_code: "extension_catalog_stale", error_message: reason },
            }),
          }),
        );
      })
      .mockResolvedValue(json({ data: dataLocal5 }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    await user.click(await screen.findByTestId("extension-install-equipe-exemplo-guia-novo-1.0.0"));

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(reason));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("The catalog blocks updates with the reason while the same identity has ongoing preparation", async () => {
    const entryLocal2: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.1.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "a".repeat(64),
      byte_length: 100,
    };
    const preparingLocal3 = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "1.1.0", from_revision: 1, from_version: "1.0.0", actor_id: "00000000-0000-4000-8000-000000000099" },
    });
    const dataLocal6 = list(ORG_A, {
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [entryLocal2],
        },
      ],
      operations: [preparingLocal3],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: dataLocal6 })));
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    const identity = "equipe-exemplo-rotina-comercial-1.1.0";
    expect(await screen.findByTestId(`extension-install-${identity}`)).toBeDisabled();
    expect(screen.getByTestId(`extension-catalog-preparing-${identity}`)).toHaveTextContent(
      "There's a preparation for this extension in progress.",
    );
  });

  it("While the same extension is being prepared, undo and removal are blocked with the reason", async () => {
    const preparingLocal4 = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "1.1.0", from_revision: 2, from_version: "1.0.0" },
    });
    const dataLocal7 = list(ORG_A, {
      installations: [
        installation({
          installation_revision: 2,
          previous: { version: "0.9.0", compatible: true, compatibility_reason: null, in_catalog: true },
        }),
      ],
      operations: [preparingLocal4],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: dataLocal7 })));
    renderManager();

    expect(await screen.findByTestId(`extension-platform-preparing-${INSTALLATION}`)).toHaveTextContent(
      "There's a preparation for this extension in progress.",
    );
    expect(screen.getByTestId(`extension-revert-${INSTALLATION}`)).toBeDisabled();
    expect(screen.getByTestId(`extension-remove-${INSTALLATION}`)).toBeDisabled();
  });

  it.each([
    [
      "desfazer",
      `extension-revert-${INSTALLATION}`,
      `extension-revert-confirm-${INSTALLATION}`,
      `extension-revert-blocked-${INSTALLATION}`,
    ],
    [
      "remover",
      `extension-remove-${INSTALLATION}`,
      `extension-remove-confirm-${INSTALLATION}`,
      `extension-remove-blocked-${INSTALLATION}`,
    ],
  ])(
    "A %s dialog opened before preparation appears does not confirm what the database rejects and explains why",
    async (_caseLocal2, open, confirm, reasonLocal) => {
      const withPreviousLocal = list(ORG_A, {
        installations: [
          installation({
            catalog_id: CATALOG,
            previous: { version: "0.9.0", compatible: true, compatibility_reason: null, in_catalog: true },
          }),
        ],
      });
      const preparingLocal5 = operation({
        kind: "update",
        status: "preparing",
        extra: { catalog_id: CATALOG, version: "1.1.0", from_revision: 1, from_version: "1.0.0" },
      });
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json({ data: withPreviousLocal }))
        .mockResolvedValue(json({ data: { ...withPreviousLocal, operations: [preparingLocal5] } }));
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      renderManager();

      await user.click(await screen.findByTestId(open));
      expect(await screen.findByTestId(confirm)).toBeEnabled();

      fireEvent(window, new Event("focus"));

      expect(await screen.findByTestId(`extension-platform-preparing-${INSTALLATION}`)).toBeVisible();
      expect(
        screen.queryByText("Refresh the extension state before sending a new request."),
      ).toBeNull();
      expect(screen.getByTestId(confirm)).toBeDisabled();
      expect(screen.getByTestId(reasonLocal)).toHaveTextContent(
        "There's a preparation for this extension in progress.",
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("A catalog dialog opened before preparation appears does not confirm what the database rejects", async () => {
    const entryLocal3: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.1.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "a".repeat(64),
      byte_length: 100,
    };
    const dataLocal8 = list(ORG_A, {
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [entryLocal3],
        },
      ],
    });
    const preparingLocal6 = operation({
      kind: "update",
      status: "preparing",
      extra: {
        catalog_id: CATALOG,
        version: "1.1.0",
        from_revision: 1,
        from_version: "1.0.0",
        actor_id: "00000000-0000-4000-8000-000000000099",
      },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: dataLocal8 }))
      .mockResolvedValue(json({ data: { ...dataLocal8, operations: [preparingLocal6] } }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    await user.click(await screen.findByTestId("extension-install-equipe-exemplo-rotina-comercial-1.1.0"));
    const confirmLocal = "extension-install-confirm-equipe-exemplo-rotina-comercial-1.1.0";
    expect(await screen.findByTestId(confirmLocal)).toBeEnabled();

    fireEvent(window, new Event("focus"));

    const identityLocal = "equipe-exemplo-rotina-comercial-1.1.0";
    expect(await screen.findByTestId(`extension-catalog-preparing-${identityLocal}`)).toBeVisible();
    expect(
      screen.queryByText("Refresh the extension state before sending a new request."),
    ).toBeNull();
    expect(screen.getByTestId(confirmLocal)).toBeDisabled();
    expect(screen.getByTestId(`extension-install-blocked-${identityLocal}`)).toHaveTextContent(
      "There's a preparation for this extension in progress.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("A second request in this tab does not unblock the first request's catalog, undo or removal", async () => {
    const entryLocal4 = (over: Partial<CatalogEntry> = {}): CatalogEntry => ({
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.1.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "a".repeat(64),
      byte_length: 100,
      ...over,
    });
    const dataLocal9 = list(ORG_A, {
      installations: [
        installation({
          previous: { version: "0.9.0", compatible: true, compatibility_reason: null, in_catalog: true },
        }),
      ],
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [
            entryLocal4(),
            entryLocal4({ version: "1.2.0" }),
            entryLocal4({ publisher: "outra-equipe", name: "outra-extensao", version: "1.0.0" }),
          ],
        },
      ],
    });
    const fetchMock = vi.fn((input: RequestInfo | URL) =>
      String(input).includes("/api/v1/extensions/install")
        ? new Promise<Response>(() => {})
        : Promise.resolve(json({ data: dataLocal9 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    await user.click(await screen.findByTestId("extension-install-equipe-exemplo-rotina-comercial-1.1.0"));
    await user.click(
      screen.getByTestId("extension-install-confirm-equipe-exemplo-rotina-comercial-1.1.0"),
    );
    await user.click(screen.getByTestId("extension-install-outra-equipe-outra-extensao-1.0.0"));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([entryLocal5]) =>
          String(entryLocal5).includes("/api/v1/extensions/install"),
        ),
      ).toHaveLength(2),
    );
    expect(screen.getByTestId("extension-install-equipe-exemplo-rotina-comercial-1.2.0")).toBeDisabled();
    expect(
      screen.getByTestId("extension-catalog-preparing-equipe-exemplo-rotina-comercial-1.2.0"),
    ).toHaveTextContent("There's a preparation for this extension in progress.");

    await user.click(screen.getByRole("tab", { name: "Installed" }));
    expect(await screen.findByTestId(`extension-revert-${INSTALLATION}`)).toBeDisabled();
    expect(screen.getByTestId(`extension-remove-${INSTALLATION}`)).toBeDisabled();
    expect(screen.getByTestId(`extension-platform-preparing-${INSTALLATION}`)).toBeVisible();
  });

  it("Canceling another request does not clear the in-flight indicator for this tab's request", async () => {
    const entryLocal6: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.1.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "a".repeat(64),
      byte_length: 100,
    };
    const ofOtherExtension = operation({
      kind: "install",
      status: "preparing",
      extra: {
        catalog_id: CATALOG,
        publisher: "outra-equipe",
        name: "outra-extensao",
        installation_id: null,
      },
    });
    const dataLocal10 = list(ORG_A, {
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [entryLocal6],
        },
      ],
      operations: [ofOtherExtension],
    });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const route = String(input);
      if (route.includes("/api/v1/extensions/install")) return new Promise<Response>(() => {});
      if (route.endsWith("/cancel")) {
        return Promise.resolve(json({ data: { ...ofOtherExtension, status: "cancelled" } }));
      }
      return Promise.resolve(json({ data: dataLocal10 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    await user.click(await screen.findByTestId("extension-install-equipe-exemplo-rotina-comercial-1.1.0"));
    await user.click(
      screen.getByTestId("extension-install-confirm-equipe-exemplo-rotina-comercial-1.1.0"),
    );
    await user.click(screen.getByTestId(`extension-operation-cancel-${ofOtherExtension.id}`));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Preparation canceled. This request won't install the extension.",
      ),
    );
    const button = screen.getByTestId("extension-install-equipe-exemplo-rotina-comercial-1.1.0");
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent("Preparing…");
  });

  it("Another installation owner's request offers cancellation only, not resumption", async () => {
    const ofOther = operation({
      kind: "install",
      status: "preparing",
      extra: { catalog_id: CATALOG, actor_id: "00000000-0000-4000-8000-000000000099" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list(ORG_A, { operations: [ofOther] }) })));
    renderManager();

    expect(await screen.findByTestId(`extension-operation-other-actor-${ofOther.id}`)).toBeVisible();
    expect(screen.queryByTestId(`extension-operation-verify-${ofOther.id}`)).toBeNull();
    expect(screen.getByTestId(`extension-operation-cancel-${ofOther.id}`)).toBeEnabled();
  });

  it("A pending request states its type because update, undo and removal share a label", async () => {
    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, {
      ...RECEIPT,
      kind: "removal",
      label: "equipe-exemplo/rotina-comercial@1.1.0",
      targetKey: `removal:${INSTALLATION}:2`,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list() })));
    renderManager();

    expect(await screen.findByTestId(`extension-local-receipt-${RECEIPT.id}`)).toHaveTextContent(
      "Removal from installation · equipe-exemplo/rotina-comercial@1.1.0",
    );
  });

  it.each([
    ["revert", "Undo the last switch · "],
    ["update", "Update or version switch · "],
    ["install", "Installation · "],
  ] as const)("A pending %s request has its own title", async (kind, titleLocal) => {
    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, {
      ...RECEIPT,
      kind,
      targetKey: `${kind}:${INSTALLATION}:2`,
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list() })));
    renderManager();

    expect(await screen.findByTestId(`extension-local-receipt-${RECEIPT.id}`)).toHaveTextContent(
      `${titleLocal}${RECEIPT.label}`,
    );
  });

  it("Canceling a downgrade calls it a version switch, not an update", async () => {
    const preparingLocal7 = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "0.9.0", from_revision: 2, from_version: "1.0.0" },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list(ORG_A, { operations: [preparingLocal7] }) }))
      .mockResolvedValueOnce(json({ data: { ...preparingLocal7, status: "cancelled" } }))
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    const cancel = await screen.findByTestId(`extension-operation-cancel-${preparingLocal7.id}`);
    expect(cancel).toHaveTextContent("Cancel version switch");
    expect(screen.getByTestId(`extension-operation-verify-${preparingLocal7.id}`)).toHaveTextContent(
      "Check version switch",
    );
    await user.click(cancel);

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Version switch canceled. The installed version stays the same.",
      ),
    );
  });

  it.each([
    ["cancelada, para versão maior", "cancelled", "1.1.0", "Update canceled. The installed version stays the same."],
    ["já concluída, para versão maior", "completed", "1.1.0", "The update had already been completed; the receipt was updated."],
    ["já concluída, para versão menor", "completed", "0.9.0", "The version switch had already been completed; the receipt was updated."],
  ] as const)("Canceling an update %s uses the correct wording", async (_caseLocal3, status, destinationLocal, text) => {
    const preparingLocal8 = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: destinationLocal, from_revision: 2, from_version: "1.0.0" },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list(ORG_A, { operations: [preparingLocal8] }) }))
      .mockResolvedValueOnce(json({ data: { ...preparingLocal8, status } }))
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-operation-cancel-${preparingLocal8.id}`));

    const called = status === "cancelled" ? toast.success : toast.info;
    await waitFor(() => expect(called).toHaveBeenCalledWith(text));
  });

  it.each([
    ["já concluída", "completed", "The installation had already been completed; the receipt was updated."],
    ["que já havia falhado", "failed", "The preparation had already failed; the receipt was updated."],
  ] as const)("Canceling an installation %s states what happened without announcing cancellation", async (_caseLocal4, status, textLocal) => {
    const preparingLocal9 = operation({
      kind: "install",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "1.0.0" },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list(ORG_A, { operations: [preparingLocal9] }) }))
      .mockResolvedValueOnce(json({ data: { ...preparingLocal9, status } }))
      .mockResolvedValue(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByTestId(`extension-operation-cancel-${preparingLocal9.id}`));

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(textLocal));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("For nonadministrators of the organization, an incompatible reinstalled version also does not request reactivation", async () => {
    const dataLocal11 = list(ORG_A, {
      can_manage: false,
      can_install: false,
      installations: [
        installation({
          deactivated_by_removal_at: "2026-09-15T12:00:00.000Z",
          compatible: false,
          compatibility_reason: "This extension isn't compatible with the API available in this installation.",
          active_organizations: null,
        }),
      ],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: dataLocal11 })));
    renderManager();

    const notice = await screen.findByTestId(`extension-reactivate-${INSTALLATION}`);
    expect(notice).toHaveTextContent("The reinstalled version can't be activated; ask the installation owner for a compatible version.");
    expect(notice).not.toHaveTextContent("para ativar de novo");
  });

  it("An undo with no active organizations still shows the count", async () => {
    const receipt = operation({
      id: "00000000-0000-4000-8000-000000000055",
      kind: "revert",
      extra: { from_version: "1.1.0", to_version: "1.0.0", from_revision: 3, organizations_affected: 0 },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list(ORG_A, { operations: [receipt] }) })));
    renderManager();

    expect(
      await screen.findByText("equipe-exemplo/rotina-comercial 1.1.0 → 1.0.0 · no organization with it active"),
    ).toBeVisible();
  });

  it("Reinstallation with an incompatible version does not request reactivation", async () => {
    const dataLocal12 = list(ORG_A, {
      can_install: false,
      installations: [
        installation({
          deactivated_by_removal_at: "2026-09-15T12:00:00.000Z",
          compatible: false,
          compatibility_reason: "This extension isn't compatible with the API available in this installation.",
          active_organizations: null,
        }),
      ],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: dataLocal12 })));
    renderManager();

    const noticeLocal = await screen.findByTestId(`extension-reactivate-${INSTALLATION}`);
    expect(noticeLocal).toHaveTextContent("The reinstalled version can't be activated; ask the installation owner for a compatible version.");
    expect(noticeLocal).not.toHaveTextContent("Ative de novo");
  });

  it("The catalog dialog closes when another session changes the installation instead of confirming against new state", async () => {
    const entryLocal7: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.1.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "a".repeat(64),
      byte_length: 100,
    };
    const catalogsLocal = [
      {
        id: CATALOG,
        origin: "https://extensions.example/catalog.json",
        revision: 1,
        admitted_at: "2026-09-15T00:00:00.000Z",
        entries: [entryLocal7],
      },
    ];
    const before = list(ORG_A, { catalogs: catalogsLocal, installations: [installation({ installation_revision: 4 })] });
    const afterLocal = list(ORG_A, { catalogs: catalogsLocal, installations: [installation({ installation_revision: 5 })] });
    const brand = operation({ id: "00000000-0000-4000-8000-000000000077", kind: "catalog_admission" });
    const beforeWithBrand = { ...before, operations: [brand] };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: before }))
      .mockResolvedValueOnce(json({ data: beforeWithBrand }))
      .mockResolvedValue(json({ data: afterLocal }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    const identityLocal2 = "equipe-exemplo-rotina-comercial-1.1.0";
    await user.click(await screen.findByTestId(`extension-install-${identityLocal2}`));
    expect(await screen.findByTestId(`extension-install-dialog-${identityLocal2}`)).toBeVisible();

    fireEvent(window, new Event("focus"));
    expect(await screen.findByTestId(`extension-operation-${brand.id}`)).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByTestId(`extension-install-dialog-${identityLocal2}`)).toBeVisible();

    fireEvent(window, new Event("focus"));

    await waitFor(() => expect(screen.queryByTestId(`extension-install-dialog-${identityLocal2}`)).toBeNull());
    expect(fetchMock.mock.calls.every(([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") === "GET")).toBe(true);
  });

  it("The organization sees the removed extension and, after reinstallation, why it is disabled", async () => {
    const REMOVED = "00000000-0000-4000-8000-000000000031";
    const dataLocal13 = list(ORG_A, {
      can_install: false,
      installations: [
        installation({ id: REMOVED, removed_at: "2026-09-16T12:00:00.000Z", active_organizations: null }),
        installation({ deactivated_by_removal_at: "2026-09-15T12:00:00.000Z", active_organizations: null }),
      ],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: dataLocal13 })));
    renderManager();

    const removedLocal = await screen.findByTestId(`extension-installed-${REMOVED}`);
    expect(removedLocal).toHaveTextContent("Removed");
    expect(screen.getByTestId(`extension-removed-${REMOVED}`)).toHaveTextContent(
      /The installation owner removed this extension on 9\/16\/2026\. The guides left all organizations; this organization's configuration stayed saved\./,
    );
    expect(screen.queryByTestId(`extension-save-${REMOVED}`)).toBeNull();
    expect(screen.getByTestId(`extension-reactivate-${INSTALLATION}`)).toHaveTextContent(
      /It was active until it was removed from the installation on 9\/15\/2026\. Activate it again to show the guides once more\./,
    );
  });

  it("The catalog offers to update the installed identity and the request carries the displayed revision", async () => {
    const entryLocal8: CatalogEntry = {
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.1.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      display: { ...DISPLAY },
      permissions: ["navigation.tasks"],
      sha256: "a".repeat(64),
      byte_length: 100,
    };
    const dataLocal14 = list(ORG_A, {
      catalogs: [
        {
          id: CATALOG,
          origin: "https://extensions.example/catalog.json",
          revision: 1,
          admitted_at: "2026-09-15T00:00:00.000Z",
          entries: [entryLocal8],
        },
      ],
      installations: [installation({ installation_revision: 4, active_organizations: 1 })],
    });
    let bodyLocal4: unknown = null;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: dataLocal14 }))
      .mockImplementationOnce((_input: RequestInfo | URL, init?: RequestInit) => {
        bodyLocal4 = JSON.parse(String(init?.body));
        const id = new Headers(init?.headers).get("Idempotency-Key")!;
        return Promise.resolve(
          json({
            data: operation({
              id,
              kind: "update",
              extra: { from_version: "1.0.0", to_version: "1.1.0", from_revision: 4, organizations_affected: 1 },
            }),
          }),
        );
      })
      .mockResolvedValue(json({ data: dataLocal14 }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    renderManager();

    await user.click(await screen.findByRole("tab", { name: "Catalog" }));
    const identityLocal3 = "equipe-exemplo-rotina-comercial-1.1.0";
    const buttonLocal = await screen.findByTestId(`extension-install-${identityLocal3}`);
    expect(buttonLocal).toHaveTextContent("Update to 1.1.0");
    await user.click(buttonLocal);
    expect(await screen.findByTestId(`extension-install-dialog-${identityLocal3}`)).toHaveTextContent(
      "1 organization has this extension active and will keep it active, with today's configuration.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId(`extension-install-confirm-${identityLocal3}`));

    await waitFor(() =>
      expect(bodyLocal4).toEqual({
        catalog_id: CATALOG,
        publisher: "equipe-exemplo",
        name: "rotina-comercial",
        version: "1.1.0",
        expected_installation_revision: 4,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Extension updated. The organizations that were using it keep it active.",
      ),
    );
  });

  it("Synchronizes a receipt created by another tab", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: list() })));
    renderManager();
    await screen.findByTestId(`extension-installed-${INSTALLATION}`);

    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, RECEIPT);
    const key = window.localStorage.key(0);
    fireEvent(window, new StorageEvent("storage", { key }));

    expect(await screen.findByTestId(`extension-local-receipt-${RECEIPT.id}`)).toBeVisible();
  });

  it("Removes a receipt only on canonical 404", async () => {
    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, RECEIPT);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(
        json(
          {
            error: {
              code: "extension_operation_not_found",
              message: "Request not found. Check the installation history.",
            },
          },
          404,
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    renderManager();

    await userEvent.click(await screen.findByText("Check receipt"));

    await waitFor(() => expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([]));
  });

  it("Removes a confirmed receipt even outside the list window", async () => {
    persistPendingReceipt(window.localStorage, ACTOR, ORG_A, RECEIPT);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ data: list() }))
      .mockResolvedValueOnce(json({ data: operation() }))
      .mockResolvedValueOnce(json({ data: list() }));
    vi.stubGlobal("fetch", fetchMock);
    renderManager();

    await userEvent.click(await screen.findByText("Check receipt"));

    await waitFor(() => expect(readPendingReceipts(window.localStorage, ACTOR, ORG_A)).toEqual([]));
  });

  it("With the tab HIDDEN, ongoing preparation does not reload every 3 s; visible tabs resume reloading", async () => {
    const preparingLocal10 = operation({
      kind: "update",
      status: "preparing",
      extra: { catalog_id: CATALOG, version: "1.1.0", from_revision: 1, from_version: "1.0.0" },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValue(json({ data: list(ORG_A, { operations: [preparingLocal10] }) }));
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    renderManager();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId(`extension-operation-verify-${preparingLocal10.id}`)).toBeInTheDocument();

    const readings = () =>
      fetchMock.mock.calls.filter(([url]) => String(url) === "/api/v1/extensions").length;
    const beforeLocal = readings();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(readings()).toBeGreaterThan(beforeLocal);

    await act(async () => setVisibility("hidden"));
    const withTabHidden = readings();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(readings(), "a aba oculta voltou a refazer a página").toBe(withTabHidden);

    await act(async () => setVisibility("visible"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(readings()).toBeGreaterThan(withTabHidden);
  });
});
