import { describe, expect, it } from "vitest";

import { renderTemplate } from "@/lib/automation/template";
import { renderizarTextoDeFollowup } from "@/lib/automation/texto-do-followup";


function context(
  fields: Record<string, unknown>,
  organization: { idioma?: string; fuso?: string } = {},
): Record<string, unknown> {
  return {
    contact: { name: "Ana", phone_number: "+5511988887777" },
    lead: { title: "Reforma da loja", custom_fields: fields },
    __render: organization,
  };
}

describe("(a) {{campo|data}} formats in the organization's language", () => {
  it("English (the product default) returns mm/dd/yyyy", () => {
    expect(
      renderTemplate("Obra em {{data_inicio|data}}", context({ data_inicio: "2026-11-16" })),
    ).toBe("Obra em 11/16/2026");
  });

  it("en-US returns mm/dd/yyyy — order follows language, not product", () => {
    expect(
      renderTemplate(
        "Works on {{data_inicio|data}}",
        context({ data_inicio: "2026-11-16" }, { idioma: "en-US" }),
      ),
    ).toBe("Works on 11/16/2026");
  });

  it("es (Latin America, dd/mm/yyyy) keeps day before month", () => {
    expect(
      renderTemplate("Obra el {{data_inicio|data}}", context({ data_inicio: "2026-11-16" }, { idioma: "es" })),
    ).toBe("Obra el 11/16/2026");
  });

  it("single-digit days and months get leading zeros", () => {
    expect(
      renderTemplate("{{data_inicio|data}}", context({ data_inicio: "2026-03-05" })),
    ).toBe("03/05/2026");
  });

  it("the long path behaves like the shortcut", () => {
    expect(
      renderTemplate(
        "{{lead.custom_fields.data_inicio|data}}",
        context({ data_inicio: "2026-11-16" }),
      ),
    ).toBe("11/16/2026");
  });
});

describe("(b) explicit {{campo|data:...}} format", () => {
  it("dd/mm/yyyy", () => {
    expect(
      renderTemplate("{{data_inicio|data:dd/mm/aaaa}}", context({ data_inicio: "2026-11-16" })),
    ).toBe("16/11/2026");
  });

  it("yyyy-mm-dd (storage format, now explicitly chosen)", () => {
    expect(
      renderTemplate("{{data_inicio|data:aaaa-mm-dd}}", context({ data_inicio: "2026-11-16" })),
    ).toBe("2026-11-16");
  });

  it("variable separators: hyphens and dots in dd/mm/yyyy", () => {
    expect(
      renderTemplate("{{data_inicio|data:dd-mm-aaaa}}", context({ data_inicio: "2026-11-16" })),
    ).toBe("16-11-2026");
    expect(
      renderTemplate("{{data_inicio|data:dd.mm.aaaa}}", context({ data_inicio: "2026-11-16" })),
    ).toBe("16.11.2026");
  });

  it("explicit mm/dd/yyyy ignores the organization language", () => {
    expect(
      renderTemplate(
        "{{data_inicio|data:mm/dd/aaaa}}",
        context({ data_inicio: "2026-11-16" }, { idioma: "pt-BR" }),
      ),
    ).toBe("11/16/2026");
  });
});

describe("(c) non-ISO-date values pass through UNCHANGED", () => {
  it("free text does not become Invalid Date", () => {
    expect(renderTemplate("{{data_inicio|data}}", context({ data_inicio: "amanhã" }))).toBe(
      "amanhã",
    );
  });

  it("manually formatted dates stay intact", () => {
    expect(renderTemplate("{{data_inicio|data}}", context({ data_inicio: "16/11/2026" }))).toBe(
      "16/11/2026",
    );
  });

  it("ISO dates with impossible days or months are not formatted (no February 31)", () => {
    expect(renderTemplate("{{data_inicio|data}}", context({ data_inicio: "2026-02-31" }))).toBe(
      "2026-02-31",
    );
    expect(renderTemplate("{{data_inicio|data}}", context({ data_inicio: "2026-13-01" }))).toBe(
      "2026-13-01",
    );
  });

  it("empty fields stay empty", () => {
    expect(renderTemplate("X{{data_inicio|data}}Y", context({ data_inicio: "" }))).toBe("XY");
    expect(renderTemplate("X{{data_fim|data}}Y", context({}))).toBe("XY");
  });
});

