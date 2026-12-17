
export const UNNAMED_AGENT_LABEL = "Agent with no name";

export const AGENT_LABEL = "Agent";

export type Translator = (text: string) => string;

export interface LabelableMember {
  full_name?: string | null;
  email?: string | null;
  user_id?: string | null;
}

function withContent(value: string | null | undefined): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

export function memberSuffix(user_id: string | null | undefined): string | null {
  const id = withContent(user_id);
  if (!id) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).toUpperCase().padStart(4, "0").slice(-4);
}

export function memberLabel(
  member: LabelableMember,
  t: Translator = (textLocal) => textLocal,
): string {
  const name = withContent(member.full_name);
  if (name) return name;

  const email = withContent(member.email);
  if (email) return email;

  const suffix = memberSuffix(member.user_id);
  if (suffix) return `${t(AGENT_LABEL)} ${suffix}`;

  return t(UNNAMED_AGENT_LABEL);
}

export function agentLabel(
  full_name: string | null | undefined,
  t: Translator,
): string {
  return memberLabel({ full_name }, t);
}
