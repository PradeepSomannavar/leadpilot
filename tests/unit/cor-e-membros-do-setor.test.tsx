import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("sonner", () => ({
  toast: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

import { apiClient } from "@/lib/api/client";
import { chooseForeground } from "@/lib/branding/contraste";
import { SectorsClient } from "@/app/app/team/_components/SectorsClient";

const SETOR_SALES = "11111111-1111-4111-8111-111111111111";
const SETOR_SUPPORT = "22222222-2222-4222-8222-222222222222";
const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRUNO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const COLOR_SALES = "#3e63dd";

interface SetorTest {
  id: string;
  name: string;
  description: string | null;
  color: string | null;
  created_at: string;
  updated_at: string;
  member_count: number;
  member_user_ids: string[];
  schedule: { timezone?: string; windows: [] };
}

let sectors: SetorTest[];
let attendants: Array<{
  user_id: string;
  name: string | null;
  email: string | null;
  role: string | null;
  sector_ids: string[];
}>;

function buildSectors(): SetorTest[] {
  return [
    {
      id: SETOR_SALES,
      name: "Comercial",
      description: null,
      color: COLOR_SALES,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      member_count: 1,
      member_user_ids: [ANA],
      schedule: { windows: [] },
    },
    {
      id: SETOR_SUPPORT,
      name: "Suporte",
      description: null,

      color: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      member_count: 1,
      member_user_ids: [BRUNO],
      schedule: { windows: [] },
    },
  ];
}

function buildAttendants() {
  return [
    { user_id: ANA, name: "Ana", email: "ana@example.com", role: "agent", sector_ids: [SETOR_SALES] },
    { user_id: BRUNO, name: "Bruno", email: "bruno@example.com", role: "agent", sector_ids: [SETOR_SUPPORT] },
  ];
}

function renderClient(props: Partial<{ canManage: boolean; setoresLigado: boolean }> = {}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <SectorsClient
        canManage={props.canManage ?? true}
        {...(props.setoresLigado === undefined ? {} : { setoresLigado: props.setoresLigado })}
      />
    </QueryClientProvider>,
  );
}


function toRgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}


async function cardSetor(name: string): Promise<HTMLElement> {
  const cards = await screen.findAllByTestId("setor");
  const card = cards.find((c) => c.textContent?.includes(name));
  if (!card) throw new Error(`card do setor ${name} não apareceu`);
  return card;
}

beforeEach(() => {
  vi.clearAllMocks();
  sectors = buildSectors();
  attendants = buildAttendants();

  vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
    if (url === "/api/v1/attendants/sectors") return { data: sectors };
    if (url === "/api/v1/attendants/availability") return { data: attendants };
    throw new Error(`GET inesperado no teste: ${url}`);
  });


  vi.mocked(apiClient.put).mockImplementation(
    async (url: string, body: unknown) => {
      const userId = url.replace("/api/v1/attendants/sector/", "");
      const { sector_ids } = body as { sector_ids: string[] };
      attendants = attendants.map((a) => (a.user_id === userId ? { ...a, sector_ids } : a));
      return { data: { user_id: userId, sector_ids } };
    },
  );
  vi.mocked(apiClient.patch).mockResolvedValue({ data: sectors[0] });
});

