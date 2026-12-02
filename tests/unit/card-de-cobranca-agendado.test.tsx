import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ patch: vi.fn(), refresh: vi.fn(), sucesso: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }));

vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: h.sucesso, error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn(), patch: h.patch, delete: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { CardDeCobranca } from "@/components/admin/tenants/CardDeCobranca";

const ORG = "17171717-0000-4000-8000-000000000001";
const BASIC = { id: "plano-a", nome: "Básico", arquivado_em: null };
const PRO = { id: "plano-b", nome: "Pro", arquivado_em: null };
const PAYING = {
  plano_id: BASIC.id, plano_agendado_id: PRO.id, estado: "ativa" as const, trial_ate: null, prazo_extra_ate: null,
  provedor: "stripe", proximo_vencimento: "2026-11-01T12:00:00Z",
};

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("tenant card with scheduled exchange", () => {
  it("⭐ shows the new plan and when it is valid", () => {
    render(<CardDeCobranca orgId={ORG} planos={[BASIC, PRO]} assinatura={PAYING} suspensaPorCobranca={false} rotuloAntigo={null} />);
    expect(screen.getByText(/Pro, starting at \d{1,2}\/\d{1,2}/)).toBeTruthy();
  });

  it("exchange with provider, after testing: the message says that the exchange has been scheduled", async () => {
    h.patch.mockResolvedValue({ data: { changed: true, plano_id: BASIC.id, plano_agendado_id: PRO.id, vale_a_partir_de: PAYING.proximo_vencimento } });
    const u = userEvent.setup();
    render(<CardDeCobranca orgId={ORG} planos={[BASIC, PRO]} assinatura={{ ...PAYING, plano_agendado_id: null }} suspensaPorCobranca={false} rotuloAntigo={null} />);
    await u.selectOptions(screen.getByLabelText("Company plan"), PRO.id);
    await u.click(screen.getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(h.sucesso).toHaveBeenCalledWith("Change scheduled: the new plan applies from the next paid charge."));
  });
});
