import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RenomearConexao } from "./RenomearConexao";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockReturnValue(
    Promise.resolve(new Response(JSON.stringify({ data: {} }), { status: 200 })),
  );
  vi.stubGlobal("fetch", fetchMock);
});

describe("RenomearConexao", () => {
  it("depois de digitar e cancelar, reabrir mostra o nome atual, não o texto descartado", () => {
    render(
      <RenomearConexao channelId="c1" currentName="Support" onSaved={() => {}} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    const campo = screen.getByLabelText("Internal name");
    expect(campo).toHaveValue("Support");

    const digitado = "X".repeat(95).slice(0, 80);
    fireEvent.change(campo, { target: { value: digitado } });
    expect(campo).toHaveValue(digitado);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Internal name")).toHaveValue("Support");
  });

  it("fechar pelo X e reabrir também mostra o nome atual", () => {
    render(
      <RenomearConexao
        channelId="c1"
        currentName="WA | Fixo 7906"
        onSaved={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Internal name"), {
      target: { value: "X".repeat(95) },
    });

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Internal name")).toHaveValue("WA | Fixo 7906");
  });

  it("quando a lista repõe o nome atual com o diálogo fechado, reabrir mostra o nome novo", () => {
    const { rerender } = render(
      <RenomearConexao channelId="c1" currentName="Support" onSaved={() => {}} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Internal name"), {
      target: { value: "X".repeat(95) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    rerender(
      <RenomearConexao channelId="c1" currentName="WA | Fixo 7906" onSaved={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Internal name")).toHaveValue("WA | Fixo 7906");
  });

  it("salvar envia o nome digitado e fecha o diálogo", async () => {
    const onSaved = vi.fn();
    render(
      <RenomearConexao channelId="c1" currentName="Support" onSaved={onSaved} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Internal name"), {
      target: { value: "WA | Fixo 7906" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const chamada = fetchMock.mock.calls.at(-1);
    expect((chamada?.[1] as RequestInit).method).toBe("PATCH");
    expect(JSON.parse(String((chamada?.[1] as RequestInit).body))).toEqual({
      display_name: "WA | Fixo 7906",
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument(),
    );
  });
});
