import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { NextRequest } from "next/server";
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),

  papel: { organizacao: "", usuario: "", podeCompartilhado: false },

  linhas: [] as Row[],
  capturado: { onDragEnd: null as ((r: unknown) => void) | null },
  put: vi.fn(),

  listaDaTela: [] as MessageTemplate[],
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => database() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { put: h.put, get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));


vi.mock("@/hooks/inbox/useMessageTemplates", async () => {
  const real = await vi.importActual<typeof import("@/hooks/inbox/useMessageTemplates")>(
    "@/hooks/inbox/useMessageTemplates",
  );
  return {
    ...real,
    useMessageTemplates: () => ({ data: h.listaDaTela, isLoading: false }),

    useGruposDeRespostas: () => ({ data: [] }),
  };
});
vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({
    onDragEnd,
    children,
  }: {
    onDragEnd: (r: unknown) => void;
    children: ReactNode;
  }) => {
    h.capturado.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: { children: (p: Record<string, unknown>) => ReactNode }) =>
    children({ innerRef: () => {}, droppableProps: {}, placeholder: null }),
  Draggable: ({
    children,
  }: {
    children: (p: Record<string, unknown>, s: Record<string, unknown>) => ReactNode;
  }) => children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));

import { GET, POST } from "@/app/api/v1/message-templates/route";
import { PATCH } from "@/app/api/v1/message-templates/[id]/route";
import { PUT } from "@/app/api/v1/message-templates/[id]/ordem/route";
import { TemplateMenu } from "@/components/inbox/composer/TemplateMenu";
import { TemplatesClient } from "@/app/app/templates/_components/TemplatesClient";
import type { MessageTemplate } from "@/hooks/inbox/useMessageTemplates";

const ORG = "b7c30000-0000-4000-8000-000000000001";
const OTHER_ORG = "b7c30000-0000-4000-8000-0000000000ff";
const USER = "b7c30000-0000-4000-8000-000000000002";

interface Row {
  id: string;
  organization_id: string;
  owner_user_id: string | null;
  title: string;
  body: string;
  shortcut: string | null;
  midias: unknown[];
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
  ordem: number;
}

function row(id: string, order: number, extra: Partial<Row> = {}): Row {
  return {
    id,
    organization_id: ORG,
    owner_user_id: USER,
    title: `Título ${id}`,
    body: `Corpo ${id}`,
    shortcut: `s${id}`,
    midias: [],
    created_by_user_id: USER,
    created_at: "2026-10-01T00:00:00.000Z",
    updated_at: "2026-10-01T00:00:00.000Z",
    ordem: order,
    ...extra,
  };
}

