import { describe, expect, it } from "vitest";

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/register-all";
import { resultadoParaRecibo } from "@/lib/automation/resultado-para-recibo";
import { statusDoRun } from "@/lib/automation/engine";
import type { ActionCtx } from "@/lib/automation/types";

const key = (t: string) => t.trim().toLowerCase();

function database(initial: Record<string, string[]>, failure = false) {
  const rows: Record<string, string[]> = { ...initial };
  const calls: Array<{ rpc: string; args: Record<string, unknown> }> = [];
  const admin = {
    async rpc(name: string, args: Record<string, unknown>) {
      calls.push({ rpc: name, args });
      if (name !== "fn_lead_remover_etiquetas" && name !== "fn_contato_remover_etiquetas") {
        throw new Error(`banco de mentira: rpc inesperada ${name}`);
      }
      if (failure) return { data: null, error: { message: "indisponível" } };
      const id = String(name === "fn_lead_remover_etiquetas" ? args.p_lead : args.p_contato);
      if (!(id in rows)) return { data: null, error: null };
      const requested = new Set(((args.p_etiquetas as string[]) ?? []).map(key));
      const removed = rows[id]!.filter((t) => requested.has(key(t)));
      rows[id] = rows[id]!.filter((t) => !requested.has(key(t)));
      return { data: { tags: rows[id], removidas: removed }, error: null };
    },
  } as unknown as ActionCtx["admin"];
  return { admin, linhas: rows, chamadas: calls };
}

function ctx(admin: ActionCtx["admin"], context: Record<string, unknown>): ActionCtx {
  return {
    admin,
    organizationId: "org-1",
    ruleId: "r",
    ruleName: "r",
    event: { id: "ev-1" } as ActionCtx["event"],
    requestId: "req-1",
    context,
  } as ActionCtx;
}

const removeTag = () => getAction("remove_tag")!;

