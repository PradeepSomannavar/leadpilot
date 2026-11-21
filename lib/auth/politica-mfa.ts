/** QUEM É OBRIGADO A CADASTRAR A VERIFICAÇÃO EM DUAS ETAPAS. */

import { ROLE_RANK, type Role } from "@/lib/auth/types";

/**
 * O que a organização pode escolher como nível mínimo. `none` = ninguém é
 * obrigado (o padrão). `ai_operator` não entra:
 */
export type PapelMinimoDeMfa = "none" | "admin" | "manager" | "agent" | "viewer";

const PAPEIS_MINIMOS: ReadonlyArray<PapelMinimoDeMfa> = ["none", "admin", "manager", "agent", "viewer"];

/** As TRÊS saídas da política, em vez de um booleano. */
export interface ExigenciaDeMfa {
  /** A política alcança ESTA pessoa: ela vai ter que cadastrar o fator. */
  exige: boolean;
  /** E o prazo acabou: pode travar a tela agora (o `MfaEnrollGate`). */
  bloqueia: boolean;
  /** Fim da carência que ainda corre, ou `null` quando não há carência pendente. */
  prazoAte: Date | null;
}

export interface PoliticaDeMfa {
  /** O papel na organização ativa. `undefined` = sem organização resolvida. */
  role: Role | undefined;
  isPlatformAdmin: boolean;
  /**
   * `platform_admins.mfa_required` da linha desta pessoa. `null` quando ela não
   * é platform admin (ou quando a leitura não trouxe a linha).
   */
  plataformaExige: boolean | null;
  /**
   * `organizations.settings.security.mfa_required` da organização ativa.
   * Ausente = a empresa não escolheu, e o padrão é NÃO exigir.
   */
  empresaExige: boolean;
  /** `organizations.settings.security.mfa_required_min_role`. */
  papelMinimo?: PapelMinimoDeMfa | null;
  /** `mfa_grace_days` (0..30). Ausente = 0 = bloqueio imediato, como hoje. */
  diasDeCarencia?: number | null;
  /** `mfa_policy_changed_at` — uma das âncoras da carência. */
  mudouEm?: string | Date | null;
  /**
   * `user_organizations.accepted_at` — a OUTRA âncora: quem acabou de entrar na
   * organização ganha a carência a partir da entrada dele, não da mudança da …
   */
  aceitoEm?: string | Date | null;
  /** Relógio injetável para a carência. Ausente = agora mesmo. */
  agora?: Date;
}

const NAO_EXIGE: ExigenciaDeMfa = { exige: false, bloqueia: false, prazoAte: null };
const EXIGE_BLOQUEANDO: ExigenciaDeMfa = { exige: true, bloqueia: true, prazoAte: null };

const UM_DIA_MS = 86_400_000;
/** O teto de `mfa_grace_days` é 30 — acima disso a "carência" vira não exigir. */
const TETO_DA_CARENCIA = 30;

/** Vale o que está escrito, se estiver na lista; qualquer outra coisa, `null`. */
export function papelMinimoValido(valor: unknown): PapelMinimoDeMfa | null {
  return typeof valor === "string" && (PAPEIS_MINIMOS as ReadonlyArray<string>).includes(valor)
    ? (valor as PapelMinimoDeMfa)
    : null;
}

/** jsonb livre: lixo vira 0, fracionário arredonda, e o teto é 30. */
function diasDeCarenciaValidos(valor: unknown): number {
  const n =
    typeof valor === "number"
      ? valor
      : typeof valor === "string" && valor.trim() !== ""
        ? Number(valor)
        : Number.NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.min(TETO_DA_CARENCIA, Math.max(0, Math.floor(n)));
}

/** Data que dá para somar, ou `null`. `settings` é jsonb livre: "ontem" não é data. */
function dataValida(valor: unknown): Date | null {
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
  if (typeof valor !== "string" || valor.trim() === "") return null;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** `max(mfa_policy_changed_at, accepted_at)` — a âncora da carência desta pessoa. */
function ancoraDaCarencia(p: PoliticaDeMfa): Date | null {
  const datas = [dataValida(p.mudouEm), dataValida(p.aceitoEm)].filter((d): d is Date => d !== null);
  if (datas.length === 0) return null;
  return datas.reduce((a, b) => (b.getTime() > a.getTime() ? b : a));
}

/** O nível mínimo EFETIVO desta organização. */
function papelMinimoEfetivo(p: PoliticaDeMfa): PapelMinimoDeMfa {
  const escrito = papelMinimoValido(p.papelMinimo);
  if (escrito !== null) return escrito;
  return p.empresaExige ? "admin" : "none";
}

/**
 * O papel desta pessoa alcança o mínimo exigido? Compara pelo `ROLE_RANK`
 * (`lib/auth/types.ts`), então vale para os quatro papéis humanos na ordem …
 */
function papelAlcancado(role: Role | undefined, minimo: PapelMinimoDeMfa): boolean {
  if (minimo === "none") return false;
  if (!role || role === "ai_operator") return false;
  const rankDoPapel = (ROLE_RANK as Partial<Record<Role, number>>)[role];
  const rankDoMinimo = (ROLE_RANK as Partial<Record<Role, number>>)[minimo as Role];
  if (rankDoPapel === undefined || rankDoMinimo === undefined) return false;
  return rankDoPapel >= rankDoMinimo;
}

/**
 * A política completa para ESTA pessoa, pura: sem banco, sem I/O, sem relógio
 * próprio (a menos que `agora` não venha).
 */
export function avaliaPoliticaDeMfa(p: PoliticaDeMfa): ExigenciaDeMfa {
  if (p.isPlatformAdmin && p.plataformaExige === true) return EXIGE_BLOQUEANDO;

  const minimo = papelMinimoEfetivo(p);
  if (!papelAlcancado(p.role, minimo)) return NAO_EXIGE;

  const dias = diasDeCarenciaValidos(p.diasDeCarencia);
  if (dias <= 0) return EXIGE_BLOQUEANDO;

  const ancora = ancoraDaCarencia(p);
  if (ancora === null) return EXIGE_BLOQUEANDO;

  const prazoAte = new Date(ancora.getTime() + dias * UM_DIA_MS);
  const agora = p.agora ?? new Date();
  // Estrito: `prazoAte` é "até AQUI", então o instante exato ainda é carência.
  if (agora.getTime() > prazoAte.getTime()) return EXIGE_BLOQUEANDO;
  return { exige: true, bloqueia: false, prazoAte };
}

/**
 * Precisa cadastrar a verificação em duas etapas? — a pergunta de sempre, agora
 * resolvida pela regra pura acima (`avaliaPoliticaDeMfa(...).exige`).
 */
export function exigeCadastroDeMfa(p: PoliticaDeMfa): boolean {
  return avaliaPoliticaDeMfa(p).exige;
}

/** A leitura de `organizations.settings` — defensiva, como a do runtime. */
export function empresaExigeMfa(settings: unknown): boolean {
  const s = (settings as { security?: unknown } | null)?.security;
  return (s as { mfa_required?: unknown } | null | undefined)?.mfa_required === true;
}

/** As CHAVES NOVAS de `organizations.settings.security`, com o padrão de cada uma. */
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
    diasDeCarencia: diasDeCarenciaValidos(security.mfa_grace_days),
    mudouEm: dataValida(security.mfa_policy_changed_at),
  };
}
