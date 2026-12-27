const MOTIVOS_DE_FALHA: Record<string, string> = {
  already_member: "Already a member of this organization.",
};

export function describeFailureReason(reason: string): string {
  return MOTIVOS_DE_FALHA[reason] ?? reason;
}