describe("remove_tag", () => {
  it("registered in the engine (register-all)", () => {
    expect(getAction("remove_tag")).toBeTruthy();
  });

  it("⭐ default card target: removes from the LEAD atomically without building the list in the app", async () => {
    const { admin, linhas: rows, chamadas: calls } = database({ "lead-1": ["vip", "quente", "novo"] });
    const r = await removeTag().execute(
      ctx(admin, { lead: { id: "lead-1", contact_id: "c-1", tags: ["foto-velha"] } }),
      { tags: ["quente"] },
    );

    expect(calls).toEqual([
      { rpc: "fn_lead_remover_etiquetas", args: { p_org: "org-1", p_lead: "lead-1", p_etiquetas: ["quente"] } },
    ]);
    expect(rows["lead-1"]).toEqual(["vip", "novo"]);
    expect(r).toEqual({
      type: "remove_tag",
      status: "success",
      detail: { removed: ["quente"], alvo: "crm_leads", alvo_id: "lead-1" },
    });
  });

  it("⭐ contact target: removes from the lead's contact", async () => {
    const { admin, linhas: rows, chamadas: calls } = database({ "c-1": ["vip", "cliente"], "lead-1": ["vip"] });
    await removeTag().execute(ctx(admin, { lead: { id: "lead-1", contact_id: "c-1", tags: ["vip"] } }), {
      tags: ["VIP"],
      destino: "contato",
    });

    expect(calls[0]!.rpc).toBe("fn_contato_remover_etiquetas");
    expect(calls[0]!.args).toMatchObject({ p_contato: "c-1" });
    expect(rows["c-1"]).toEqual(["cliente"]);
    expect(rows["lead-1"]).toEqual(["vip"]);
  });

  it("card without a lead in context: removes from the context contact", async () => {
    const { admin, chamadas: calls } = database({ "c-1": ["vip"] });
    await removeTag().execute(ctx(admin, { contact: { id: "c-1", tags: [] } }), { tags: ["vip"] });
    expect(calls[0]!.rpc).toBe("fn_contato_remover_etiquetas");
  });

  it("unresolved contact target: skips with no_contact, never falls back to the card", async () => {
    const { admin, chamadas: calls } = database({ "lead-1": ["vip"] });
    const r = await removeTag().execute(ctx(admin, { lead: { id: "lead-1", tags: ["vip"] } }), {
      tags: ["vip"],
      destino: "contato",
    });
    expect(r).toEqual({ type: "remove_tag", status: "skipped", detail: { reason: "no_contact" } });
    expect(calls).toHaveLength(0);
  });

  it("no lead or contact: no_target", async () => {
    const { admin } = database({});
    const r = await removeTag().execute(ctx(admin, {}), { tags: ["vip"] });
    expect(r).toMatchObject({ status: "skipped", detail: { reason: "no_target" } });
  });

  it("no tags or only spaces: no_tags without calling the database", async () => {
    const { admin, chamadas: calls } = database({ "lead-1": ["vip"] });
    const r = await removeTag().execute(ctx(admin, { lead: { id: "lead-1" } }), { tags: ["  "] });
    expect(r).toMatchObject({ status: "skipped", detail: { reason: "no_tags" } });
    expect(calls).toHaveLength(0);
  });

  it("missing or cross-organization row (null): skipped, nothing announced", async () => {
    const { admin } = database({});
    const r = await removeTag().execute(ctx(admin, { lead: { id: "lead-1" } }), { tags: ["vip"] });
    expect(r).toMatchObject({ status: "skipped", detail: { reason: "no_target" } });
  });

  it("database errors return failed with the message", async () => {
    const { admin } = database({ "lead-1": ["vip"] }, true);
    const r = await removeTag().execute(ctx(admin, { lead: { id: "lead-1" } }), { tags: ["vip"] });
    expect(r).toEqual({ type: "remove_tag", status: "failed", error: "indisponível" });
  });

  it("⭐ nothing to remove: remains success, explains the reason and target, and matches the database snapshot", async () => {
    const { admin } = database({ "lead-1": ["vip"] });
    const context = { lead: { id: "lead-1", tags: ["foto-velha"] } };
    const r = await removeTag().execute(ctx(admin, context), { tags: ["outra"] });
    expect(r).toEqual({
      type: "remove_tag",
      status: "success",
      detail: { removed: [], reason: "nada_a_tirar", alvo: "crm_leads", alvo_id: "lead-1" },
    });
    expect(context.lead.tags).toEqual(["vip"]);
  });

  it("the nothing-to-remove reason survives the receipt without failing the run", async () => {
    const { admin } = database({ "lead-1": ["vip"] });
    const r = await removeTag().execute(ctx(admin, { lead: { id: "lead-1" } }), { tags: ["outra"] });
    expect(resultadoParaRecibo(r)).toEqual(r);
    expect(statusDoRun([r])).toBe("success");
  });

  describe("⭐ rule longer than 40 characters, contact target", () => {
    const long = "etiqueta de campanha com quarenta e cinco car";
    const truncated = long.slice(0, 40);

    it.each([
      ["cortada em 40 pela tela", truncated],
      ["inteira, como a add_tag grava", long],
    ])("removes tag %s", async (_case, stored) => {
      expect(long).toHaveLength(45);
      const { admin, linhas: rows } = database({ "c-1": [stored, "fica"] });
      const r = await removeTag().execute(ctx(admin, { contact: { id: "c-1" } }), { tags: [long] });
      expect(rows["c-1"]).toEqual(["fica"]);
      expect(r).toMatchObject({ detail: { removed: [stored], alvo: "contacts", alvo_id: "c-1" } });
    });

    it("card tags are not truncated: the rule requests only what was written", async () => {
      const { admin, chamadas: calls } = database({ "lead-1": [long] });
      await removeTag().execute(ctx(admin, { lead: { id: "lead-1" } }), { tags: [long] });
      expect(calls[0]!.args.p_etiquetas).toEqual([long]);
    });
  });

  it("context snapshot carries the remaining stored data", async () => {
    const { admin } = database({ "lead-1": ["vip", "quente"] });
    const context = { lead: { id: "lead-1", tags: ["vip", "quente"] } };
    await removeTag().execute(ctx(admin, context), { tags: ["vip"] });
    expect(context.lead.tags).toEqual(["quente"]);
  });
});
