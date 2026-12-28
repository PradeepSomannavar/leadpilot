export interface ServiceBoundary {
  organization_id: string;
  contact_id: string;
  conversation_id: string;
  service_revision: number;
  demanda_id: string | null;
  demanda_revision: number | null;
}
export interface CurrentServiceBoundary extends ServiceBoundary {
  status: string;
  demanda_fechada_em: string | null;
}
export class StaleServiceBoundaryError extends Error {
  constructor() {
    super("service_boundary_stale");
    this.name = "StaleServiceBoundaryError";
  }
}

export function isFollowupCasRejected(error: { code?: string; message?: string } | null | undefined): boolean {
  return error?.code === "PT409" || error?.code === "40001" || error?.message === "followup_stale";
}

function requestChanged(expected: ServiceBoundary, current: CurrentServiceBoundary): boolean {
  if (expected.demanda_id === null) return false;
  return (
    expected.demanda_id !== current.demanda_id ||
    expected.demanda_revision !== current.demanda_revision
  );
}
export function assertCurrentServiceBoundary(
  expected: ServiceBoundary | null,
  current: CurrentServiceBoundary | null,
): void {
  if (
    !expected ||
    !current ||
    (expected.demanda_id !== null && !Number.isSafeInteger(expected.demanda_revision)) ||
    (current.demanda_id !== null && !Number.isSafeInteger(current.demanda_revision)) ||
    ["closed", "resolved", "archived"].includes(current.status) ||
    current.demanda_fechada_em ||
    expected.organization_id !== current.organization_id ||
    expected.contact_id !== current.contact_id ||
    expected.conversation_id !== current.conversation_id ||
    expected.service_revision !== current.service_revision ||
    requestChanged(expected, current)
  ) {
    throw new StaleServiceBoundaryError();
  }
}

export function hasSameBoundary(a: ServiceBoundary | null, b: ServiceBoundary | null): boolean {
  return (
    !!a &&
    !!b &&
    a.organization_id === b.organization_id &&
    a.contact_id === b.contact_id &&
    a.conversation_id === b.conversation_id &&
    a.service_revision === b.service_revision &&
    a.demanda_id === b.demanda_id &&
    a.demanda_revision === b.demanda_revision
  );
}
export function parseServiceBoundary(value: unknown): ServiceBoundary | null {
  if (!value || typeof value !== "object") return null;
  const b = value as Record<string, unknown>;
  const demandaId = "demanda_id" in b ? b.demanda_id : b.request_id;
  const demandaRevision = "demanda_revision" in b ? b.demanda_revision : b.request_revision;
  if (
    typeof b.organization_id !== "string" ||
    typeof b.contact_id !== "string" ||
    typeof b.conversation_id !== "string" ||
    !Number.isSafeInteger(b.service_revision) ||
    Number(b.service_revision) < 1 ||
    !(demandaId === null || typeof demandaId === "string") ||
    !(demandaRevision === null || Number.isSafeInteger(demandaRevision))
  )
    return null;
  return {
    organization_id: b.organization_id,
    contact_id: b.contact_id,
    conversation_id: b.conversation_id,
    service_revision: Number(b.service_revision),
    demanda_id: demandaId as string | null,
    demanda_revision: demandaRevision as number | null,
  };
}
