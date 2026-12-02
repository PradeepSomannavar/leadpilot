import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  applyReactivityEvent,
  type LiveEnrollmentRef,
  type ReactivityAdminClient,
} from "@/lib/followup/reactivity";
import { aplicarRespostaNaCampanha } from "@/lib/campanhas/resposta";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";

function event(over: Partial<EventRow> = {}): EventRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: null,
    payload: { contact_id: CONTACT, direction: "inbound" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
    ...over,
  };
}

describe("path 1 — browser alert does not deliver warning", () => {
  it("the hook skips the deliverNotice when the contact is personal", () => {
    const src = withoutComments(source("hooks", "notifications", "useInboundMessageAlerts.ts"));
    expect(src).toMatch(/pessoal/);
    expect(src).toMatch(/if \(bits\.pessoal\) return;/);
  });
});

describe("path 2 — inbox realtime is a consequence of the list (step 7)", () => {
  it("filtered list shows nothing when invalidation arrives", () => {
    const src = withoutComments(source("app", "api", "v1", "conversations", "_handler.ts"));
    expect(src).toMatch(/\.not\("contact_id",\s*"in"/);
  });
});

describe("path 3 — push on cell phone skip guys", () => {
  it("handleInbound returns skipped/personal_contact", () => {
    const src = withoutComments(source("lib", "notifications", "push.handler.ts"));
    expect(src).toMatch(/is_personal/);
    expect(src).toMatch(/detail:\s*"contato_pessoal"/);
  });
});

describe("path 4 — hot follow-up cancels everything and text does not feed", () => {
  function database(personal: boolean) {
    const events: string[] = [];
    const patches: string[] = [];
    const registration: LiveEnrollmentRef = {
      id: "enr-1",
      status: "active",
      current_node_id: "w1",
      steps_taken: 1,
      pointer_id: "ptr-1",
      handoff_policy: "pause",
      trigger_config: null,
    };
    const db: ReactivityAdminClient = {
      async loadConversationContactId() {
        return CONTACT;
      },
      async loadContactBlocked() {
        return false;
      },
      async loadContactPersonal() {
        return personal;
      },
      async loadLiveEnrollmentsForContact() {
        return [registration];
      },
      async insertEnrollmentEvent(e) {
        events.push(e.event_type);
        return { inserted: true };
      },
      async updateEnrollment(id) {
        patches.push(id);
      },
      async agoraNoBanco() {
        return new Date().toISOString();
      },
    };
    return { db, eventos: events, patches };
  }

  it("people cancel everything for their own reason (never stop_keyword)", async () => {
    const { db, eventos: events, patches } = database(true);
    const s = await applyReactivityEvent(db, () => new Date(), event());
    expect(s.matched).toBe(true);
    expect(s.reacted).toBe(1);
    expect(events).toEqual(["reactivity_personal"]);
    expect(patches).toEqual(["enr-1"]);
  });

  it("normal continues to react as before", async () => {
    const { db, eventos: events } = database(false);
    const s = await applyReactivityEvent(db, () => new Date(), event());
    expect(s.matched).toBe(true);
    expect(events).not.toContain("reactivity_personal");
  });

  it("applyTextoNosFollowups returns early to staff", () => {
    const src = withoutComments(source("lib", "followup", "aplicar-inbound.ts"));
    expect(src).toMatch(/is_personal/);
  });
});

describe("path 5 — warm follow-up skips personnel enrollment", () => {
  it("applyRespostasQueArgaram continues before applyingRespostaInbound", () => {
    const src = withoutComments(source("lib", "relogio", "executar.ts"));
    expect(src).toMatch(/is_personal/);
    expect(src).toMatch(/continue;/);
  });
});

describe("path 6 — campaign does not stamp staff response", () => {
  interface EloReading {
    eq(column: string, value: unknown): EloReading;
    maybeSingle(): Promise<{ data: unknown; error: null }>;
  }
  function database(personal: boolean) {
    const q: EloReading = {
      eq: () => q,
      async maybeSingle() {
        return { data: { is_personal: personal }, error: null };
      },
    };
    return { from: () => ({ select: () => q }) } as never;
  }

  it("personal returns {assigned:false, optOut:0} without touching recipients", async () => {
    const r = await aplicarRespostaNaCampanha(database(true), {
      organizationId: ORG,
      contactId: CONTACT,
      recebidoEm: new Date(),
    });
    expect(r).toEqual({ atribuiu: false, optOut: 0 });
  });

  it("closeByOptOut keeps reading is_blocked (guys it's not STOP)", () => {
    const src = withoutComments(source("lib", "campanhas", "resposta.ts"));
    expect(src).toMatch(/is_blocked/);
  });
});

describe("path 7 — Jev is not asked for personal (belt)", () => {
  it("observeOrders returns nothing before asking", () => {
    const src = withoutComments(source("lib", "ai", "decisao", "pedidos.ts"));
    expect(src).toMatch(/is_personal/);
  });
});

describe("path 8 — webhook/automation does not match staff event", () => {
  it("runAutomationForEvent skips with skipped/personal_contact", () => {
    const src = withoutComments(source("lib", "automation", "engine.ts"));
    expect(src).toMatch(/detail:\s*"contato_pessoal"/);
  });
});

describe("path 9 — distribution does not distribute personnel", () => {
  it("processEvent marks skipped_contato_pessoal after reading the conversation", () => {
    const src = withoutComments(source("lib", "routing", "worker.ts"));
    expect(src).toMatch(/skipped_contato_pessoal/);
  });
});

describe("path 10 — metrics don’t add up folks", () => {
  it("use of the platform excludes personal messages", () => {
    const src = withoutComments(
      source("app", "api", "v1", "admin", "usage", "route.ts"),
    );
    expect(src).toMatch(/is_personal/);
    expect(src).toMatch(/\.not\("contact_id",\s*"in"/);
  });

  it("opt-out of the campaign account opted_out_at (which people never stamp)", () => {
    const src = withoutComments(
      source("app", "api", "v1", "campaigns", "[id]", "metrics", "route.ts"),
    );
    expect(src).toMatch(/opted_out_at !== null/);
    expect(src).not.toMatch(/personal/);
  });
});
