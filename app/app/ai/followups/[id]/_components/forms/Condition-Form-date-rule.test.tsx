import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const getMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...a: unknown[]) => getMock(...a) },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
    // Stages come from a react-query hook; this panel does not need them
    // (a date rule is not a stage rule), and without the stub the provider would be missing.
vi.mock("@/hooks/followup/useEtapasDoFluxo", () => ({
  useEtapasDoFluxo: () => ({ etapas: [], carregando: false, falhou: false, nomes: {} }),
  etapasPorFunil: () => [],
}));

import { ConditionForm } from "./ConditionForm";

beforeAll(() => {
    // Radix Select uses pointer capture and scrollIntoView; jsdom implements neither.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

type Check = { field: string; op: string; value: string | number; key?: string; id?: string };

const STAGE_RULE: Check = { field: "lead_stage", op: "eq", value: "" };

function renderForm(checks: Check[] = [STAGE_RULE]) {
  const onChange = vi.fn();
  render(
    <ConditionForm
      config={{ combinator: "and", checks } as never}
      onChange={onChange}
    />,
  );
  return { onChange };
}

  /** The last rule the panel passed to the graph. */
function lastRule(onChange: ReturnType<typeof vi.fn>): Check {
  expect(onChange).toHaveBeenCalled();
  const last = onChange.mock.calls.at(-1)![0] as { checks: Check[] };
  return last.checks[0]!;
}

  /** Change the first rule's field to the `rotulo` name option. */
async function chooseField(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByLabelText("Field"));
  await user.click(await screen.findByRole("option", { name: label }));
}

beforeEach(() => {
  vi.clearAllMocks();
  getMock.mockResolvedValue({ data: [] });
});

describe("the date rule appears in the field selector", () => {
  it("offers “Date from a deal field”", async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByLabelText("Field"));

    expect(
      await screen.findByRole("option", { name: "Date from a deal field" }),
    ).toBeInTheDocument();
  });

  it("once chosen, BOTH inputs appear — which field and how many days", async () => {
    const user = userEvent.setup();
    renderForm();

    await chooseField(user, "Date from a deal field");

    expect(screen.getByLabelText("Deal field with the date")).toBeInTheDocument();
    expect(screen.getByLabelText("Deadline in days")).toBeInTheDocument();
  });

  it("the deadline starts at 0, and the UI says 0 includes today", async () => {
    const user = userEvent.setup();
    renderForm();

    await chooseField(user, "Date from a deal field");

    expect(screen.getByLabelText("Deadline in days")).toHaveValue(0);
    expect(screen.getByPlaceholderText("0 = includes today")).toBeInTheDocument();
  });

  it("the operator offered is the date one, not “is equal to”", async () => {
    const user = userEvent.setup();
    renderForm();
    await chooseField(user, "Date from a deal field");

    await user.click(screen.getByLabelText("Operator"));

    expect(await screen.findByRole("option", { name: "passed" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "falta" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "is equal to" })).not.toBeInTheDocument();
  });

  it("the help text explains the time zone and zero", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ConditionForm
        config={{ combinator: "and", checks: [{ field: "lead_date", op: "passou_ha", value: 0, key: "fim_teste" }] } as never}
        onChange={vi.fn()}
      />,
    );
    void user;

    expect(container).toHaveTextContent(/The deadline counts in calendar days in the organization's time zone; 0 includes today\./i);
    expect(container).toHaveTextContent(/The deadline counts in calendar days in the organization's time zone; 0 includes today\./i);
  });
});

describe("what the panel SAVES in the graph", () => {
  it("field “fim_teste” with a deadline of 0 is the trial period case", async () => {
    const user = userEvent.setup();
    const { onChange } = renderForm();
    await chooseField(user, "Date from a deal field");

    await user.type(screen.getByLabelText("Deal field with the date"), "fim_teste");

    await waitFor(() => expect(lastRule(onChange).key).toBe("fim_teste"));
    const rule = lastRule(onChange);
    expect(rule.field).toBe("lead_date");
    expect(rule.op).toBe("passou_ha");
    expect(rule.value).toBe(0);
  });

  it("a typed deadline becomes a NUMBER, not text (text would never compare)", async () => {
    const user = userEvent.setup();
    const { onChange } = renderForm();
    await chooseField(user, "Date from a deal field");

    await user.type(screen.getByLabelText("Deal field with the date"), "fim_teste");
    const deadline = screen.getByLabelText("Deadline in days");
    await user.clear(deadline);
    await user.type(deadline, "7");

    await waitFor(() => expect(lastRule(onChange).value).toBe(7));
    expect(typeof lastRule(onChange).value).toBe("number");
  });

  it("the field name is saved without surrounding whitespace", async () => {
    const user = userEvent.setup();
    const { onChange } = renderForm();
    await chooseField(user, "Date from a deal field");

    await user.type(screen.getByLabelText("Deal field with the date"), "  fim_teste  ");

    await waitFor(() => expect(lastRule(onChange).key).toBe("fim_teste"));
  });

  it("CLEARING the field name saves an empty key, with no raw error on screen", async () => {
    const user = userEvent.setup();
    const { onChange } = renderForm([
      { field: "lead_date", op: "passou_ha", value: 0, key: "fim_teste" },
    ]);

    await user.clear(screen.getByLabelText("Deal field with the date"));

    await waitFor(() => expect(lastRule(onChange).key).toBe(""));
    expect(screen.queryByText(/too small/i)).not.toBeInTheDocument();
  });

  it("switching to ANOTHER field discards the key — a tag rule does not keep fim_teste", async () => {
    const user = userEvent.setup();
    const { onChange } = renderForm([
      { field: "lead_date", op: "passou_ha", value: 0, key: "fim_teste" },
    ]);

    await chooseField(user, "Contact tag");

    await waitFor(() => expect(lastRule(onChange).field).toBe("tag"));
    expect(lastRule(onChange)).not.toHaveProperty("key");
  });

  it("switching back to the date rule resets the deadline to 0 and inherits no text value", async () => {
    const user = userEvent.setup();
    const { onChange } = renderForm([{ field: "tag", op: "eq", value: "vip" }]);

    await chooseField(user, "Date from a deal field");

    await waitFor(() => expect(lastRule(onChange).field).toBe("lead_date"));
    expect(lastRule(onChange).value).toBe(0);
  });

  it("the rule sentence is readable, with the deadline in words", async () => {
    render(
      <ConditionForm
        config={{ combinator: "and", checks: [{ field: "lead_date", op: "passou_ha", value: 3, key: "fim_teste" }] } as never}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText(/The field's date passed 3 dias or more ago/i)).toBeInTheDocument();
  });

  it("with a deadline of 0 the sentence says “today or already passed”, not “0 days ago”", async () => {
    render(
      <ConditionForm
        config={{ combinator: "and", checks: [{ field: "lead_date", op: "passou_ha", value: 0, key: "fim_teste" }] } as never}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("The field's date is today or has already passed")).toBeInTheDocument();
  });
});
