import { describe, expect, it } from "vitest";

import {
  lookUpAddressBookName,
  idsForAddressBookLookup,
  writableName,
  namePatch,
} from "./nome-da-agenda";

describe("Writable name", () => {
  it("Accepts an address-book name", () => {
    expect(writableName("  Vânia Messias ")).toBe("Vânia Messias");
  });

  it("Rejects phone numbers, opaque IDs and the old technical label", () => {
    expect(writableName("+5562984480025")).toBeNull();
    expect(writableName("250302204792918@lid")).toBeNull();
    expect(writableName("Contato 543134")).toBeNull();
    expect(writableName("")).toBeNull();
  });
});

describe("IDs for address-book lookup", () => {
  it("Queries both Brazilian mobile spellings before the opaque ID", () => {
    expect(idsForAddressBookLookup("+5562984480025", "250302204792918")).toEqual([
      "5562984480025@c.us",
      "556284480025@c.us",
      "250302204792918@lid",
    ]);
  });

  it("Without a phone, still queries the opaque ID", () => {
    expect(idsForAddressBookLookup(null, "250302204792918")).toEqual(["250302204792918@lid"]);
  });
});

describe("Lookup", () => {
  it("The spelling without the ninth digit holds the saved name", async () => {
    const requests: string[] = [];
    const found = await lookUpAddressBookName(async (id) => {
      requests.push(id);
      if (id === "556284480025@c.us") {
        return { name: "Cliente da obra", pushname: null, shortName: null };
      }
      return { name: null, pushname: null, shortName: null };
    }, "+5562984480025", null);

    expect(found.agenda).toBe("Cliente da obra");
    expect(found.respondeu).toBe(true);
    expect(requests[0]).toBe("5562984480025@c.us");
    expect(requests).toContain("556284480025@c.us");
  });

  it("A silent channel does not become an absent name", async () => {
    const foundLocal = await lookUpAddressBookName(async () => null, "+5562984480025", null);
    expect(foundLocal.respondeu).toBe(false);
    expect(foundLocal.agenda).toBeNull();
  });
});

describe("What to save", () => {
  it("Address-book names enter the team field, never name or display_name", () => {
    expect(
      namePatch(
        { name: null, display_name: "Zé" },
        { agenda: "José Arlindo", perfil: "Zé" },
      ),
    ).toEqual({ address_book_name: "José Arlindo" });
  });

  it("Without an address-book name, nickname fills only an unnamed screen", () => {
    expect(namePatch({ name: null, display_name: null }, { agenda: null, perfil: "Jose Nunes" })).toEqual({
      display_name: "Jose Nunes",
    });
    expect(namePatch({ name: null, display_name: "Jose Nunes" }, { agenda: null, perfil: "Other" })).toEqual(
      {},
    );
  });

  it("A CRM-entered name is not replaced", () => {
    expect(
      namePatch({ name: "Nome da ficha", display_name: null }, { agenda: "Calendar", perfil: "Profile" }),
    ).toEqual({});
  });
});
