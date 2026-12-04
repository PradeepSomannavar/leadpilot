

import { ROLE_RANK, type Role } from "@/lib/auth/types";


export type PapelMinimoDeMfa = "none" | "admin" | "manager" | "agent" | "viewer";

const MINIMUM_ROLES: ReadonlyArray<PapelMinimoDeMfa> = ["none", "admin", "manager", "agent", "viewer"];


export interface ExigenciaDeMfa {

  exige: boolean;

  bloqueia: boolean;

  prazoAte: Date | null;
}

export interface PoliticaDeMfa {

  role: Role | undefined;
  isPlatformAdmin: boolean;

  plataformaExige: boolean | null;

  empresaExige: boolean;
  /** `organizations.settings.security.mfa_required_min_role`. */
  papelMinimo?: PapelMinimoDeMfa | null;

  diasDeCarencia?: number | null;

  mudouEm?: string | Date | null;

  aceitoEm?: string | Date | null;

  agora?: Date;
}

const NOT_REQUIRED: ExigenciaDeMfa = { exige: false, bloqueia: false, prazoAte: null };
const REQUIRES_BLOCKING: ExigenciaDeMfa = { exige: true, bloqueia: true, prazoAte: null };

const ONE_DAY_MS = 86_400_000;

const GRACE_PERIOD_CAP = 30;


export function papelMinimoValido(value: unknown): PapelMinimoDeMfa | null {
  return typeof value === "string" && (MINIMUM_ROLES as ReadonlyArray<string>).includes(value)
    ? (value as PapelMinimoDeMfa)
    : null;
}


function validGraceDays(value: unknown): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(GRACE_PERIOD_CAP, Math.max(0, Math.floor(n)));
}


function validDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" || value.trim() === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}


function gracePeriodAnchor(p: PoliticaDeMfa): Date | null {
  const dates = [validDate(p.mudouEm), validDate(p.aceitoEm)].filter((d): d is Date => d !== null);
  if (dates.length === 0) return null;
  return dates.reduce((a, b) => (b.getTime() > a.getTime() ? b : a));
}


function effectiveMinimumRole(p: PoliticaDeMfa): PapelMinimoDeMfa {
  const written = papelMinimoValido(p.papelMinimo);
  if (written !== null) return written;
  return p.empresaExige ? "admin" : "none";
}

/**
 * O papel desta pessoa alcança o mínimo exigido? Compara pelo `ROLE_RANK`
 * (`lib/auth/types.ts`), então vale para os quatro papéis humanos na ordem …
 */
function reachedRole(role: Role | undefined, minimum: PapelMinimoDeMfa): boolean {
  if (minimum === "none") return false;
  if (!role || role === "ai_operator") return false;
  const roleRank = (ROLE_RANK as Partial<Record<Role, number>>)[role];
  const minimumRank = (ROLE_RANK as Partial<Record<Role, number>>)[minimum as Role];
  if (roleRank === undefined || minimumRank === undefined) return false;
  return roleRank >= minimumRank;
}


export function avaliaPoliticaDeMfa(p: PoliticaDeMfa): ExigenciaDeMfa {
  if (p.isPlatformAdmin && p.plataformaExige === true) return REQUIRES_BLOCKING;

  const minimum = effectiveMinimumRole(p);
  if (!reachedRole(p.role, minimum)) return NOT_REQUIRED;

  const days = validGraceDays(p.diasDeCarencia);
  if (days <= 0) return REQUIRES_BLOCKING;

  const anchor = gracePeriodAnchor(p);
  if (anchor === null) return REQUIRES_BLOCKING;

  const deadlineUntil = new Date(anchor.getTime() + days * ONE_DAY_MS);
  const now = p.agora ?? new Date();

  if (now.getTime() > deadlineUntil.getTime()) return REQUIRES_BLOCKING;
  return { exige: true, bloqueia: false, prazoAte: deadlineUntil };
}


export function exigeCadastroDeMfa(p: PoliticaDeMfa): boolean {
  return avaliaPoliticaDeMfa(p).exige;
}


export function empresaExigeMfa(settings: unknown): boolean {
  const s = (settings as { security?: unknown } | null)?.security;
  return (s as { mfa_required?: unknown } | null | undefined)?.mfa_required === true;
}


export function politicaDaEmpresa(settings: unknown): {
  papelMinimo: PapelMinimoDeMfa | null;
  diasDeCarencia: number;
  mudouEm: Date | null;
} {
  const s = (settings as { security?: unknown } | null)?.security;
  const security = (
    typeof s === "object" && s !== null ? s : {}
  ) as Record<string, unknown>;
  return {
    papelMinimo: papelMinimoValido(security.mfa_required_min_role),
    diasDeCarencia: validGraceDays(security.mfa_grace_days),
    mudouEm: validDate(security.mfa_policy_changed_at),
  };
}
