import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CustomFieldsEditor, type CustomFieldDef } from "./CustomFieldsEditor";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ({ country: "BR" }),
}));
vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => (text: string) => text,
}));

afterEach(cleanup);

const FIELDS: CustomFieldDef[] = [
  { key: "tipo_servico", label: "Tipo de serviço", type: "text" },
  {
    key: "outro_servico",
    label: "Outro serviço (qual?)",
    type: "text",
    mostrar_quando: { campo: "tipo_servico", contem: "Outro" },
  },
];

describe("CustomFieldsEditor — fields with mostrar_quando", () => {
  it("Unmet condition: the field is hidden and the record retains its stored value", () => {
    const record: Record<string, unknown> = {
      tipo_servico: "Limpeza",
      outro_servico: "Piscina",
    };

    render(
      <CustomFieldsEditor
        fields={FIELDS}
        value={record}
        onChange={vi.fn()}
        mode="contact"
      />,
    );

    expect(screen.queryByLabelText("Outro serviço (qual?)")).toBeNull();
    expect(screen.getByLabelText("Tipo de serviço")).toBeTruthy();

    expect(record).toEqual({ tipo_servico: "Limpeza", outro_servico: "Piscina" });
  });

  it("Met condition: the field appears with its previously stored value", () => {
    const recordLocal: Record<string, unknown> = {
      tipo_servico: "Outro (especifique)",
      outro_servico: "Piscina",
    };

    render(
      <CustomFieldsEditor
        fields={FIELDS}
        value={recordLocal}
        onChange={vi.fn()}
        mode="contact"
      />,
    );

    const field = screen.getByLabelText("Outro serviço (qual?)") as HTMLInputElement;
    expect(field.value).toBe("Piscina");
    expect(recordLocal).toEqual({
      tipo_servico: "Outro (especifique)",
      outro_servico: "Piscina",
    });
  });

  it("Without any condition, fields keep appearing as before (control)", () => {
    render(
      <CustomFieldsEditor
        fields={[{ key: "segmento", label: "Segment", type: "text" }]}
        value={{}}
        onChange={vi.fn()}
        mode="lead"
      />,
    );
    expect(screen.getByLabelText("Segment")).toBeTruthy();
  });
});

describe("CustomFieldsEditor — searchable list rejects absent values (#2521)", () => {
  const DESTINATION: CustomFieldDef[] = [
    {
      key: "destino",
      label: "Destino",
      type: "searchable_select",
      options: [{ value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] }],
    },
  ];

  it("An unlisted value without allow_new is not saved and explains why", () => {
    const onChange = vi.fn();
    render(<CustomFieldsEditor mode="lead" fields={DESTINATION} value={{}} onChange={onChange} />);

    const input = screen.getByLabelText(/Destino/);
    fireEvent.change(input, { target: { value: "Recife" } });
    fireEvent.blur(input);

    expect(onChange).not.toHaveBeenCalledWith(expect.objectContaining({ destino: "Recife" }));
    expect(screen.getByText("That value isn't in the list. Choose one of the options.")).toBeTruthy();

    fireEvent.change(input, { target: { value: "mace" } });
    expect(screen.queryByText("That value isn't in the list. Choose one of the options.")).toBeNull();
  });
});