function database() {
  const visible = (l: Row) =>
    l.organization_id === h.papel.organizacao &&
    (l.owner_user_id === null || l.owner_user_id === h.papel.usuario);

  const escrevivel = (l: Row) =>
    l.organization_id === h.papel.organizacao &&
    (l.owner_user_id === h.papel.usuario ||
      (l.owner_user_id === null && h.papel.podeCompartilhado));

  function query() {
    const filters: Array<[string, unknown]> = [];
    const order: Array<[string, boolean]> = [];
    let patch: Record<string, unknown> | null = null;
    let newValue: Record<string, unknown> | null = null;
    let columnsOfReturns = "id";
    let ceiling = Number.POSITIVE_INFINITY;

    const match = (base: Row[]) =>
      base.filter((l) => filters.every(([column, value]) => column === "midias"
        ? isDeepStrictEqual(l.midias, JSON.parse(String(value)))
        : l[column as keyof Row] === value));


    const run = (): Array<Record<string, unknown>> => {
      if (newValue) {
        const created = row(`n${h.linhas.length + 1}`, 0, {
          updated_at: new Date().toISOString(),
          ...(newValue as Partial<Row>),
        });
        if (!escrevivel(created)) return [];
        h.linhas.push(created);
        return [only(created, columnsOfReturns)];
      }
      if (patch) {
        const alvos = match(h.linhas).filter(escrevivel);
        for (const target of alvos) Object.assign(target, patch);
        return alvos.map((l) => only(l, columnsOfReturns));
      }
      const list = match(h.linhas.filter(visible));
      list.sort((a, b) => {
        for (const [column, ascendente] of order) {
          const x = a[column as keyof Row] as never;
          const y = b[column as keyof Row] as never;
          if (x === y) continue;
          return ascendente ? (x < y ? -1 : 1) : x < y ? 1 : -1;
        }
        return 0;
      });
      return list.slice(0, ceiling).map((l) => only(l, columnsOfReturns));
    };

    const builder = {
      select: (columns?: string) => {
        if (columns) columnsOfReturns = columns;
        return builder;
      },
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      update: (values: Record<string, unknown>) => {
        patch = values;
        return builder;
      },
      insert: (values: Record<string, unknown>) => {
        newValue = values;
        return builder;
      },
      order: (column: string, options?: { ascending?: boolean }) => {
        order.push([column, options?.ascending ?? true]);
        return builder;
      },
      limit: (n: number) => {
        ceiling = n;
        return builder;
      },
      maybeSingle: async () => {
        const rows = run();
        return { data: rows[0] ?? null, error: null, count: rows.length };
      },
      single: async () => {
        const first = run()[0];
        return first
          ? { data: first, error: null }
          : { data: null, error: { code: "PGRST116", message: "no rows" } };
      },
      then: (toResolve?: ((v: unknown) => unknown) | null) =>
        Promise.resolve({ data: run(), error: null }).then(toResolve ?? ((v) => v)),
    };
    return builder;
  }

  return { from: (table: string) => query() };
}


function only(l: Row, columns: string): Record<string, unknown> {
  if (columns.trim() === "id") return { id: l.id };
  const requests = columns.split(",").map((c) => c.trim());
  const output: Record<string, unknown> = {};
  for (const column of requests) output[column] = l[column as keyof Row];
  return output;
}

