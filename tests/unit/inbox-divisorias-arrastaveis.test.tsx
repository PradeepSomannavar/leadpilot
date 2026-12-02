import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { ORG } = vi.hoisted(() => ({ ORG: "00000000-0000-4000-8000-0000000005aa" }));

const get = vi.fn(async (url?: string): Promise<unknown> => {
  const bruto = url ?? "";
  if (bruto.startsWith("/api/v1/conversations?")) return new Promise(() => {});
  if (bruto === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  return { data: [] };
});

vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => get(url) } }));
vi.mock("@/hooks/inbox/useConversationsRealtime", () => ({
  useConversationsRealtime: () => ({
    data: { pages: [{ data: [] }] },
    realtimeStatus: "ok",
    seguranca: { divergencias: 0 },
  }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: vi.fn().mockResolvedValue(undefined),
  createClient: () => ({
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "u-1", role: "admin" }, activeOrg: { orgId: ORG } }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: () => undefined }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/ConversationList", () => ({ ConversationList: () => null }));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({ InboxKeyboardShortcuts: () => null }));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";
import {
  CONVERSA_MINIMA,
  LIMITES_FICHA,
  LIMITES_LISTA,
  PASSO_TECLADO,
  chaveDaFaixa,
  faixaDaLargura,
  gravarLarguras,
  lerLarguras,
  moverPorSeta,
  resolverLarguras,
  type StorageLeve,
} from "@/lib/inbox/larguras-do-inbox";

const KEY_XL = "inbox:divisorias:xl";


function storageFalse(initial: Record<string, string> = {}): StorageLeve & {
  dados: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    dados: data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("the pure rule — limits, conversation floor and memory per track", () => {
  it("holds each column at its own limit, rounding whatever comes from the pointer", () => {

    expect(
      resolverLarguras({ lista: 900, ficha: 300, larguraContainer: 2000, temFicha: true }).lista,
    ).toBe(LIMITES_LISTA.max);
    expect(
      resolverLarguras({ lista: 300, ficha: 9999, larguraContainer: 2000, temFicha: true }).ficha,
    ).toBe(LIMITES_FICHA.max);

    expect(
      resolverLarguras({ lista: 12.7, ficha: 100, larguraContainer: 2000, temFicha: true }),
    ).toEqual({ lista: LIMITES_LISTA.min, ficha: LIMITES_FICHA.min });

    expect(
      resolverLarguras({ lista: Number.NaN, ficha: 300, larguraContainer: 2000, temFicha: true })
        .lista,
    ).toBe(LIMITES_LISTA.min);
  });

  it("the floor of conversation presses the ceiling of the columns and never their floor", () => {


    const apertado = resolverLarguras({
      lista: 520,
      ficha: 296,
      larguraContainer: 1040,
      temFicha: true,
    });
    expect(apertado).toEqual({ lista: 324, ficha: 296 });
    expect(1040 - apertado.lista - apertado.ficha).toBe(CONVERSA_MINIMA);


    const estreita = resolverLarguras({
      lista: 520,
      ficha: 300,
      larguraContainer: 700,
      temFicha: true,
    });
    expect(estreita.lista).toBe(LIMITES_LISTA.min);
    expect(estreita.ficha).toBe(LIMITES_FICHA.min);



    const miuda = resolverLarguras({
      lista: 520,
      ficha: 300,
      larguraContainer: 480,
      temFicha: false,
    });
    expect(miuda).toEqual({ lista: LIMITES_LISTA.min, ficha: 300 });
  });

  it("without grid measurement (width 0), only the proper limits are valid", () => {
    expect(
      resolverLarguras({ lista: 900, ficha: 100, larguraContainer: 0, temFicha: true }),
    ).toEqual({ lista: LIMITES_LISTA.max, ficha: LIMITES_FICHA.min });
  });

  it("with the panel retracted the list reaches MORE; open, today's ceiling does not change (#3046)", () => {
    const order = { lista: 900, ficha: 296, larguraContainer: 1040 };
    const open = resolverLarguras({ ...order, temFicha: true });
    const recolhido = resolverLarguras({ ...order, temFicha: false });



    expect(recolhido.lista).toBeGreaterThan(open.lista);
    expect(recolhido.lista).toBe(LIMITES_LISTA.max);



    expect(open).toEqual({ lista: 1040 - 296 - CONVERSA_MINIMA, ficha: 296 });
    expect(1040 - open.lista - open.ficha).toBe(CONVERSA_MINIMA);
  });

  it("writes and reads BY TRACK: notebook and large monitor do not fight for the same key", () => {
    const storage = storageFalse();
    gravarLarguras(storage, "md", { lista: 500, ficha: 300 });
    gravarLarguras(storage, "2xl", { lista: 340, ficha: 400 });

    expect(chaveDaFaixa("md")).toBe("inbox:divisorias:md");
    expect(lerLarguras(storage, "md")).toEqual({ lista: 500, ficha: 300 });
    expect(lerLarguras(storage, "2xl")).toEqual({ lista: 340, ficha: 400 });

    expect(lerLarguras(storage, "xl")).toBeNull();

    expect(storage.dados.size).toBe(2);
  });

  it("corrupt key, wrong type or out of limits will not enter without treatment", () => {
    expect(lerLarguras(storageFalse({ "inbox:divisorias:xl": "{quebrado" }), "xl")).toBeNull();
    expect(
      lerLarguras(storageFalse({ "inbox:divisorias:xl": '{"lista":"500","ficha":300}' }), "xl"),
    ).toBeNull();
    expect(
      lerLarguras(storageFalse({ "inbox:divisorias:xl": '{"lista":100,"ficha":50}' }), "xl"),
    ).toEqual({ lista: LIMITES_LISTA.min, ficha: LIMITES_FICHA.min });
    expect(lerLarguras(null, "xl")).toBeNull();
  });

  it("restore default erases track key", () => {
    const storage = storageFalse();
    gravarLarguras(storage, "xl", { lista: 400, ficha: 300 });
    expect(lerLarguras(storage, "xl")).not.toBeNull();

    gravarLarguras(storage, "xl", null);
    expect(lerLarguras(storage, "xl")).toBeNull();


    expect(() =>
      gravarLarguras(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error("quota");
          },
          removeItem: () => {},
        },
        "xl",
        { lista: 400, ficha: 300 },
      ),
    ).not.toThrow();
  });

  it("the arrow moves the divider in step and locks at the limits", () => {
    expect(moverPorSeta("lista", 300, "ArrowRight")).toBe(300 + PASSO_TECLADO);
    expect(moverPorSeta("lista", 300, "ArrowLeft")).toBe(300 - PASSO_TECLADO);
    expect(moverPorSeta("ficha", 300, "ArrowRight")).toBe(300 - PASSO_TECLADO);

    expect(moverPorSeta("lista", LIMITES_LISTA.max, "ArrowRight")).toBe(LIMITES_LISTA.max);
    expect(moverPorSeta("lista", LIMITES_LISTA.min, "ArrowLeft")).toBe(LIMITES_LISTA.min);
    expect(moverPorSeta("ficha", LIMITES_FICHA.max, "ArrowLeft")).toBe(LIMITES_FICHA.max);

    expect(moverPorSeta("lista", 300, "Enter")).toBeNull();
    expect(moverPorSeta("lista", 300, "ArrowUp")).toBeNull();
  });

  it("the track follows the Tailwind breakpoint and disappears below the md", () => {
    expect(faixaDaLargura(1600)?.id).toBe("2xl");
    expect(faixaDaLargura(1440)?.id).toBe("xl");
    expect(faixaDaLargura(1024)?.id).toBe("md");
    expect(faixaDaLargura(767)).toBeNull();
    expect(faixaDaLargura(0)).toBeNull();
    expect(faixaDaLargura(Number.NaN)).toBeNull();
  });
});




let widthGrid = 1040;

function windowIn(width: number): void {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
}

function build(props: { painelRecolhidoInicial?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout {...props} />
    </QueryClientProvider>,
  );
}

function grid(): HTMLElement {
  const main = handleNow(0);
  if (!main.parentElement) throw new Error("a grade não renderizou");
  return main.parentElement;
}


async function handle(index: number): Promise<HTMLElement> {
  const alvos = await screen.findAllByRole("separator");
  const target = alvos[index];
  if (!target) throw new Error(`a divisória ${index} não renderizou`);
  return target;
}


function handleNow(index: number): HTMLElement {
  const target = screen.getAllByRole("separator")[index];
  if (!target) throw new Error(`a divisória ${index} não renderizou`);
  return target;
}

describe("in layout — two draggable dividers (#2579)", () => {
  beforeAll(() => {
    Element.prototype.getBoundingClientRect = function (): DOMRect {
      return {
        width: widthGrid,
        left: 0,
        right: widthGrid,
        top: 0,
        bottom: 800,
        x: 0,
        y: 0,
        height: 800,
        toJSON: () => ({}),
      } as DOMRect;
    };
  });

  beforeEach(() => {
    window.localStorage.clear();
    widthGrid = 1040;
    windowIn(1440);
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
    window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
    window.history.replaceState(null, "", "/app/inbox");
  });

  it("On the cell phone, there is no divider", async () => {
    windowIn(500);
    build();

    expect(await screen.findByText("Select a conversation")).toBeInTheDocument();
    expect(screen.queryAllByRole("separator")).toEqual([]);
  });

  it("from the md there are two dividers with limit and range value in the aria", async () => {
    build();
    const list = await handle(0);
    const record = await handle(1);
    expect(list).toHaveAttribute("aria-orientation", "vertical");
    expect(list).toHaveAttribute("aria-valuenow", "272");
    expect(list).toHaveAttribute("aria-valuemin", "240");
    expect(list).toHaveAttribute("aria-valuemax", "520");
    expect(list).toHaveAttribute("tabindex", "0");
    expect(record).toHaveAttribute("aria-valuenow", "296");
    expect(record).toHaveAttribute("aria-valuemin", "260");
    expect(record).toHaveAttribute("aria-valuemax", "560");

    expect(grid().style.gridTemplateColumns).toBe("");
  });

  it("the arrow moves the divider, updates the value and writes to the right track", async () => {
    build();
    const list = await handle(0);
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(list).toHaveAttribute("aria-valuenow", String(272 + PASSO_TECLADO));
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(list).toHaveAttribute("aria-valuenow", String(272 + 2 * PASSO_TECLADO));

    fireEvent.keyDown(list, { key: "Enter" });
    expect(list).toHaveAttribute("aria-valuenow", String(272 + 2 * PASSO_TECLADO));

    expect(JSON.parse(window.localStorage.getItem(KEY_XL) ?? "null")).toEqual({
      lista: 272 + 2 * PASSO_TECLADO,
      ficha: 296,
    });
    expect(grid().style.gridTemplateColumns).toBe("304px minmax(0px, 1fr) 296px");
  });

  it("dragging catches on the edge and floor of the conversation, and persists in the pointerup", async () => {
    build();
    const list = await handle(0);

    fireEvent.pointerDown(list, { button: 0, pointerId: 1 });

    fireEvent.pointerMove(window, { clientX: 600 });
    expect(list).toHaveAttribute("aria-valuenow", String(1040 - 296 - CONVERSA_MINIMA));


    fireEvent.pointerMove(window, { clientX: 40 });
    expect(list).toHaveAttribute("aria-valuenow", String(LIMITES_LISTA.min));


    fireEvent.pointerMove(window, { clientX: 300 });
    expect(list).toHaveAttribute("aria-valuenow", "300");
    fireEvent.pointerUp(window);

    expect(JSON.parse(window.localStorage.getItem(KEY_XL) ?? "null")).toEqual({
      lista: 300,
      ficha: 296,
    });
  });

  it("Dragging the file from the right also holds - the conversation doesn't turn into a party room", async () => {
    build();
    const record = await handle(1);

    fireEvent.pointerDown(record, { button: 0, pointerId: 1 });

    fireEvent.pointerMove(window, { clientX: widthGrid - 600 });
    const now = Number(record.getAttribute("aria-valuenow"));
    expect(now).toBeLessThanOrEqual(LIMITES_FICHA.max);
    expect(now).toBeGreaterThanOrEqual(LIMITES_FICHA.min);
    expect(
      1040 - Number(handleNow(0).getAttribute("aria-valuenow")) - now,
    ).toBe(CONVERSA_MINIMA);
    fireEvent.pointerUp(window);

    expect(JSON.parse(window.localStorage.getItem(KEY_XL) ?? "null")).toEqual({
      lista: Number(handleNow(0).getAttribute("aria-valuenow")),
      ficha: now,
    });
  });

  it("Double clicking restores CSS default and erases track memory", async () => {
    build();
    const list = await handle(0);

    fireEvent.pointerDown(list, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 500 });
    fireEvent.pointerUp(window);
    expect(list).toHaveAttribute("aria-valuenow", "324");
    expect(window.localStorage.getItem(KEY_XL)).not.toBeNull();

    fireEvent.doubleClick(list);
    expect(list).toHaveAttribute("aria-valuenow", "272");
    expect(window.localStorage.getItem(KEY_XL)).toBeNull();
    expect(grid().style.gridTemplateColumns).toBe("");
  });

  it("the saved width of the strip returns when assembling, with the clamp already applied", async () => {
    window.localStorage.setItem(KEY_XL, JSON.stringify({ lista: 600, ficha: 296 }));
    build();
    const list = await handle(0);
    const record = await handle(1);

    expect(list).toHaveAttribute("aria-valuenow", String(1040 - 296 - CONVERSA_MINIMA));
    expect(record).toHaveAttribute("aria-valuenow", "296");
    expect(grid().style.gridTemplateColumns).toBe("324px minmax(0px, 1fr) 296px");
  });

  it("when the list divider is collected, it uses the space on the card; open, the ceiling is today's (#3046)", async () => {

    const recolhida = build({ painelRecolhidoInicial: true });
    const listRecolhida = await handle(0);
    expect(screen.queryAllByRole("separator")).toHaveLength(1);


    fireEvent.pointerDown(listRecolhida, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 900 });
    const maxRecolhido = Number(listRecolhida.getAttribute("aria-valuenow"));
    fireEvent.pointerUp(window);
    recolhida.unmount();
    window.localStorage.clear();

    build();
    const listOpen = await handle(0);
    fireEvent.pointerDown(listOpen, { button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 900 });
    const maxOpen = Number(listOpen.getAttribute("aria-valuenow"));
    fireEvent.pointerUp(window);



    expect(maxRecolhido).toBeGreaterThan(maxOpen);
    expect(maxRecolhido).toBe(LIMITES_LISTA.max);

    expect(maxOpen).toBe(1040 - 296 - CONVERSA_MINIMA);
  });

  it("large saved width is limited by the panel's CURRENT state ceiling (#3046)", async () => {

    window.localStorage.setItem(KEY_XL, JSON.stringify({ lista: 520, ficha: 296 }));

    const openLocal = build();


    expect(await handle(0)).toHaveAttribute("aria-valuenow", String(1040 - 296 - CONVERSA_MINIMA));
    openLocal.unmount();

    build({ painelRecolhidoInicial: true });

    expect(await handle(0)).toHaveAttribute("aria-valuenow", String(LIMITES_LISTA.max));
  });

  it("the wrong lane doesn't steal the width of the other: xl save doesn't change the md", async () => {
    window.localStorage.setItem(KEY_XL, JSON.stringify({ lista: 500, ficha: 400 }));
    windowIn(1024);
    build();
    const list = await handle(0);
    expect(list).toHaveAttribute("aria-valuenow", "300");
    expect(screen.getAllByRole("separator")).toHaveLength(1);
    expect(grid().style.gridTemplateColumns).toBe("");
  });

  it("right arrow on the plug handle moves the handle to the right (the plug shrinks)", async () => {
    build();
    const record = await handle(1);
    expect(record.style.right).toBe("296px");
    fireEvent.keyDown(record, { key: "ArrowRight" });
    expect(record).toHaveAttribute("aria-valuenow", String(296 - PASSO_TECLADO));
    expect(record.style.right).toBe(`${296 - PASSO_TECLADO}px`);
    fireEvent.keyDown(record, { key: "ArrowLeft" });
    expect(record.style.right).toBe("296px");
  });

  it("Locked browser storage doesn't crash Inbox", async () => {
    const original = Object.getOwnPropertyDescriptor(window, "localStorage");
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    try {
      build();
      expect(await screen.findByText("Select a conversation")).toBeInTheDocument();
      const list = await handle(0);
      fireEvent.keyDown(list, { key: "ArrowRight" });
      expect(list).toHaveAttribute("aria-valuenow", String(272 + PASSO_TECLADO));
      fireEvent.doubleClick(list);
      expect(list).toHaveAttribute("aria-valuenow", "272");
    } finally {
      if (original) Object.defineProperty(window, "localStorage", original);
    }
  });
});
