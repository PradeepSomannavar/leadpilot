import { describe, expect, it } from "vitest";

import { buildOpeningMessage } from "@/lib/agent-engine/agent/abertura/ritual";
import type { LeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const OWNER = { name: "Dona", phone: "+5511999990000" };
const CUSTOMER = { name: "Cliente", phone: "+5511888880000" };

const contextOfGroup: LeadContext = {
  lead_id: "contato-do-grupo",
  contact_id: "contato-do-grupo",
  contact: {
    name: "Grupo da obra",
    phone: null,
    email: null,
    tags: [],
    is_blocked: false,
  },
  conversation_id: "conversa-do-grupo",
  last_human_decision: null,
  messages: [
    { direction: "inbound", body: "Bom dia, tudo bem?", sent_at: "2026-10-20T09:00:00-03:00", sender: OWNER },
    { direction: "outbound", body: "Bom dia! Em que posso ajudar?", sent_at: "2026-10-20T09:01:00-03:00" },
    { direction: "inbound", body: "Quanto custa o metro?", sent_at: "2026-10-20T09:02:00-03:00", sender: CUSTOMER },
  ],
};

const contextOneToOne: LeadContext = {
  ...contextOfGroup,
  contact: { ...contextOfGroup.contact, name: "Cliente", phone: "+5511888880000" },
  messages: [
    { direction: "inbound", body: "Bom dia, tudo bem?", sent_at: "2026-10-20T09:00:00-03:00" },
    { direction: "outbound", body: "Bom dia! Em que posso ajudar?", sent_at: "2026-10-20T09:01:00-03:00" },
    { direction: "inbound", body: "Quanto custa o metro?", sent_at: "2026-10-20T09:02:00-03:00" },
  ],
};


function opening(ctx: LeadContext, current?: { texto: string; de?: typeof CUSTOMER }): string {
  return buildOpeningMessage(
    null,
    null,
    ctx,
    "—",
    false,
    [],
    "",
    current?.texto,
    current?.de,
  );
}

describe("#2729 — group history arrives at prompt with who wrote it", () => {
  it("each received from the group brings the sender; the envoy does not invent one", () => {
    const text = opening(contextOfGroup);
    expect(text).toContain('"sender":{"name":"Dona","phone":"+5511999990000"}');
    expect(text).toContain('"sender":{"name":"Cliente","phone":"+5511888880000"}');

    expect(text.match(/"sender":/g) ?? []).toHaveLength(2);
  });

  it("1:1 control: no sender anywhere — the author is the contact on the form", () => {
    const text = opening(contextOneToOne);
    expect(text).not.toContain('"sender"');
    expect(text).not.toContain("+5511999990000");
  });
});

describe("#2729 — the CURRENT group message also says who spoke", () => {
  it("the JSON of the current message carries `remetente`, and the instruction says to respond to it", () => {
    const text = opening(contextOfGroup, { texto: "Quanto custa o metro?", de: CUSTOMER });
    expect(text).toContain('"remetente":"Cliente · +5511888880000"');
    expect(text).toContain("WHO spoke in this group");
  });

  it("1:1 control: current message does not gain `remetente` nor group instruction", () => {
    const text = opening(contextOneToOne, { texto: "Quanto custa o metro?" });
    expect(text).not.toContain('"remetente"');
    expect(text).not.toContain("neste grupo");
  });
});

describe("#2729 — context projection (shift without catalog tool) does not delete the author", () => {
  it("with `projeta`, each group received keeps `quem` — name and telephone number", () => {
    const text = buildOpeningMessage(null, null, contextOfGroup, "—", true, [], "", "Quanto custa o metro?", CUSTOMER);
    expect(text).toContain('"quem":"Dona · +5511999990000"');
    expect(text).toContain('"quem":"Cliente · +5511888880000"');

    expect(text).not.toContain("conversa-do-grupo");
  });

  it("Projected 1:1 control: none `quem`", () => {
    const text = buildOpeningMessage(null, null, contextOneToOne, "—", true, [], "", "Quanto custa o metro?");
    expect(text).not.toContain('"quem"');
  });
});