function request(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/message-templates/x/ordem`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const parameters = (id: string) => ({ params: Promise.resolve({ id }) });


async function listLocal(): Promise<MessageTemplate[]> {
  const answer = await GET(new NextRequest("http://localhost/api/v1/message-templates"));
  const body = (await answer.json()) as { data: MessageTemplate[] };
  return body.data;
}

beforeEach(() => {
  vi.resetAllMocks();
  h.papel = { organizacao: ORG, usuario: USER, podeCompartilhado: true };
  h.capturado.onDragEnd = null;
  h.guard.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt" },
    org: { orgId: ORG, role: "manager" },
  });
  h.apoio.mockResolvedValue(null);
});

describe("the list comes out in the operator's order, not in the editing order", () => {
  it("(1) reorder saves the sequence: the listing returns the chosen order", async () => {
    h.linhas = [
      row("a", 1000, { updated_at: "2026-10-01T10:00:00.000Z" }),
      row("b", 2000, { updated_at: "2026-10-01T11:00:00.000Z" }),
      row("c", 3000, { updated_at: "2026-10-01T12:00:00.000Z" }),
    ];
    expect((await listLocal()).map((t) => t.id)).toEqual(["a", "b", "c"]);


    const answer = await PUT(request({ depois_de: "c" }), parameters("a"));
    expect(answer.status).toBe(200);

    expect((await listLocal()).map((t) => t.id)).toEqual(["b", "c", "a"]);


    expect(h.linhas.find((l) => l.id === "c")!.updated_at).toBe("2026-10-01T12:00:00.000Z");
  });

  it("(2) reloading the screen maintains the sequence (the second listing is the same)", async () => {
    h.linhas = [row("a", 1000), row("b", 2000), row("c", 3000)];
    await PUT(request({ depois_de: null }), parameters("c"));



    const first = (await listLocal()).map((t) => t.id);
    const second = (await listLocal()).map((t) => t.id);
    expect(first).toEqual(["c", "a", "b"]);
    expect(second).toEqual(["c", "a", "b"]);
  });

  it("(3) the Inbox slash-menu lists in the defined order", async () => {
    h.linhas = [row("a", 1000), row("b", 2000), row("c", 3000)];
    await PUT(request({ depois_de: null }), parameters("c"));



    const templates = await listLocal();
    render(
      <TemplateMenu open query="" templates={templates} onPick={() => {}} onClose={() => {}} />,
    );

    const titles = screen
      .getAllByRole("button")
      .map((button) => button.querySelector("span")?.textContent ?? "")
      .filter((text) => text.startsWith("Título "));
    expect(titles).toEqual(["Título c", "Título a", "Título b"]);
  });

  it("(4) reordering does not change content: title, body, shortcut and media intact", async () => {
    const withMedia = row("a", 1000, {
      midias: [{ storage_path: `${ORG}/templates/a/x.png`, media_mime: "image/png", media_size_bytes: 10 }],
    });
    h.linhas = [withMedia, row("b", 2000)];
    const before = structuredClone(withMedia);

    await PUT(request({ depois_de: "b" }), parameters("a"));

    const after = h.linhas.find((l) => l.id === "a")!;
    expect(after).toMatchObject({
      title: before.title,
      body: before.body,
      shortcut: before.shortcut,
      midias: before.midias,
      updated_at: before.updated_at,
    });
    expect(after.ordem).not.toBe(before.ordem);
  });

  it("(5) neighbor refusal of ANOTHER organization (the rule of ownership of the media)", async () => {
    h.linhas = [row("a", 1000), row("alheia", 2000, { organization_id: OTHER_ORG })];

    const answer = await PUT(request({ depois_de: "alheia" }), parameters("a"));

    expect(answer.status).toBe(422);
    expect((await answer.json()).error.code).toBe("validation_failed");

    expect(h.linhas.find((l) => l.id === "a")!.ordem).toBe(1000);
  });

  it("(5b) refuses to reorder answer that this paper does not see", async () => {
    h.papel = { organizacao: ORG, usuario: USER, podeCompartilhado: false };
    h.linhas = [row("a", 1000), row("de-outro", 2000, { owner_user_id: "outro-usuario" })];

    const answer = await PUT(request({ depois_de: null }), parameters("de-outro"));

    expect(answer.status).toBe(404);
  });
});

describe("the writing that RLS refuses does not become successful", () => {

  function howAgent() {
    h.papel = { organizacao: ORG, usuario: USER, podeCompartilhado: false };
    h.guard.mockResolvedValue({
      ok: true,
      user: { id: USER, idioma: "pt" },
      org: { orgId: ORG, role: "agent" },
    });
  }


  const tied = () => [
    row("p1", 0, { updated_at: "2026-10-01T12:00:00.000Z" }),
    row("s", 0, { owner_user_id: null, updated_at: "2026-10-01T11:00:00.000Z" }),
    row("p2", 0, { updated_at: "2026-10-01T10:00:00.000Z" }),
  ];
  const orders = () => Object.fromEntries(h.linhas.map((l) => [l.id, l.ordem]));

  it("(P1) agent moving SHARED response: 403, without audit and with the order intact", async () => {
    howAgent();
    h.linhas = [row("a", 1000), row("s", 2000, { owner_user_id: null })];

    const answer = await PUT(request({ depois_de: null }), parameters("s"));

    expect(answer.status).toBe(403);
    expect((await answer.json()).error.code).toBe("forbidden");
    expect(h.audit).not.toHaveBeenCalled();
    expect(orders()).toEqual({ a: 1000, s: 2000 });
  });

  it("(P2, control) admin with a tie renumbers the ENTIRE list in the requested order", async () => {
    h.linhas = tied();


    const answer = await PUT(request({ depois_de: "p1" }), parameters("p2"));

    expect(answer.status).toBe(200);
    expect(orders()).toEqual({ p1: 1000, p2: 2000, s: 3000 });
    expect((await listLocal()).map((t) => t.id)).toEqual(["p1", "p2", "s"]);
  });

  it("(P2) agent with shared in the list: 409 without ANY lines written", async () => {
    howAgent();
    h.linhas = tied();

    const answer = await PUT(request({ depois_de: "p1" }), parameters("p2"));

    expect(answer.status).toBe(409);
    expect(orders()).toEqual({ p1: 0, s: 0, p2: 0 });
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("the new answer is born at the top, without a tie", () => {
  afterEach(() => {
    vi.useRealTimers();
  });


  async function create(titulo: string): Promise<string> {
    const answer = await POST(
      new NextRequest("http://localhost/api/v1/message-templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: titulo, body: `Corpo ${titulo}` }),
      }),
    );
    expect(answer.status).toBe(201);
    return ((await answer.json()) as { data: { id: string } }).data.id;
  }

  it("(P3) creates D and then E, edits D: E continues above D", async () => {

    vi.useFakeTimers({ toFake: ["Date"] });
    h.linhas = [row("velha", 1000)];

    vi.setSystemTime(new Date("2026-10-22T10:00:00.000Z"));
    const d = await create("D");
    expect((await listLocal()).map((t) => t.id)).toEqual([d, "velha"]);

    vi.setSystemTime(new Date("2026-10-22T11:00:00.000Z"));
    const e = await create("AND");
    expect((await listLocal()).map((t) => t.id)).toEqual([e, d, "velha"]);


    vi.setSystemTime(new Date("2026-10-22T12:00:00.000Z"));
    const edited = await PATCH(
      new NextRequest(`http://localhost/api/v1/message-templates/${d}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Corpo novo" }),
      }),
      parameters(d),
    );
    expect(edited.status).toBe(200);

    expect((await listLocal()).map((t) => t.id)).toEqual([e, d, "velha"]);
  });
});

