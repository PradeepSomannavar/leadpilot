import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { LeadCaptureRow } from "@/hooks/webhooks/useLeadCaptures";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/app/actions/settings/updatePipelineConfig", () => ({
  updatePipelineConfig: vi.fn(async () => ({ ok: true })),
}));

const FONTE = "00000000-0000-4000-8000-0000000000f1";
const FUNIL = "00000000-0000-4000-8000-0000000000aa";

const estado = vi.hoisted(() => ({
  fontes: [] as Array<{ id: string; default_pipeline_id: string }>,
  funis: [] as Array<{ id: string; settings: Record<string, unknown> }>,
  /** O que a leitura FRESCA devolve — pode diferir do que a tela tinha em cache. */
  funisFrescos: null as null | Array<{ id: string; settings: Record<string, unknown> }>,
}));

vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: estado.fontes } }),
  usePipelines: () => ({
    data: { data: estado.funis },
    refetch: async () => ({ data: { data: estado.funisFrescos ?? estado.funis } }),
  }),
}));

// O Radix (Sheet e Select) exige estes recursos do navegador, que o jsdom não tem.
window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

import { updatePipelineConfig } from "@/app/actions/settings/updatePipelineConfig";
import { LeadCaptureDetail } from "./CaptureDetail";

function captura(fields: Record<string, unknown>): LeadCaptureRow {
  return {
    id: "c1",
    received_at: "2026-09-30T20:00:00Z",
    source_name: "Website",
    webhook_source_id: FONTE,
    lead_id: null,
    contact_id: null,
    outcome: "criado",
    reject_reason: null,
    captured_name: "Maria Teste",
    captured_phone: "+5511988887777",
    captured_email: "maria.teste@example.com",
    fields,
    utm: {},
    remote_ip: null,
    user_agent: null,
    origin: null,
  };
}

function abrir(c: LeadCaptureRow) {
  return render(
    <IdiomaProvider locale="pt-BR">
      <LeadCaptureDetail captura={c} onOpenChange={() => {}} />
    </IdiomaProvider>,
  );
}

beforeEach(() => {
  vi.mocked(updatePipelineConfig).mockClear();
  estado.fontes = [{ id: FONTE, default_pipeline_id: FUNIL }];
  estado.funis = [
    {
      id: FUNIL,
      settings: { fields: [{ key: "servico", label: "Serviço que precisa", type: "select" }] },
    },
  ];
  estado.funisFrescos = null;
});

describe("already registered field", () => {
  it("appears under the pipeline label without a register button", () => {
    abrir(captura({ servico: "projeto_customizado" }));
    expect(screen.getByText("Serviço que precisa")).toBeTruthy();
    expect(screen.queryByText("servico")).toBeNull();
    expect(screen.queryByText("Add as a lead field")).toBeNull();
  });
});

describe("new field", () => {
  it("offers registration with a label and type suggested by the received data", () => {
    abrir(captura({ contato_email: "maria@example.com" }));
    fireEvent.click(screen.getByText("Add as a lead field"));
    expect((screen.getByLabelText("Label") as HTMLInputElement).value).toBe("Contato email");
  });

  it("the suggested type uses the SAME label as Funis (#3095)", () => {
    abrir(captura({ cidade: "Goiânia" }));
    fireEvent.click(screen.getByText("Add as a lead field"));

    expect(screen.getByRole("combobox").textContent?.trim()).toBe("Short text");
  });

  it("saves existing fields PLUS the new field", async () => {
    abrir(captura({ cidade: "Goiânia" }));
    fireEvent.click(screen.getByText("Add as a lead field"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "City" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    expect(updatePipelineConfig).toHaveBeenCalledWith(FUNIL, {
      fields: [
        { key: "servico", label: "Serviço que precisa", type: "select" },
        { key: "cidade", label: "City", type: "text" },
      ],
    });
  });

  it("starts from a FRESH read: a field another admin just registered does not disappear", async () => {
    estado.funisFrescos = [
      {
        id: FUNIL,
        settings: {
          fields: [
            { key: "servico", label: "Serviço que precisa", type: "select" },
            { key: "orcamento", label: "Budget", type: "number" },
          ],
        },
      },
    ];
    abrir(captura({ cidade: "Goiânia" }));
    fireEvent.click(screen.getByText("Add as a lead field"));
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(updatePipelineConfig).toHaveBeenCalledTimes(1));
    const fields = vi.mocked(updatePipelineConfig).mock.calls[0]?.[1].fields ?? [];
    expect(fields.map((f) => f.key)).toEqual(["servico", "orcamento", "cidade"]);
  });

  it("an empty label saves nothing", async () => {
    abrir(captura({ cidade: "Goiânia" }));
    fireEvent.click(screen.getByText("Add as a lead field"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "   " } });
    fireEvent.click(screen.getByText("Save"));
    await new Promise((r) => setTimeout(r, 20));
    expect(updatePipelineConfig).not.toHaveBeenCalled();
  });
});

describe("when the button is NOT offered", () => {
  it("a field name the API would reject (hyphen, bracket…)", () => {
    abrir(captura({ "e-mail-2": "x", "fields[x][value]": "y" }));
    expect(screen.queryByText("Add as a lead field")).toBeNull();
  });

  it("pipeline unreadable to the viewer (no manager role)", () => {
    estado.funis = [];
    abrir(captura({ cidade: "Goiânia" }));
    expect(screen.queryByText("Add as a lead field")).toBeNull();
  });

  it("a source that no longer exists", () => {
    estado.fontes = [];
    abrir(captura({ cidade: "Goiânia" }));
    expect(screen.queryByText("Add as a lead field")).toBeNull();
  });
});
