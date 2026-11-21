import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.fn();
const postMock = vi.fn();
const deleteMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    post: (...a: unknown[]) => postMock(...a),
    delete: (...a: unknown[]) => deleteMock(...a),
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { makeQueryClient } from "@/lib/query/client";

import { AgendaDePausa } from "./AgendaDePausa";

beforeAll(() => {
  // Radix Select usa pointer capture e scrollIntoView; o jsdom não implementa.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  deleteMock.mockReset();
});

async function abrirDiálogo(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AgendaDePausa canais={[]} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Schedule pause" }));
}

describe("AgendaDePausa — o fuso da organização ainda não chegou (#2676)", () => {
  it(
    "com o GET pendente, data/hora e Agendar ficam travados e NENHUM payload sai",
    { timeout: 30_000 },
    async () => {
      // Nunca resolve: o diálogo vive com `janelas` pendente o tempo todo.
      getMock.mockReturnValue(new Promise(() => {}));
      const user = userEvent.setup({ delay: null });
      await abrirDiálogo(user);

      const inicio = screen.getByLabelText("Pause starts (local time)");
      const fim = screen.getByLabelText("Pause ends (local time)");
      const agendar = screen.getByRole("button", { name: "Schedule" });

      // Sem fuso não existe conversão honesta: nada de editar nem de salvar.
      expect(inicio).toBeDisabled();
      expect(fim).toBeDisabled();
      expect(agendar).toBeDisabled();

      // Nem um clique forçado em cima de valores já digitados pode virar payload.
      fireEvent.change(inicio, { target: { value: "2026-10-10T03:00" } });
      fireEvent.change(fim, { target: { value: "2026-10-10T05:00" } });
      fireEvent.click(agendar);
      expect(postMock).not.toHaveBeenCalled();
    },
  );

  it(
    "quando o fuso chega (America/Manaus), tudo habilita e 03:00 vira 07:00Z",
    { timeout: 30_000 },
    async () => {
      getMock.mockResolvedValue({ data: { fuso: "America/Manaus", agendas: [] } });
      const user = userEvent.setup({ delay: null });
      await abrirDiálogo(user);

      // O fuso chegou — é ele que habilita a tela.
      await screen.findByText("America/Manaus", { exact: false });

      const inicio = screen.getByLabelText("Pause starts (local time)");
      const fim = screen.getByLabelText("Pause ends (local time)");
      const agendar = screen.getByRole("button", { name: "Schedule" });
      expect(inicio).toBeEnabled();
      expect(fim).toBeEnabled();
      expect(agendar).toBeEnabled();

      fireEvent.change(inicio, { target: { value: "2026-10-10T03:00" } });
      fireEvent.change(fim, { target: { value: "2026-10-10T05:00" } });
      await user.click(agendar);

      // 03:00 em Manaus (UTC-4) é 07:00Z; o padrão São Paulo teria gravado 06:00Z.
      expect(postMock).toHaveBeenCalledWith("/api/v1/channel-schedules", {
        starts_at: "2026-10-10T07:00:00.000Z",
        ends_at: "2026-10-10T09:00:00.000Z",
        channel_session_id: null,
      });
    },
  );

  // Caso acrescentado na triagem do #2708 (sobre o conserto de @webtecnica).
  it(
    "se o GET falha, aparece o aviso e tudo trava; fechar e reabrir refaz o GET e destrava",
    { timeout: 30_000 },
    async () => {
      getMock.mockRejectedValueOnce(new Error("GET falhou"));
      getMock.mockResolvedValue({ data: { fuso: "America/Manaus", agendas: [] } });
      const user = userEvent.setup({ delay: null });
      // O client de produção: é a política de retry/staleTime dele que decide
      // se reabrir o diálogo refaz o GET. Um `new QueryClient()` cru mediria outra coisa.
      render(
        <QueryClientProvider client={makeQueryClient()}>
          <AgendaDePausa canais={[]} />
        </QueryClientProvider>,
      );
      await user.click(screen.getByRole("button", { name: "Schedule pause" }));

      await screen.findByRole("alert");
      expect(screen.getByLabelText("Pause starts (local time)")).toBeDisabled();
      expect(screen.getByLabelText("Pause ends (local time)")).toBeDisabled();
      expect(screen.getByRole("button", { name: "Schedule" })).toBeDisabled();

      // O X do Dialog também se chama "Fechar"; o primeiro é o botão do rodapé.
      await user.click(screen.getAllByRole("button", { name: "Close" })[0]!);
      await user.click(screen.getByRole("button", { name: "Schedule pause" }));

      await screen.findByText("America/Manaus", { exact: false });
      expect(getMock).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText("Pause starts (local time)")).toBeEnabled();
      expect(screen.getByLabelText("Pause ends (local time)")).toBeEnabled();
      expect(screen.getByRole("button", { name: "Schedule" })).toBeEnabled();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(postMock).not.toHaveBeenCalled();
    },
  );
});
