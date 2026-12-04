import { describe, expect, it } from "vitest";

import { deriveActor } from "./auth";

const TOKEN_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const RUN_ID = "bbbbbbbb-2222-4222-8222-222222222222";

describe("deriveActor", () => {
  it("token comum é `api_token`, NEVER `user`", () => {
    const actor = deriveActor(["mcp:write"], TOKEN_ID);
    expect(actor.type).toBe("api_token");


    expect(actor.type).not.toBe("user");
  });

  it("the id continues being the of the token — ele é for correlaçãthe, nãthe for FK", () => {
    expect(deriveActor(["mcp:read"], TOKEN_ID).id).toBe(TOKEN_ID);
  });

  it("token of agent continues being `ai_agent`, with the run in the id", () => {
    const actor = deriveActor(["mcp:write", "actor:ai_agent", `agent_run:${RUN_ID}`], TOKEN_ID);
    expect(actor.type).toBe("ai_agent");
    expect(actor.id).toBe(RUN_ID);
    expect(actor.type === "ai_agent" && actor.api_token_id).toBe(TOKEN_ID);
  });

  it("agent without escopo of run cai in the id of the token, and continues `ai_agent`", () => {
    const actor = deriveActor(["mcp:write", "actor:ai_agent"], TOKEN_ID);
    expect(actor.type).toBe("ai_agent");
    expect(actor.id).toBe(TOKEN_ID);
  });
});

describe("what the handlers fazem with este ator", () => {


  const asTheHandlersDecide = (actor: ReturnType<typeof deriveActor>) =>
    actor.type === "user" ? actor.id : null;

  it("token nãthe vira `…_by_user_id` — é isso that prevents the violaçãthe of FK", () => {
    expect(asTheHandlersDecide(deriveActor(["mcp:write"], TOKEN_ID))).toBeNull();
  });

  it("and the gate of channel passes the valer for ele", () => {


    const skipOGate = (actor: ReturnType<typeof deriveActor>) => actor.type === "user";
    expect(skipOGate(deriveActor(["mcp:write"], TOKEN_ID))).toBe(false);
  });
});

describe("the role of the token", () => {
  const role = (scopes: string[]) => {
    const actor = deriveActor(scopes, TOKEN_ID);
    return "role" in actor ? actor.role : undefined;
  };

  it("manager clicado before of administrator: counts the administrator", () => {
    expect(role(["mcp:read", "role:manager", "role:admin", "config:write"])).toBe("admin");
  });

  it("administrator clicado before of manager: counts the administrator", () => {
    expect(role(["role:admin", "role:manager"])).toBe("admin");
  });

  it("without role none, the padrãthe continues `agent`", () => {
    expect(role(["mcp:write"])).toBe("agent");
  });

  it("role abaixo of the padrãthe nãthe sobe: `role:viewer` sozinho continues `viewer`", () => {
    expect(role(["mcp:read", "role:viewer"])).toBe("viewer");
  });

  it("role unknown é ignored, and nãthe derruba the role válido", () => {
    expect(role(["role:dono", "role:manager"])).toBe("manager");
    expect(role(["role:dono"])).toBe("agent");
  });
});