describe("(d) no regression: quoted fallback and unknown modifier", () => {
  it("{{campo|\"texto\"}} still replaces empty values with the fallback text", () => {
    expect(renderTemplate('{{data_inicio|"a definir"}}', context({ data_inicio: "" }))).toBe(
      "a definir",
    );
    expect(renderTemplate('{{data_inicio|"a definir"}}', context({}))).toBe("a definir");
  });

  it("{{campo|\"texto\"}} with a value still displays the RAW value", () => {

    expect(
      renderTemplate('{{data_inicio|"a definir"}}', context({ data_inicio: "2026-11-16" })),
    ).toBe("2026-11-16");
  });

  it("spaces inside the fallback remain tolerated", () => {
    expect(renderTemplate('{{data_inicio | "a definir" }}', context({}))).toBe("a definir");
  });

  it("unknown modifiers preserve the raw token exactly as before", () => {
    expect(renderTemplate("{{data_inicio|xyz}}", context({ data_inicio: "2026-11-16" }))).toBe(
      "{{data_inicio|xyz}}",
    );
    expect(renderTemplate("{{data_inicio|maiusculo}}", context({}))).toBe(
      "{{data_inicio|maiusculo}}",
    );
  });

  it("variables without modifiers still return raw values", () => {
    expect(renderTemplate("{{data_inicio}}", context({ data_inicio: "2026-11-16" }))).toBe(
      "2026-11-16",
    );
  });

  it("render context does not leak organization options", () => {
    expect(renderTemplate("{{nome}}", context({}, { idioma: "es" }))).toBe("Ana");
  });
});

describe("(e) ISO timestamps resolve in the organization timezone", () => {
  it("23:30 in São Paulo is 02:30 UTC the next day — rendered as 16/11", () => {

    expect(
      renderTemplate(
        "{{data_inicio|data}}",
        context({ data_inicio: "2026-11-17T02:30:00Z" }, { fuso: "America/Sao_Paulo" }),
      ),
    ).toBe("11/16/2026");
  });

  it("the same instant with an explicit offset also resolves to the correct day", () => {
    expect(
      renderTemplate(
        "{{data_inicio|data}}",
        context({ data_inicio: "2026-11-16T23:30:00-03:00" }, { fuso: "America/Sao_Paulo" }),
      ),
    ).toBe("11/16/2026");
  });

  it("changing the organization timezone changes the day, proving the timezone is read", () => {
    const value = "2026-11-17T02:30:00Z";
    expect(renderTemplate("{{data_inicio|data}}", context({ data_inicio: value }, { fuso: "UTC" }))).toBe(
      "11/17/2026",
    );
    expect(
      renderTemplate(
        "{{data_inicio|data}}",
        context({ data_inicio: value }, { fuso: "America/Sao_Paulo" }),
      ),
    ).toBe("11/16/2026");
  });

  it("timestamps without a declared timezone are wall-clock time: the day does not shift", () => {
    expect(
      renderTemplate("{{data_inicio|data}}", context({ data_inicio: "2026-11-16T12:00:00" })),
    ).toBe("11/16/2026");
  });

  it("output discards time: the customer reads the date, not the timestamp", () => {
    expect(
      renderTemplate(
        "{{data_inicio|data}}",
        context({ data_inicio: "2026-11-16T12:00:00Z" }, { fuso: "America/Sao_Paulo" }),
      ),
    ).toBe("11/16/2026");
  });
});

describe("(f) real automation message with two dates", () => {
  const fields = {
    data_inicio: "2026-11-16",
    data_fim: "2026-12-01",
  };

  it("WhatsApp: the step body includes both dates in the customer's format", () => {
    const body =
      "Oi {{primeiro_nome}}! Sua reserva é de {{data_inicio|data}} a {{data_fim|data}}. Qualquer coisa, é só responder aqui.";
    expect(renderTemplate(body, context(fields))).toBe(
      "Oi Ana! Sua reserva é de 11/16/2026 a 12/01/2026. Qualquer coisa, é só responder aqui.",
    );
  });

  it("email: subject and body include both dates without unresolved tokens", () => {
    const subject = "Reserva confirmada para {{data_inicio|data}}";
    const body =
      "<p>Olá, {{nome}}.</p><p>Começamos em {{data_inicio|data}} e terminamos em {{data_fim|data}}.</p>";
    const subjectReady = renderTemplate(subject, context(fields));
    const bodyReady = renderTemplate(body, context(fields));
    expect(subjectReady).toBe("Reserva confirmada para 11/16/2026");
    expect(bodyReady).toBe(
      "<p>Olá, Ana.</p><p>Começamos em 11/16/2026 e terminamos em 12/01/2026.</p>",
    );
    expect(bodyReady).not.toContain("2026-11-16");
    expect(bodyReady).not.toContain("{{");
  });

  it("follow-up uses the SAME interpolator: one date, one format", () => {
    expect(
      renderizarTextoDeFollowup(
        "Oi {{primeiro_nome}}, sua reserva é {{data_inicio|data}}.",
        context(fields),
      ),
    ).toBe("Oi Ana, sua reserva é 11/16/2026.");
  });
});