describe("#3876 F3 — color of the queue on the card", () => {
  it("(c) sector WITH color gets a painted chip and the front of the ruler; sector WITHOUT color remains as it was", async () => {
    renderClient();

    const sales = await cardSetor("Comercial");
    const chip = within(sales).getByTestId("cor-do-setor");
    expect(chip.style.backgroundColor).toBe(toRgb(COLOR_SALES));

    expect(chip.style.color).toBe(toRgb(chooseForeground(COLOR_SALES)));


    const support = await cardSetor("Suporte");
    expect(within(support).queryByTestId("cor-do-setor")).toBeNull();
  });

  it("edit the sector saves the color by PATCH (measured palette + 'no color')", async () => {
    const user = userEvent.setup();
    renderClient();

    const support = await cardSetor("Suporte");
    await user.click(within(support).getByLabelText("Edit sector Suporte"));


    await user.click(await screen.findByLabelText("Purple"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(`/api/v1/attendants/sectors/${SETOR_SUPPORT}`, {
        name: "Suporte",
        description: null,
        color: "#ab4aba",
      }),
    );
  });

  it("'No color' when editing sends null — deleting the color is a choice, not a silence", async () => {
    const user = userEvent.setup();
    renderClient();

    const sales = await cardSetor("Comercial");
    await user.click(within(sales).getByLabelText("Edit sector Comercial"));
    await user.click(await screen.findByRole("button", { name: "No color" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(apiClient.patch).toHaveBeenCalledWith(`/api/v1/attendants/sectors/${SETOR_SALES}`, {
        name: "Comercial",
        description: null,
        color: null,
      }),
    );
  });
});

describe("#3876 F3 — members inside the card", () => {
  it("lists who is in the queue, and the EMPTY card tells you what it is", async () => {
    renderClient();

    const sales = await cardSetor("Comercial");
    const members = within(sales).getByTestId("membros-do-setor");
    expect(within(members).getByText("Ana")).toBeInTheDocument();
    expect(within(members).queryByText("Bruno")).toBeNull();
  });

  it("(d) remove calls the PUT with the list of the person WITHOUT that sector, and the screen updates", async () => {
    const user = userEvent.setup();
    renderClient();

    const sales = await cardSetor("Comercial");
    await user.click(within(sales).getByLabelText("Remove from department Ana"));

    await waitFor(() =>
      expect(apiClient.put).toHaveBeenCalledWith(`/api/v1/attendants/sector/${ANA}`, {
        sector_ids: [],
      }),
    );


    await waitFor(() =>
      expect(within(within(sales).getByTestId("membros-do-setor")).queryByText("Ana")).toBeNull(),
    );
  });

  it("(d) '+Add person' sends the FULL list (the person's other queues continue)", async () => {
    const user = userEvent.setup();
    renderClient();

    const support = await cardSetor("Suporte");
    await user.selectOptions(within(support).getByLabelText("Add person to department"), ANA);



    await waitFor(() =>
      expect(apiClient.put).toHaveBeenCalledWith(`/api/v1/attendants/sector/${ANA}`, {
        sector_ids: [SETOR_SALES, SETOR_SUPPORT],
      }),
    );
    await waitFor(() =>
      expect(within(within(support).getByTestId("membros-do-setor")).getByText("Ana")).toBeInTheDocument(),
    );
  });
});

describe("#3879 — two actions in a row on the same person do not undo", () => {
  it("with PUT and refetch insured, the second action starts from the new state", async () => {
    const user = userEvent.setup();
    let releasePut!: () => void;
    const putsSent: string[][] = [];
    vi.mocked(apiClient.put).mockImplementation(async (url: string, body: unknown) => {
      const userId = url.replace("/api/v1/attendants/sector/", "");
      const { sector_ids } = body as { sector_ids: string[] };
      putsSent.push(sector_ids);
      if (putsSent.length === 1) await new Promise<void>((r) => (releasePut = r));
      return { data: { user_id: userId, sector_ids } };
    });
    let readingsDoRoster = 0;
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url === "/api/v1/attendants/sectors") return { data: sectors };
      if (url === "/api/v1/attendants/availability") {
        readingsDoRoster += 1;

        if (readingsDoRoster > 1) return new Promise(() => {});
        return { data: attendants };
      }
      throw new Error(`GET inesperado no teste: ${url}`);
    });
    renderClient();

    const support = await cardSetor("Suporte");
    const sales = await cardSetor("Comercial");
    await user.selectOptions(within(support).getByLabelText("Add person to department"), ANA);


    await waitFor(() => expect(putsSent).toHaveLength(1));
    expect(within(sales).getByLabelText("Remove from department Ana")).toBeDisabled();


    releasePut();
    await waitFor(() =>
      expect(within(sales).getByLabelText("Remove from department Ana")).toBeEnabled(),
    );
    await user.click(within(sales).getByLabelText("Remove from department Ana"));

    await waitFor(() => expect(putsSent).toHaveLength(2));
    expect(putsSent[1]).toEqual([SETOR_SUPPORT]);
  });
});

describe("#3876 F3 — module off", () => {
  it("(e) nothing new appears and the screen doesn't even ask for sectors", async () => {
    renderClient({ setoresLigado: false });

    await waitFor(() => expect(apiClient.get).not.toHaveBeenCalled());
    expect(screen.queryByTestId("lista-de-setores")).toBeNull();
    expect(screen.queryByTestId("setor")).toBeNull();
    expect(screen.queryByTestId("membros-do-setor")).toBeNull();
    expect(screen.queryByTestId("cor-do-setor")).toBeNull();
  });
});
