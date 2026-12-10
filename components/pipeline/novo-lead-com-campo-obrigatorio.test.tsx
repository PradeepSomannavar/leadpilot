import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const createLead = vi.fn();
vi.mock("@/hooks/kanban/useCreateLead", () => ({
  useCreateLead: () => ({ mutateAsync: createLead, isPending: false }),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: "BRL", country: null }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";
import { createLeadSchema } from "@/lib/schemas/leads";
import { validateRequiredFields } from "@/lib/leads/fields-exigidos";
import type { Stage } from "@/lib/kanban/types";

const STAGE_PROSPECTING = "11111111-1111-4111-8111-111111111111";
const STAGE_WITHOUT_REQUIREMENT = "22222222-2222-4222-8222-222222222222";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";

function stage(id: string, name: string): Stage {
  return {
    id,
    pipeline_id: PIPELINE,
    name,
    is_won: false,
    is_lost: false,
    is_archived: false,
  } as unknown as Stage;
}

const PROSPECTING = stage(STAGE_PROSPECTING, "Prospecting");
const WITHOUT_REQUIREMENT = stage(STAGE_WITHOUT_REQUIREMENT, "Triagem");

function fieldText() {
  return {
    key: "tipo_de_cliente",
    label: "Tipo de cliente",
    type: "text",
    obrigatorio_em: { etapas: [STAGE_PROSPECTING] },
  };
}

function fieldSelection() {
  return {
    key: "segmento",
    label: "Segment",
    type: "select",
    options: [
      { value: "varejo", label: "Varejo" },
      { value: "industria", label: "Indústria" },
    ],
    obrigatorio_em: { etapas: [STAGE_PROSPECTING] },
  };
}

function fieldData() {
  return {
    key: "renovacao",
    label: "Renovação",
    type: "date",
    obrigatorio_em: { etapas: [STAGE_PROSPECTING] },
  };
}

function settingsWith(fields: unknown[]): Record<string, unknown> {
  return { fields };
}

function openLocal(settings: Record<string, unknown>, stages: Stage[] = [PROSPECTING]) {
  return render(
    <NewLeadDialog
      open
      onOpenChange={() => {}}
      pipelineId={PIPELINE}
      stages={stages}
      contactId={CONTACT}
      settings={settings}
    />,
  );
}

async function fillTitle(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Title"), "Consulta trabalhista");
}

function clickInCreateLead(user: ReturnType<typeof userEvent.setup>) {
  return user.click(screen.getByRole("button", { name: "Create deal" }));
}

beforeEach(() => {
  createLead.mockReset();
  createLead.mockResolvedValue({ data: { id: "lead-1" } });
});

afterEach(cleanup);

describe("New deal in a stage requiring a custom field (#3038)", () => {
  it("A required text field appears in the form and creation includes its value", async () => {
    const user = userEvent.setup();
    openLocal(settingsWith([fieldText()]));

    await user.type(await screen.findByLabelText("Tipo de cliente"), "Varejo");
    await fillTitle(user);
    await clickInCreateLead(user);

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).toMatchObject({
      title: "Consulta trabalhista",
      custom_fields: { tipo_de_cliente: "Varejo" },
    });
  });

  it("Two simultaneous required fields: both appear and creation requires both", async () => {
    const user = userEvent.setup();
    openLocal(settingsWith([fieldText(), fieldSelection()]));

    expect(await screen.findByLabelText("Tipo de cliente")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Segment" })).toBeTruthy();

    await user.type(screen.getByLabelText("Tipo de cliente"), "Varejo");
    await fillTitle(user);
    await clickInCreateLead(user);
    expect(createLead).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Segment");

    await user.click(screen.getByRole("combobox", { name: "Segment" }));
    await user.click(await screen.findByRole("option", { name: "Indústria" }));

    expect(screen.queryByRole("alert")).toBeNull();
    await clickInCreateLead(user);

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { tipo_de_cliente: "Varejo", segmento: "industria" },
    });
  });

  it("Required selection field: the combobox offers pipeline options", async () => {
    const user = userEvent.setup();
    openLocal(settingsWith([fieldSelection()]));

    await user.click(await screen.findByRole("combobox", { name: "Segment" }));
    await user.click(await screen.findByRole("option", { name: "Varejo" }));
    await fillTitle(user);
    await clickInCreateLead(user);

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { segmento: "varejo" },
    });
  });

  it("Required date field: the input uses date type and carries the value", async () => {
    const user = userEvent.setup();
    openLocal(settingsWith([fieldData()]));

    const field = await screen.findByLabelText("Renovação");
    expect(field.getAttribute("type")).toBe("date");
    fireEvent.change(field, { target: { value: "2026-12-01" } });

    await fillTitle(user);
    await clickInCreateLead(user);

    await waitFor(() => expect(createLead).toHaveBeenCalledTimes(1));
    expect(createLead.mock.calls[0]?.[0]).toMatchObject({
      custom_fields: { renovacao: "2026-12-01" },
    });
  });

  it("CONTROL: stage requirements still apply to moving deals, not the whole pipeline", async () => {
    const settings = settingsWith([fieldText()]);
    const destinationOfWriting = { stageId: STAGE_PROSPECTING, desfecho: null };

    const missing = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: settings,
      destino: destinationOfWriting,
      motivoDeGanho: null,
    }).faltando;
    expect(missing.map((fieldLocal) => fieldLocal.chave)).toEqual(["tipo_de_cliente"]);

    const withValue = validateRequiredFields({
      lead: { custom_fields: { tipo_de_cliente: "Varejo" } },
      settingsDoFunil: settings,
      destino: destinationOfWriting,
      motivoDeGanho: null,
    }).faltando;
    expect(withValue).toEqual([]);

    openLocal(settings, [WITHOUT_REQUIREMENT]);
    await screen.findByLabelText("Title");
    expect(screen.queryByLabelText("Tipo de cliente")).toBeNull();
  });

  it("The required-field warning never appears without a way forward again", async () => {
    const user = userEvent.setup();
    openLocal(settingsWith([fieldText()]));

    await fillTitle(user);
    await clickInCreateLead(user);

    expect(createLead).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Create deal" })).toBeTruthy();
    expect(screen.getByLabelText("Tipo de cliente")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Tipo de cliente");
  });

  it("The creation route accepts fields: the schema does not silently discard them", () => {
    const parsed = createLeadSchema.safeParse({
      pipeline_id: PIPELINE,
      stage_id: STAGE_PROSPECTING,
      title: "Negócio novo",
      custom_fields: { tipo_de_cliente: "Varejo" },
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success ? parsed.data.custom_fields : null).toEqual({
      tipo_de_cliente: "Varejo",
    });
  });
});
