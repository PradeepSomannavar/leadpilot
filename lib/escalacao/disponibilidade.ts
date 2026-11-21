/** Quem pode assumir AGORA, do lado do motor — e a frase que o agente lê. */
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { isAttendantEligible, OPEN_LOAD_STATUSES } from "@/lib/routing/eligibility";
import { availabilityScheduleSchema } from "@/lib/schemas/routing";

import type { Queryable } from "../agent-engine/queue/queue";

export interface QuemPodeAssumir {
  /** Atendentes elegíveis AGORA: disponível ∧ com folga ∧ dentro do horário. */
  disponiveis: number;
  /** Membros agent+ da organização, configurados ou não. */
  total: number;
}

interface LinhaDeDisponibilidade {
  user_id: string;
  role: string;
  capacity: number | null;
  schedule: unknown;
  carga: string;
}

/**
 * Uma query só: roster agent+ ⟕ disponibilidade ⟕ carga (conversas abertas
 * atribuídas).
 */
export async function quemPodeAssumirAgora(
  db: Queryable,
  tenantId: string,
  now: Date,
): Promise<QuemPodeAssumir> {
  const { rows } = await db.query<LinhaDeDisponibilidade>(
    `select uo.user_id,
            uo.role,
            aa.capacity,
            aa.schedule,
            (select count(*)
               from conversations c
              where c.organization_id = uo.organization_id
                and c.assigned_to_user_id = uo.user_id
                and c.status = any($2::text[])) as carga
       from user_organizations uo
       left join attendant_availability aa
         on aa.organization_id = uo.organization_id
        and aa.user_id = uo.user_id
        and aa.is_available
      where uo.organization_id = $1
        and uo.revoked_at is null`,
    [tenantId, OPEN_LOAD_STATUSES],
  );

  // Viewer não é insumo de roteamento — mesmo corte do roster da API.
  const atendentes = rows.filter(
    (r) => ROLE_RANK[r.role as Role] !== undefined && ROLE_RANK[r.role as Role] >= ROLE_RANK.agent,
  );

  const disponiveis = atendentes.filter((r) => {
    // capacity null = quem nunca configurou disponibilidade, ou está offline (o
    // LEFT JOIN só traz a linha quando `is_available`).
    if (r.capacity === null) return false;
    return isAttendantEligible(
      {
        isAvailable: true,
        capacity: r.capacity,
        currentLoad: Number(r.carga),
        schedule: availabilityScheduleSchema.parse(r.schedule ?? {}),
      },
      now,
    );
  }).length;

  return { disponiveis, total: atendentes.length };
}

/** A frase que vai para o MODELO junto com a confirmação da escalação. */
export function fraseDeExpectativa(q: QuemPodeAssumir): string {
  if (q.total === 0) {
    return (
      "WARNING: this account doesn't have anyone set up to receive conversations yet. DON'T promise that someone will get in touch — say the request was recorded and the team will reply as soon as possible."
    );
  }
  if (q.disponiveis === 0) {
    return (
      "WARNING: there's nobody from the team available right now. DON'T promise immediate contact or give a short time frame — say the request was recorded and the team will get back as soon as possible."
    );
  }
  const people = q.disponiveis === 1 ? "1 person" : `${q.disponiveis} people`;
  return `There are ${people} from the team who can take over now — you can tell the customer someone will continue the conversation shortly.`;
}

/** Leitura + frase, com rede de segurança. */
export async function expectativaDeAtendimento(
  db: Queryable,
  tenantId: string,
  now: Date,
): Promise<{ quem: QuemPodeAssumir | null; frase: string }> {
  try {
    const quem = await quemPodeAssumirAgora(db, tenantId, now);
    return { quem, frase: fraseDeExpectativa(quem) };
  } catch {
    return {
      quem: null,
      frase:
        "Couldn't confirm who's available right now. DON'T promise immediate contact or give a time frame — say the request was recorded.",
    };
  }
}
