import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import { LeadFieldsForm } from "@/components/kanban/LeadFieldsForm";
import { NewLeadDialog } from "@/components/kanban/NewLeadDialog";
import type { CustomFieldDef } from "@/components/contacts/CustomFieldsEditor";
import type { Stage } from "@/lib/kanban/types";
import type { Contact } from "@/lib/types/contacts";
import type { Lead } from "@/lib/types/leads";

const state = vi.hoisted(() => ({
  moeda: "BRL",
  criarLead: vi.fn(),
  editarLead: vi.fn(),
  editarContato: vi.fn(),
}));

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ currency: state.moeda, country: "BR", orgId: "org-1" }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/kanban/useCreateLead", () => ({
  useCreateLead: () => ({ mutateAsync: state.criarLead, isPending: false }),
}));
vi.mock("@/hooks/kanban/useUpdateLead", () => ({
  useEditLead: () => ({ mutateAsync: state.editarLead, isPending: false }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutateAsync: state.editarContato, isPending: false }),
}));
vi.mock("@/hooks/tags/useDefinirCorDaEtiqueta", () => ({
  useDefinirCorDaEtiqueta: () => ({ definirCor: vi.fn() }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [], isError: false }),
}));
vi.mock("@/components/inbox/ContactTagsEditor", () => ({ ContactTagsEditor: () => null }));

const PIPELINE = "33333333-3333-4333-8333-333333333333";
const STAGE = "11111111-1111-4111-8111-111111111111";
const CONTACT_ID = "44444444-4444-4444-8444-444444444444";
const FIELD: CustomFieldDef = { key: "entrada", label: "Valor de entrada", type: "currency" };
const stage: Stage = {
  id: STAGE,
  organization_id: "org-1",
  pipeline_id: PIPELINE,
  name: "Prospecting",
  slug: "prospeccao",
  position: 0,
  color: null,
  is_won: false,
  is_lost: false,
  is_archived: false,
  expected_duration_hours: null,
};
const contactLocal: Contact = {
  id: CONTACT_ID,
  organization_id: "org-1",
  name: "Ana",
  display_name: null,
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  blocked_reason: null,
  is_personal: false,
  ai_opt_out: false,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: [],
  source: "manual",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-10-25T12:00:00.000Z",
  updated_at: "2026-10-25T12:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
};
const deal: Lead = {
  id: "22222222-2222-4222-8222-222222222222",
  organization_id: "org-1",
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  contact_id: CONTACT_ID,
  title: "Consultoria",
  description: null,
  status: "open",
  lost_reason: null,
  position_in_stage: 0,
  value_cents: null,
  currency: "BRL",
  owner_user_id: null,
  owner_kind: null,
  owner_agent_id: null,
  assigned_at: null,
  last_activity_at: null,
  stage_changed_at: null,
  expected_close_date: null,
  closed_at: null,
  source: "manual",
  source_metadata: {},
  external_id: null,
  custom_fields: { observacao: "Preservar este campo" },
  tags: [],
  created_at: "2026-10-25T12:00:00.000Z",
  updated_at: "2026-10-25T12:00:00.000Z",
  created_by_user_id: null,
};

const screens = ["New deal", "Ficha do negócio", "Edit contact"] as const;
type Screen = (typeof screens)[number];

function openLocal(screenLocal: Screen, fieldsLocal: Record<string, unknown> = deal.custom_fields) {
  if (screenLocal === "New deal") {
    render(
      <NewLeadDialog
        open
        onOpenChange={vi.fn()}
        pipelineId={PIPELINE}
        stages={[stage]}
        contactId={CONTACT_ID}
        settings={{ fields: [{ ...FIELD, obrigatorio_em: { etapas: [STAGE] } }] }}
      />,
    );
    return state.criarLead;
  }
  if (screenLocal === "Ficha do negócio") {
    render(
      <LeadFieldsForm
        lead={{ ...deal, custom_fields: fieldsLocal }}
        pipelineId={PIPELINE}
        fieldDefs={[FIELD]}
      />,
    );
    return state.editarLead;
  }
  render(
    <EditContactDialog
      open
      onOpenChange={vi.fn()}
      contact={{ ...contactLocal, custom_fields: fieldsLocal }}
      customFieldDefs={[FIELD]}
    />,
  );
  return state.editarContato;
}

beforeEach(() => {
  state.moeda = "BRL";
  state.criarLead.mockReset().mockResolvedValue({ data: { id: "lead-1" } });
  state.editarLead.mockReset().mockResolvedValue({});
  state.editarContato.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe.each(screens)("%s: save the currency field (#3428)", (screenLocal2) => {
  describe.each(["clique", "Enter"])("Submit using %s", (sending) => {
    it.each([
      ["BRL", "1.500,25", 1500.25],
      ["USD", "1,300", 1300],
    ] as const)("%s: saves %s with the correct value", async (currencyLocal, textLocal, value) => {
      state.moeda = currencyLocal;
      const save = openLocal(screenLocal2);
      const user = userEvent.setup();
      if (screenLocal2 === "New deal") await user.type(screen.getByLabelText("Title"), "Consultation");
      const field = screen.getByLabelText(FIELD.label);
      await user.type(field, textLocal);

      if (sending === "Enter") {
        expect(document.activeElement).toBe(field);
        await user.keyboard("{Enter}");
      } else {
        await user.click(screen.getByRole("button", { name: screenLocal2 === "New deal" ? "Create deal" : "Save" }));
      }

      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      const call = save.mock.calls[0]![0];
      const payload = screenLocal2 === "Ficha do negócio" ? call.patch : call;
      expect(payload.custom_fields).toEqual(
        screenLocal2 === "Edit contact"
          ? { ...deal.custom_fields, entrada: value }
          : { entrada: value },
      );
    });
  });
});

it("New deal: Enter with an empty currency still rejects the required field", async () => {
  openLocal("New deal");
  const userLocal = userEvent.setup();
  await userLocal.type(screen.getByLabelText("Title"), "Consultation");
  await userLocal.click(screen.getByLabelText(FIELD.label));
  await userLocal.keyboard("{Enter}");
  expect(screen.getByRole("alert").textContent).toContain(FIELD.label);
  expect(state.criarLead).not.toHaveBeenCalled();
});

it.each([
  ["0", 0],
  ["", null],
] as const)("Deal record: Enter saves the change for %j", async (textLocal2, valueLocal) => {
  openLocal("Ficha do negócio", { entrada: 1500, observacao: "Preservar este campo" });
  const userLocal2 = userEvent.setup();
  const fieldLocal = screen.getByLabelText(FIELD.label);
  await userLocal2.clear(fieldLocal);
  if (textLocal2) await userLocal2.type(fieldLocal, textLocal2);
  await userLocal2.keyboard("{Enter}");
  await waitFor(() => expect(state.editarLead).toHaveBeenCalledTimes(1));
  expect(state.editarLead.mock.calls[0]![0].patch.custom_fields).toEqual({ entrada: valueLocal });
});