describe("CustomFieldsEditor — searchable list shows search matches (#2521)", () => {
  const DESTINATIONLocal: CustomFieldDef[] = [
    {
      key: "destino",
      label: "Destino",
      type: "searchable_select",
      options: [
        { value: "sao-paulo-sp", label: "São Paulo (SP)" },
        { value: "sao-luis-ma", label: "São Luís (MA)" },
        { value: "maceio-al", label: "Maceió (AL)", aliases: ["maceio", "mcz"] },
        { value: "gramado-rs", label: "Gramado (RS)" },
      ],
    },
  ];
  const NOTICE = "That value isn't in the list. Choose one of the options.";

  function mount() {
    const onChange = vi.fn();
    render(<CustomFieldsEditor mode="lead" fields={DESTINATIONLocal} value={{}} onChange={onChange} />);
    return { onChange, input: screen.getByRole("combobox", { name: /Destino/ }) };
  }

  it("'sao paulo' shows São Paulo (SP), and arrow + Enter saves the value", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "sao paulo" } });
    expect(screen.getByRole("option", { name: "São Paulo (SP)" })).toBeTruthy();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith({ destino: "sao-paulo-sp" });
  });

  it("The alias 'mcz' shows Maceió (AL)", () => {
    const { input } = mount();
    fireEvent.change(input, { target: { value: "mcz" } });
    expect(screen.getByRole("option", { name: "Maceió (AL)" })).toBeTruthy();
  });

  it("Escape closes the list", () => {
    const { input } = mount();
    fireEvent.change(input, { target: { value: "mcz" } });
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Clicking an option saves its value", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "gram" } });
    fireEvent.click(screen.getByRole("option", { name: "Gramado (RS)" }));
    expect(onChange).toHaveBeenCalledWith({ destino: "gramado-rs" });
  });

  it("Highlighting with an arrow and leaving with Tab saves the highlighted option", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "gramado" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith({ destino: "gramado-rs" });
  });

  it("Hovering an option and leaving with Tab saves nothing", () => {
    const { onChange, input } = mount();
    fireEvent.focus(input);
    fireEvent.mouseEnter(screen.getByRole("option", { name: "São Luís (MA)" }));
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Hovering an option and pressing Enter without an arrow saves nothing", () => {
    const { onChange, input } = mount();
    fireEvent.focus(input);
    fireEvent.mouseEnter(screen.getByRole("option", { name: "São Luís (MA)" }));
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Exact text + Enter without an arrow saves the value without submitting the form", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "São Paulo (SP)" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(onChange).toHaveBeenCalledWith({ destino: "sao-paulo-sp" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Unlisted text + Enter rejects with a notice without saving or submitting", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "gramado" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it("A new value with allow_new + Enter saves even without a listed option", () => {
    const onChange = vi.fn();
    render(
      <CustomFieldsEditor
        mode="lead"
        fields={[{ ...DESTINATIONLocal[0]!, allow_new: true }]}
        value={{}}
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("combobox", { name: /Destino/ });
    fireEvent.change(input, { target: { value: "  Recife  " } });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(onChange).toHaveBeenCalledWith({ destino: "Recife" });
  });

  it("With the list closed and nothing pending, Enter proceeds to the form", () => {
    const { onChange, input } = mount();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("An arrow after mouse hover and leaving with Tab saves the arrow-highlighted option", () => {
    const { onChange, input } = mount();
    fireEvent.focus(input);
    fireEvent.mouseEnter(screen.getByRole("option", { name: "São Luís (MA)" }));
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith({ destino: "sao-paulo-sp" });
  });

  it("'gramado' and leaving without selection warns and does not save, without partial guessing", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "gramado" } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it("'Sao' is ambiguous: leaving without selection warns and does not save", () => {
    const { onChange, input } = mount();
    fireEvent.change(input, { target: { value: "Sao" } });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "São Paulo (SP)",
      "São Luís (MA)",
    ]);
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(NOTICE)).toBeTruthy();
  });

  it("The list and highlighted option are scrolled into view within the scrolling container", () => {
    const original = Element.prototype.scrollIntoView;
    const seenItems: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      seenItems.push(this);
    };
    try {
      const { input } = mount();
      fireEvent.change(input, { target: { value: "Sao" } });
      expect(seenItems).toContain(screen.getByRole("listbox"));

      fireEvent.keyDown(input, { key: "ArrowDown" });
      fireEvent.keyDown(input, { key: "ArrowDown" });
      expect(seenItems.at(-1)).toBe(screen.getByRole("option", { name: "São Luís (MA)" }));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe("CustomFieldsEditor — searchable list with MULTIPLE SELECTION (#3182)", () => {
  const SUPPLIERS: CustomFieldDef[] = [
    {
      key: "fornecedores",
      label: "Fornecedores",
      type: "searchable_select",
      multiple: true,
      options: [
        { value: "consolidadora-a", label: "Consolidadora A", aliases: ["consol a"] },
        { value: "operadora-b", label: "Operadora B" },
        { value: "seguradora-c", label: "Seguradora C" },
      ],
    },
  ];
  const NOTICELocal = "That value isn't in the list. Choose one of the options.";

  function Harness({ inicial: initial }: { inicial?: unknown }) {
    const [v, setV] = useState<Record<string, unknown>>(
      initial === undefined ? {} : { fornecedores: initial },
    );
    return <CustomFieldsEditor mode="lead" fields={SUPPLIERS} value={v} onChange={setV} />;
  }
  function choose(input: HTMLElement, textLocal: string) {
    fireEvent.change(input, { target: { value: textLocal } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
  }

  it("Chosen items appear as CHIPS without dumping all options into the record", () => {
    render(<Harness inicial={["consolidadora-a", "seguradora-c"]} />);
    expect(screen.getByText("Consolidadora A")).toBeTruthy();
    expect(screen.getByText("Seguradora C")).toBeTruthy();
    expect(screen.queryByText("Operadora B")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Choosing two options in the SAME field saves both — the second does not overwrite", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: /Fornecedores/ });
    choose(input, "consolidadora");
    expect(screen.getByText("Consolidadora A")).toBeTruthy();

    choose(input, "operadora");
    expect(screen.getByText("Consolidadora A")).toBeTruthy();
    expect(screen.getByText("Operadora B")).toBeTruthy();
  });

  it("Saves the CANONICAL `value` of the typed alias with one chip per option", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: /Fornecedores/ });
    choose(input, "consol a");
    expect(screen.getAllByText("Consolidadora A")).toHaveLength(1);
  });

  it("Choosing the SAME option again does not duplicate its chip", () => {
    render(<Harness inicial={["consolidadora-a"]} />);
    const input = screen.getByRole("combobox", { name: /Fornecedores/ });
    choose(input, "consolidadora");
    expect(screen.getAllByText("Consolidadora A")).toHaveLength(1);
  });

  it("Removing a chip removes only that chip", () => {
    render(<Harness inicial={["consolidadora-a", "seguradora-c"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Consolidadora A" }));
    expect(screen.queryByText("Consolidadora A")).toBeNull();
    expect(screen.getByText("Seguradora C")).toBeTruthy();
  });

  it("An unlisted item without `allow_new` is not saved, explains why and retains chips", () => {
    render(<Harness inicial={["consolidadora-a"]} />);
    const input = screen.getByRole("combobox", { name: /Fornecedores/ });
    fireEvent.change(input, { target: { value: "Fornecedor X" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(screen.getByText(NOTICELocal)).toBeTruthy();
    expect(screen.getByText("Consolidadora A")).toBeTruthy();
    expect(screen.queryByText("Fornecedor X")).toBeNull();
  });

  it("With `allow_new`, a new value joins the selected items as a chip", () => {
    const withNew: CustomFieldDef[] = [{ ...SUPPLIERS[0]!, allow_new: true }];
    function HarnessNew() {
      const [v, setV] = useState<Record<string, unknown>>({ fornecedores: ["consolidadora-a"] });
      return <CustomFieldsEditor mode="lead" fields={withNew} value={v} onChange={setV} />;
    }
    render(<HarnessNew />);
    const input = screen.getByRole("combobox", { name: /Fornecedores/ });
    fireEvent.change(input, { target: { value: "  Operadora Nova  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("Consolidadora A")).toBeTruthy();
    expect(screen.getByText("Operadora Nova")).toBeTruthy();
  });

  it("An existing SINGLE value in a subsequently multiple field appears as a chip and survives the next choice", () => {
    let stored: unknown;
    function HarnessLegacy() {
      const [v, setV] = useState<Record<string, unknown>>({ fornecedores: "consolidadora-a" });
      return (
        <CustomFieldsEditor
          mode="lead"
          fields={SUPPLIERS}
          value={v}
          onChange={(n) => {
            stored = n.fornecedores;
            setV(n);
          }}
        />
      );
    }
    render(<HarnessLegacy />);
    expect(screen.getByText("Consolidadora A")).toBeTruthy();
    choose(screen.getByRole("combobox", { name: /Fornecedores/ }), "operadora");
    expect(stored).toEqual(["consolidadora-a", "operadora-b"]);
  });
});

describe("CustomFieldsEditor — compact multiple selection (#2979)", () => {
  const SERVICES = Array.from({ length: 20 }, (_, i) => ({
    value: `servico-${i + 1}`,
    label: `Serviço ${i + 1}`,
  }));
  SERVICES[6] = { value: "cruzeiro", label: "Cruzeiro" };
  const TYPE: CustomFieldDef[] = [
    { key: "tipo_servico", label: "Tipo de serviço", type: "multiselect", options: SERVICES },
  ];
  const NOTICELocal2 = "That value isn't in the list. Choose one of the options.";

  function Harness({
    inicial: initialLocal,
    campos: fieldsLocal = TYPE,
    aoGravar: onSave,
  }: {
    inicial?: unknown;
    campos?: CustomFieldDef[];
    aoGravar?: (v: unknown) => void;
  }) {
    const [v, setV] = useState<Record<string, unknown>>(
      initialLocal === undefined ? {} : { tipo_servico: initialLocal },
    );
    return (
      <CustomFieldsEditor
        mode="lead"
        fields={fieldsLocal}
        value={v}
        onChange={(n) => {
          onSave?.(n.tipo_servico);
          setV(n);
        }}
      />
    );
  }

  it("20 options do not become 20 checkboxes: only selected items appear as chips", () => {
    render(<Harness inicial={["servico-2", "servico-3"]} />);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.getByText("Serviço 2")).toBeTruthy();
    expect(screen.getByText("Serviço 3")).toBeTruthy();
    expect(screen.queryByText("Serviço 4")).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("combobox", { name: /Tipo de serviço/ })).toBeTruthy();
  });

  it("Searching and choosing saves the option `value`, adding it to the same list as checkboxes", () => {
    let storedLocal: unknown;
    render(<Harness inicial={["servico-2"]} aoGravar={(v) => (storedLocal = v)} />);
    const input = screen.getByRole("combobox", { name: /Tipo de serviço/ });
    fireEvent.change(input, { target: { value: "cruz" } });
    fireEvent.click(screen.getByRole("option", { name: "Cruzeiro" }));
    expect(storedLocal).toEqual(["servico-2", "cruzeiro"]);
    expect(screen.getByText("Cruzeiro")).toBeTruthy();
  });

  it("On focus, the list opens with selectable options without typing", () => {
    render(<Harness />);
    fireEvent.focus(screen.getByRole("combobox", { name: /Tipo de serviço/ }));
    expect(screen.getByRole("option", { name: "Serviço 1" })).toBeTruthy();
  });

  it("Removing a chip removes only that item from the record", () => {
    let storedLocal2: unknown;
    render(<Harness inicial={["servico-2", "cruzeiro"]} aoGravar={(v) => (storedLocal2 = v)} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove Cruzeiro" }));
    expect(storedLocal2).toEqual(["servico-2"]);
    expect(screen.queryByText("Cruzeiro")).toBeNull();
  });

  it("Unlisted text is rejected even with `allow_new`, a searchable-list-only key", () => {
    const withNewLocal: CustomFieldDef[] = [{ ...TYPE[0]!, allow_new: true }];
    const onSaveLocal = vi.fn();
    render(<Harness inicial={["servico-2"]} campos={withNewLocal} aoGravar={onSaveLocal} />);
    const input = screen.getByRole("combobox", { name: /Tipo de serviço/ });
    fireEvent.change(input, { target: { value: "Safári" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(screen.getByText(NOTICELocal2)).toBeTruthy();
    expect(onSaveLocal).not.toHaveBeenCalled();
    expect(screen.queryByText("This field accepts a new value, outside the list.")).toBeNull();
  });
});
