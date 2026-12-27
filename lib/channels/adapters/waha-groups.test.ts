import type { WahaClient } from "@/lib/waha/client";
import type * as WahaClientModule from "@/lib/waha/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listGroupsLocal = vi.fn();
const setReceiptOfGroups = vi.fn();
vi.mock("@/lib/waha/client", async () => {
  const actual = await vi.importActual<typeof WahaClientModule>("@/lib/waha/client");
  return {
    ...actual,
    getWahaClient: () => ({ listarGrupos: listGroupsLocal, definirRecebimentoDeGrupos: setReceiptOfGroups } as Partial<WahaClient>),
  };
});

import { wahaAdapter } from "./waha";

beforeEach(() => {
  listGroupsLocal.mockReset();
  setReceiptOfGroups.mockReset();
});

describe("Adapter: groups", () => {
  it("Lists groups through the session", async () => {
    listGroupsLocal.mockResolvedValue([{ chatId: "1@g.us", subject: "A" }]);
    await expect(wahaAdapter.listGroups!({ sessionRef: "s1" })).resolves.toEqual([
      { chatId: "1@g.us", subject: "A" },
    ]);
    expect(listGroupsLocal).toHaveBeenCalledWith("s1");
  });

  it("Forwards the enable/disable postcondition", async () => {
    setReceiptOfGroups.mockResolvedValue(false);
    await expect(wahaAdapter.setGroupIntake!({ sessionRef: "s1", receive: true })).resolves.toBe(false);
    expect(setReceiptOfGroups).toHaveBeenCalledWith("s1", true);
  });
});