describe("screen drag", () => {
  const LIST: MessageTemplate[] = [
    { id: "1", title: "Um", body: "b1", shortcut: null, owner_user_id: USER },
    { id: "2", title: "Dois", body: "b2", shortcut: null, owner_user_id: USER },
    { id: "3", title: "Três", body: "b3", shortcut: null, owner_user_id: USER },
  ];


  function buildScreen(list: MessageTemplate[], canShare: boolean) {
    h.listaDaTela = list;
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <TemplatesClient canShare={canShare} currentUserId={USER} />
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    h.put.mockResolvedValue({ data: { id: "1" } });
  });

  it("(6) releasing in the first position sends `depois_de: null`", async () => {
    buildScreen(LIST, true);
    await waitFor(() => expect(h.capturado.onDragEnd).not.toBeNull());

    await act(async () => {
      h.capturado.onDragEnd?.({
        draggableId: "3",
        source: { droppableId: "respostas-rapidas", index: 2 },
        destination: { droppableId: "respostas-rapidas", index: 0 },
        reason: "DROP",
        type: "DEFAULT",
        mode: "FLUID",
      });
    });

    await waitFor(() =>
      expect(h.put).toHaveBeenCalledWith("/api/v1/message-templates/3/ordem", { depois_de: null }),
    );
  });

  it("(7) dropping in the middle sends the left NEIGHBOR, not the index", async () => {
    buildScreen(LIST, true);
    await waitFor(() => expect(h.capturado.onDragEnd).not.toBeNull());

    await act(async () => {
      h.capturado.onDragEnd?.({
        draggableId: "1",
        source: { droppableId: "respostas-rapidas", index: 0 },
        destination: { droppableId: "respostas-rapidas", index: 2 },
        reason: "DROP",
        type: "DEFAULT",
        mode: "FLUID",
      });
    });

    await waitFor(() =>
      expect(h.put).toHaveBeenCalledWith("/api/v1/message-templates/1/ordem", { depois_de: "3" }),
    );
  });

  it("(8) the drag handle only exists on what this role can reorder", () => {
    buildScreen(
      [
        LIST[0]!,
        { id: "9", title: "Da equipe", body: "b", shortcut: null, owner_user_id: null },
      ],
      false,
    );

    expect(screen.getAllByLabelText("Drag to reorder")).toHaveLength(1);
  });
});
