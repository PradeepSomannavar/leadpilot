import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { LeadCaptureRow } from "@/hooks/webhooks/useLeadCaptures";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/app/actions/settings/updatePipelineConfig", () => ({
  updatePipelineConfig: vi.fn(async () => ({ ok: true })),
}));

vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: [] } }),
  usePipelines: () => ({
    data: { data: [] },
    refetch: async () => ({ data: { data: [] } }),
  }),
}));


window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

import { LeadCaptureDetail } from "@/app/app/webhooks/_components/CaptureDetail";


const BREAKS_FORCADA = /(?:\bwrap-anywhere\b|\bbreak-words\b|\bbreak-all\b)/;

const BREAKS_THAT_ENCOLHE = /(?:\bwrap-anywhere\b|\bbreak-all\b)/;

const CUT = /(?:\boverflow-hidden\b|\btruncate\b)/;


const LABEL_LONG = "disposto_investir_1500_reais_por_mes_em_trafego";

const KEY_UUID = "3f9c1b2a-7d4e-4a51-9c60-1e2f3a4b5c6d";

function capture(fields: Record<string, unknown>): LeadCaptureRow {
  return {
    id: "c1",
    received_at: "2026-09-30T20:00:00Z",
    source_name: "Website",
    webhook_source_id: "00000000-0000-4000-8000-0000000000f1",
    lead_id: null,
    contact_id: null,
    outcome: "criado",
    reject_reason: null,
    captured_name: "Maria Teste",
    captured_phone: "+551****7777",
    captured_email: "maria.teste@example.com",
    fields,
    utm: {},
    remote_ip: null,
    user_agent: null,
    origin: null,
  };
}

function open(fields: Record<string, unknown>) {
  return render(
    <IdiomaProvider locale="pt-BR">
      <LeadCaptureDetail captura={capture(fields)} onOpenChange={() => {}} />
    </IdiomaProvider>,
  );
}


function dtLabel(label: string): HTMLElement {
  const el = screen.getByText(label);
  expect(el.tagName, `o rótulo "${label}" não é um <dt> (achei <${el.tagName.toLowerCase()}>)`).toBe(
    "DT",
  );
  return el;
}

describe("capture detail — long label does not cover the value (#3014)", () => {
  it("long key without space: <dt> carries forced breaking that shrinks the cell", () => {
    open({ [LABEL_LONG]: "sim" });

    const dt = dtLabel(LABEL_LONG);
    expect(
      dt.className,
      "sem quebra no <dt>, a palavra de 40+ caracteres vaza da trilha de 7rem e é pintada por cima do valor",
    ).toMatch(BREAKS_FORCADA);
    expect(
      dt.className,
      "quebra fraca: `overflow-wrap: break-word` quebra na pintura mas não reduz o min-content",
    ).toMatch(BREAKS_THAT_ENCOLHE);

    expect(
      dt.className,
      "o rótulo foi CORTADO em vez de quebrado — o #3014 pede que ele continue legível",
    ).not.toMatch(CUT);
  });

  it("question UUID key also breaks — it's not just the snake_case case", () => {
    open({ [KEY_UUID]: "resposta" });

    const dt = dtLabel(KEY_UUID);
    expect(dt.className).toMatch(BREAKS_THAT_ENCOLHE);
    expect(dt.className).not.toMatch(CUT);
  });

  it("CONTROL — short label: class is the same (not conditional) and track has not changed", () => {
    open({ [LABEL_LONG]: "sim" });

    const dtLong = dtLabel(LABEL_LONG);
    const dtShort = dtLabel("Name");

    expect(
      dtShort.className,
      "a quebra do rótulo virou condicional ao tamanho do texto — o rótulo curto perdeu a regra",
    ).toBe(dtLong.className);



    for (const c of ["text-xs", "text-muted-foreground"]) {
      expect(dtShort.className, `o <dt> perdeu \`${c}\``).toContain(c);
    }

    const row = dtShort.parentElement as HTMLElement;
    expect(row.className, "o grid de duas colunas do par rótulo/valor mudou").toContain(
      "grid-cols-[minmax(0,7rem)_1fr]",
    );
    const dd = row.querySelector("dd") as HTMLElement;
    expect(dd, "o valor do par rótulo/valor sumiu").toBeTruthy();
    expect(dd.className, "o <dd> do valor perdeu o `min-w-0`/quebra que já tinha").toContain(
      "min-w-0",
    );
    expect(dd.className).toMatch(BREAKS_FORCADA);
  });
});
