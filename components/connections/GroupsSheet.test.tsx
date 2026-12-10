import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GroupsSheet } from "./GroupsSheet";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
const response = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(status < 400 ? { data } : { error: data }), { status }),
  );

describe("Group sheet", () => {
  it("Lists groups with their individual states", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "Cliente A", enabled: true, enabledAt: "2026-09-23T00:00:00Z", presente: true },
        { chatId: "2@g.us", subject: "Família", enabled: false, enabledAt: null, presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    expect(await screen.findByText("Cliente A")).toBeInTheDocument();
    expect(screen.getByText("Família")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Cliente A/ })).toBeChecked();
    expect(screen.getByRole("switch", { name: /Família/ })).not.toBeChecked();
  });

  it("Enabling the first group warns about volume before sending", async () => {
    fetchMock.mockReturnValueOnce(
      response([{ chatId: "2@g.us", subject: "Família", enabled: false, enabledAt: null, presente: true }]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("switch", { name: /Família/ }));
    expect(await screen.findByText(/From now on, this number's WhatsApp will send messages from every group to the system\./i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("WhatsApp failure keeps the switch off and shows the error", async () => {
    fetchMock
      .mockReturnValueOnce(
        response([
          { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
          { chatId: "2@g.us", subject: "B", enabled: true, enabledAt: "x", presente: true },
        ]),
      )
      .mockReturnValueOnce(response({ code: "filtro_nao_confirmado", message: "x" }, 502));
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    const key = await screen.findByRole("switch", { name: /^A$/ });
    fireEvent.click(key);
    await waitFor(() => expect(screen.getByText(/WhatsApp didn't confirm the change/i)).toBeInTheDocument());
    expect(key).not.toBeChecked();
  });

  it("A group the number no longer belongs to appears with a notice to disable it", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "3@g.us", subject: "Grupo Antigo", enabled: true, enabledAt: "x", presente: false },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    expect(await screen.findByText("Grupo Antigo")).toBeInTheDocument();
    expect(screen.getByText(/The number left this group\./i)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /Grupo Antigo/ })).toBeChecked();
  });

  it("The list scrolls within its own container, not the whole sheet", async () => {
    fetchMock.mockReturnValueOnce(
      response([{ chatId: "1@g.us", subject: "Cliente A", enabled: true, enabledAt: "x", presente: true }]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    const item = await screen.findByText("Cliente A");
    const container = item.closest("ul")?.parentElement;
    expect(container).not.toBeNull();
    expect(container).toHaveClass("overflow-y-auto");
  });

  it("Search filters the list by subject, ignoring case and accents", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "Grupo São Paulo", enabled: false, enabledAt: null, presente: true },
        { chatId: "2@g.us", subject: "Família", enabled: false, enabledAt: null, presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("Grupo São Paulo");
    const field = screen.getByPlaceholderText("Search group");
    fireEvent.change(field, { target: { value: "grupo sao" } });
    expect(screen.getByText("Grupo São Paulo")).toBeInTheDocument();
    expect(screen.queryByText("Família")).not.toBeInTheDocument();
  });

  it("Search without matches shows the no-groups-found message", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "Cliente A", enabled: false, enabledAt: null, presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("Cliente A");
    fireEvent.change(screen.getByPlaceholderText("Search group"), {
      target: { value: "não existe" },
    });
    expect(await screen.findByText("No group found")).toBeInTheDocument();
  });

  it("Shows the count of enabled groups", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true },
        { chatId: "2@g.us", subject: "B", enabled: false, enabledAt: null, presente: true },
        { chatId: "3@g.us", subject: "C", enabled: true, enabledAt: "x", presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    expect(await screen.findByText("2 of 3 enabled")).toBeInTheDocument();
  });

  it("Disable all stays hidden when no groups are enabled", async () => {
    fetchMock.mockReturnValueOnce(
      response([{ chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true }]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    expect(screen.queryByRole("button", { name: "Turn off all" })).not.toBeInTheDocument();
  });

  it("Disable all confirms and sends one PUT per group sequentially", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true },
        { chatId: "2@g.us", subject: "B", enabled: true, enabledAt: "x", presente: true },
        { chatId: "3@g.us", subject: "C", enabled: false, enabledAt: null, presente: true },
      ]),
    );

    const order: string[] = [];
    const state: { resolver: (() => void) | null } = { resolver: null };
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { group_chat_id: string };
        return new Promise((resolve) => {
          state.resolver = () => {
            order.push(body.group_chat_id);
            resolve(new Response(JSON.stringify({ data: {} }), { status: 200 }));
          };
        });
      }
      return response([]);
    });

    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");

    fireEvent.click(screen.getByRole("button", { name: "Turn off all" }));
    expect(
      await screen.findByText(/All enabled groups for this number will stop appearing in the chat, and the number will stop receiving group messages\./i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn off all anyway" }));

    await waitFor(() => expect(state.resolver).not.toBeNull());
    const firstResolution = state.resolver;
    expect(order).toEqual([]);

    firstResolution?.();
    await waitFor(() => expect(order).toEqual(["1@g.us"]));

    await waitFor(() => expect(state.resolver).not.toBe(firstResolution));
    fetchMock.mockReturnValueOnce(response([]));
    state.resolver?.();
    await waitFor(() => expect(order).toEqual(["1@g.us", "2@g.us"]));
  });

  it("Enable all stays hidden when no visible group is disabled", async () => {
    fetchMock.mockReturnValueOnce(
      response([{ chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true }]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    expect(screen.queryByRole("button", { name: "Turn on all" })).not.toBeInTheDocument();
  });

  it("The label changes to enable the filtered N groups when search is active", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "Cliente A", enabled: false, enabledAt: null, presente: true },
        { chatId: "2@g.us", subject: "Família", enabled: false, enabledAt: null, presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("Cliente A");
    expect(screen.getByRole("button", { name: "Turn on all" })).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Search group"), {
      target: { value: "cliente" },
    });
    expect(screen.queryByRole("button", { name: "Turn on all" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn on the 1 in the filter" })).toBeInTheDocument();
  });

  it("Enable all affects only visible disabled groups — enabled and filtered-out groups are excluded", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "Cliente A", enabled: false, enabledAt: null, presente: true },
        { chatId: "2@g.us", subject: "Cliente B", enabled: true, enabledAt: "x", presente: true },
        { chatId: "3@g.us", subject: "Família", enabled: false, enabledAt: null, presente: true },
      ]),
    );
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return response({});
      return response([
        { chatId: "1@g.us", subject: "Cliente A", enabled: true, enabledAt: "x", presente: true },
        { chatId: "2@g.us", subject: "Cliente B", enabled: true, enabledAt: "x", presente: true },
        { chatId: "3@g.us", subject: "Família", enabled: false, enabledAt: null, presente: true },
      ]);
    });

    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("Cliente A");
    fireEvent.change(screen.getByPlaceholderText("Search group"), {
      target: { value: "cliente" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Turn on the 1 in the filter" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn on all anyway" }));

    await waitFor(() => expect(screen.getByText("2 of 3 enabled")).toBeInTheDocument());

    const putsOfEnable = fetchMock.mock.calls.filter(
      (call: unknown[]) => (call[1] as RequestInit | undefined)?.method === "PUT",
    );
    expect(putsOfEnable).toHaveLength(1);
    const bodyLocal = JSON.parse(
      String((putsOfEnable[0]?.[1] as RequestInit | undefined)?.body),
    ) as { group_chat_id: string };
    expect(bodyLocal.group_chat_id).toBe("1@g.us");
  });

  it("Enable-all confirmation shows the count and also the volume warning when none are enabled", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
        { chatId: "2@g.us", subject: "B", enabled: false, enabledAt: null, presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    fireEvent.click(screen.getByRole("button", { name: "Turn on all" }));

    expect(await screen.findByText(/2 groups will turn on and appear in the chat/i)).toBeInTheDocument();
    expect(
      screen.getByText(/personal and family groups in this list will also appear/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/WhatsApp will send messages from every group to the system/i),
    ).toBeInTheDocument();
  });

  it("Enable-all confirmation does NOT repeat the volume warning when a group is already enabled", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
        { chatId: "2@g.us", subject: "B", enabled: true, enabledAt: "x", presente: true },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    fireEvent.click(screen.getByRole("button", { name: "Turn on all" }));

    expect(await screen.findByText(/1 groups will turn on and appear in the chat/i)).toBeInTheDocument();
    expect(
      screen.queryByText(/passa a enviar mensagens de todos os grupos/i),
    ).not.toBeInTheDocument();
  });

  it("Enable all confirms and sends one PUT per group sequentially", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
        { chatId: "2@g.us", subject: "B", enabled: false, enabledAt: null, presente: true },
      ]),
    );

    const orderLocal: string[] = [];
    const stateLocal: { resolver: (() => void) | null } = { resolver: null };
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { group_chat_id: string };
        return new Promise((resolve) => {
          stateLocal.resolver = () => {
            orderLocal.push(body.group_chat_id);
            resolve(new Response(JSON.stringify({ data: {} }), { status: 200 }));
          };
        });
      }
      return response([]);
    });

    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");

    fireEvent.click(screen.getByRole("button", { name: "Turn on all" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn on all anyway" }));

    await waitFor(() => expect(stateLocal.resolver).not.toBeNull());
    const firstResolutionLocal = stateLocal.resolver;
    expect(orderLocal).toEqual([]);

    firstResolutionLocal?.();
    await waitFor(() => expect(orderLocal).toEqual(["1@g.us"]));

    await waitFor(() => expect(stateLocal.resolver).not.toBe(firstResolutionLocal));
    fetchMock.mockReturnValueOnce(response([]));
    stateLocal.resolver?.();
    await waitFor(() => expect(orderLocal).toEqual(["1@g.us", "2@g.us"]));
  });

  it("Enable all stops on the first error and reports which group failed", async () => {
    fetchMock
      .mockReturnValueOnce(
        response([
          { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
          { chatId: "2@g.us", subject: "B", enabled: false, enabledAt: null, presente: true },
        ]),
      )
      .mockReturnValueOnce(response({ code: "filtro_nao_confirmado", message: "x" }, 502))
      .mockReturnValueOnce(
        response([
          { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
          { chatId: "2@g.us", subject: "B", enabled: false, enabledAt: null, presente: true },
        ]),
      );

    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    fireEvent.click(screen.getByRole("button", { name: "Turn on all" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn on all anyway" }));

    await waitFor(() =>
      expect(screen.getByText(/Failed at "A" after turning on 0/i)).toBeInTheDocument(),
    );
  });

  it("Disable all stops on the first error and reports which group failed", async () => {
    fetchMock
      .mockReturnValueOnce(
        response([
          { chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true },
          { chatId: "2@g.us", subject: "B", enabled: true, enabledAt: "x", presente: true },
        ]),
      )
      .mockReturnValueOnce(response({ code: "filtro_nao_confirmado", message: "x" }, 502))
      .mockReturnValueOnce(
        response([
          { chatId: "1@g.us", subject: "A", enabled: false, enabledAt: null, presente: true },
          { chatId: "2@g.us", subject: "B", enabled: true, enabledAt: "x", presente: true },
        ]),
      );

    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    fireEvent.click(screen.getByRole("button", { name: "Turn off all" }));
    fireEvent.click(await screen.findByRole("button", { name: "Turn off all anyway" }));

    await waitFor(() =>
      expect(screen.getByText(/Failed at "A" after turning off 0/i)).toBeInTheDocument(),
    );
  });

  it("#2729: the AI switch exists only for an ENABLED group and reflects server state", async () => {
    fetchMock.mockReturnValueOnce(
      response([
        { chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true, iaResponde: true },
        { chatId: "2@g.us", subject: "B", enabled: false, enabledAt: null, presente: true, iaResponde: false },
      ]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");

    const rowEnabled = screen.getByText("A").closest("li")!;
    const rowDisabled = screen.getByText("B").closest("li")!;
    const keyEnabled = within(rowEnabled).getByRole("switch", {
      name: /Allow the AI to reply in this group/i,
    });
    expect(keyEnabled).toBeChecked();

    expect(
      within(rowDisabled).queryByRole("switch", { name: /Allow the AI to reply in this group/i }),
    ).not.toBeInTheDocument();

    expect(screen.getByText(/The AI only replies in a group when you turn on each group's key\./i)).toBeInTheDocument();
  });

  it("#2729: toggling sends { ia_responde } to the groups route without changing the filter", async () => {
    fetchMock.mockReturnValueOnce(
      response([{ chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true, iaResponde: false }]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    const keyLocal = within(screen.getByText("A", { exact: true }).closest("li")!).getByRole("switch", {
      name: /Allow the AI to reply in this group/i,
    });
    expect(keyLocal).not.toBeChecked();

    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return response({});
      return response([{ chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true, iaResponde: true }]);
    });

    fireEvent.click(keyLocal);
    await waitFor(() => expect(keyLocal).toBeChecked());

    const put = fetchMock.mock.calls.find((call: unknown[]) => (call[1] as RequestInit | undefined)?.method === "PUT");
    expect(put).toBeDefined();
    expect(String(put![0])).toContain("/groups");
    expect(String(put![0])).not.toContain("/intake");
    expect(JSON.parse(String((put![1] as RequestInit).body))).toEqual({
      group_chat_id: "1@g.us",
      subject: "A",
      ia_responde: true,
    });
  });

  it("#2729: route rejection for a group outside the queue shows the error and preserves the switch", async () => {
    fetchMock.mockReturnValueOnce(
      response([{ chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true, iaResponde: false }]),
    );
    render(<GroupsSheet channelId="s1" onClose={() => {}} />);
    await screen.findByText("A");
    const keyLocal2 = within(screen.getByText("A", { exact: true }).closest("li")!).getByRole("switch", {
      name: /Allow the AI to reply in this group/i,
    });

    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return response({ code: "grupo_desligado", message: "x" }, 409);
      return response([{ chatId: "1@g.us", subject: "A", enabled: true, enabledAt: "x", presente: true, iaResponde: false }]);
    });

    fireEvent.click(keyLocal2);
    expect(await screen.findByText(/Couldn't save/i)).toBeInTheDocument();
    expect(keyLocal2).not.toBeChecked();
  });
});
