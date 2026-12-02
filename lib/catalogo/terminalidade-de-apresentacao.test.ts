import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { tool } from "ai";

import {
  apresentacaoEncerraTurno,
  terminalizarApresentacaoNoTurno,
} from "./terminalidade-de-apresentacao";

function executeLocal(tools: ReturnType<typeof terminalizarApresentacaoNoTurno>, name: string) {
  const execute = tools[name]?.execute;
  if (!execute) throw new Error(`missing_execute_${name}`);
  return execute({} as never, { toolCallId: name, messages: [], context: {} });
}

describe("presentation termination within a model step", () => {
  it("gate veto returns control to the model: the following send_message succeeds", async () => {
    const vetoed = { ok: false, code: "catalog_presentation_vetoed", message: "responda normalmente" };
    const sendLocal = vi.fn(async () => "enviado");
    const activated = vi.fn();
    const tools = terminalizarApresentacaoNoTurno(
      {
        present_catalog_items: tool({ inputSchema: z.object({}), execute: async () => vetoed }),
        send_message: tool({ inputSchema: z.object({}), execute: sendLocal }),
      },
      "present_catalog_items",
      activated,
      apresentacaoEncerraTurno,
    );

    expect(await executeLocal(tools, "present_catalog_items")).toEqual(vetoed);
    expect(await executeLocal(tools, "send_message")).toBe("enviado");
    expect(activated).not.toHaveBeenCalled();
  });

  it("waits for an earlier tool, activates the presentation and blocks sibling sends", async () => {
    let release!: () => void;
    const previous = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          release = () => resolve("anterior");
        }),
    );
    const present = vi.fn(async () => "apresentado");
    const sendLocal = vi.fn(async () => "enviado");
    const activated = vi.fn();
    const tools = terminalizarApresentacaoNoTurno(
      {
        anterior: tool({ inputSchema: z.object({}), execute: previous }),
        present_catalog_items: tool({ inputSchema: z.object({}), execute: present }),
        send_message: tool({ inputSchema: z.object({}), execute: sendLocal }),
      },
      "present_catalog_items",
      activated,
    );

    const first = executeLocal(tools, "anterior");
    const second = executeLocal(tools, "present_catalog_items");
    const third = executeLocal(tools, "send_message");
    await vi.waitFor(() => expect(previous).toHaveBeenCalledOnce());
    expect(present).not.toHaveBeenCalled();
    release();
    expect(await first).toBe("anterior");
    expect(await second).toBe("apresentado");
    expect(await third).toMatchObject({
      ok: false,
      error: { code: "catalog_presentation_terminal" },
    });
    expect(activated).toHaveBeenCalledOnce();
    expect(sendLocal).not.toHaveBeenCalled();
  });

  it("blocks a second presentation and send even when the first fails", async () => {
    const present = vi.fn(async (): Promise<string> => {
      throw new Error("falha");
    });
    const sendLocal = vi.fn(async () => "enviado");
    const tools = terminalizarApresentacaoNoTurno(
      {
        present_catalog_items: tool({ inputSchema: z.object({}), execute: present }),
        send_message: tool({ inputSchema: z.object({}), execute: sendLocal }),
      },
      "present_catalog_items",
      () => undefined,
    );

    const first = executeLocal(tools, "present_catalog_items");
    const duplicate = executeLocal(tools, "present_catalog_items");
    const send = executeLocal(tools, "send_message");
    await expect(first).rejects.toThrow("falha");
    expect(await duplicate).toMatchObject({
      ok: false,
      error: { code: "catalog_presentation_terminal" },
    });
    expect(await send).toMatchObject({
      ok: false,
      error: { code: "catalog_presentation_terminal" },
    });
    expect(present).toHaveBeenCalledOnce();
    expect(sendLocal).not.toHaveBeenCalled();
  });
});
