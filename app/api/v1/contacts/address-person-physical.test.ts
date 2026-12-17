import { describe, expect, it } from "vitest";

import { contactCreateSchema } from "@/lib/schemas/contacts";

const completeAddress = {
  name: "Ana Souza",
  zip_code: "80000-000",
  street: "Rua das Araucárias",
  number: "120",
  complement: "apto 42",
  district: "Centro",
  city: "Curitiba",
  state: "PR",
};

describe("individual contact address (#3494)", () => {
  it("accepts the complete delivery and billing address", () => {
    const result = contactCreateSchema.safeParse(completeAddress);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.zip_code).toBe("80000-000");
      expect(result.data.city).toBe("Curitiba");
      expect(result.data.state).toBe("PR");
    }
  });

  it("rejects a state code longer than two letters", () => {
    const result = contactCreateSchema.safeParse({ ...completeAddress, state: "PAR" });
    expect(result.success).toBe(false);
  });

  it("rejects a postal code longer than the column limit", () => {
    const result = contactCreateSchema.safeParse({ ...completeAddress, zip_code: "1".repeat(17) });
    expect(result.success).toBe(false);
  });

  it("accepts a contact WITHOUT an address — the fields are optional", () => {
    const result = contactCreateSchema.safeParse({ name: "Sem endereço" });
    expect(result.success).toBe(true);
  });

  it("accepts a partial address (city and state only)", () => {
    const result = contactCreateSchema.safeParse({ name: "Partial", city: "Araucária", state: "PR" });
    expect(result.success).toBe(true);
  });
});
