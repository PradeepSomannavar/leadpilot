import type { OwnerKind } from "@/lib/types/leads";


export interface OwnerPatchInput {
  owner_user_id?: string | null;
  owner_agent_id?: string | null;
}


export interface OwnerPatch {
  owner_user_id: string | null;
  owner_agent_id: string | null;
  owner_kind: OwnerKind;
}

export type OwnerPatchResult =

  | { ok: true; patch: OwnerPatch | null }
  | { ok: false; reason: "two_owners" };


export function resolveOwnerPatch(input: OwnerPatchInput): OwnerPatchResult {
  const { owner_user_id: user, owner_agent_id: agent } = input;

  if (user === undefined && agent === undefined) {
    return { ok: true, patch: null };
  }

  if (user != null && agent != null) {
    return { ok: false, reason: "two_owners" };
  }

  if (user != null) {
    return {
      ok: true,
      patch: { owner_user_id: user, owner_agent_id: null, owner_kind: "user" },
    };
  }

  if (agent != null) {
    return {
      ok: true,
      patch: { owner_user_id: null, owner_agent_id: agent, owner_kind: "ai" },
    };
  }



  return { ok: true, patch: { owner_user_id: null, owner_agent_id: null, owner_kind: null } };
}
