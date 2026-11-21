/** GET /api/v1/agenda/horarios-livres — os horários que dá para oferecer. */
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import {
  horariosLivresDaOrg,
  MAXIMO_DE_DIAS,
  type CodigoDeRecusaDaConsulta,
} from "@/lib/agenda/consulta";
import { DURACAO_MAXIMA_MIN, DURACAO_MINIMA_MIN } from "@/lib/agenda/duracao-escolhida";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

const querySchema = z.object({
  event_type_id: z.string().uuid(),
  owner_user_id: z.string().uuid().optional(),
  de: z.string().datetime({ offset: true }),
  ate: z.string().datetime({ offset: true }),
  /** A duração escolhida para este atendimento, em minutos (issue #3709). */
  duracao_minutos: z.coerce
    .number()
    .int()
    .min(DURACAO_MINIMA_MIN)
    .max(DURACAO_MAXIMA_MIN)
    .optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("viewer", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org: activeOrg } = authz;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse({
    event_type_id: url.searchParams.get("event_type_id") ?? undefined,
    owner_user_id: url.searchParams.get("owner_user_id") ?? undefined,
    de: url.searchParams.get("de") ?? undefined,
    ate: url.searchParams.get("ate") ?? undefined,
    duracao_minutos: url.searchParams.get("duracao_minutos") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const de = new Date(parsed.data.de);
  const ate = new Date(parsed.data.ate);
  if (ate.getTime() <= de.getTime()) {
    return fail("validation_failed", t("The end of the period must be after the start."), 422, {
      requestId,
    });
  }
  if (ate.getTime() - de.getTime() > MAXIMO_DE_DIAS * 86_400_000) {
    return fail("validation_failed", t(`The period can't be longer than ${MAXIMO_DE_DIAS} days.`), 422, {
      requestId,
    });
  }

  const supabase = await createClient();

  // O miolo mora em `lib/agenda/consulta.ts` porque as ferramentas MCP precisam
  // do MESMO cálculo sem ter request nem cookie.
  const consulta = await horariosLivresDaOrg(supabase, activeOrg.orgId, {
    eventTypeId: parsed.data.event_type_id,
    eventTypeSlug: null,
    ownerUserId: parsed.data.owner_user_id ?? null,
    de,
    ate,
    agora: new Date(),
    // A duração escolhida na tela; ausente = a do serviço. O motor usa o valor
    // para exigir o tamanho certo livre em cada slot (issue #3709).
    duracaoMin: parsed.data.duracao_minutos ?? null,
  });

  if (!consulta.ok) {
    // O consumidor desta rota é a TELA DO OPERADOR, então vai o motivo com o
    // nome do campo.
    const status: Record<CodigoDeRecusaDaConsulta, { codigo: string; http: number }> = {
      tipo_desconhecido: { codigo: "not_found", http: 404 },
      tipo_desativado: { codigo: "validation_failed", http: 422 },
      sem_responsavel: { codigo: "validation_failed", http: 422 },
      jornada_mal_configurada: { codigo: "validation_failed", http: 422 },
      erro_interno: { codigo: "internal_error", http: 500 },
    };
    const { codigo, http } = status[consulta.codigo];
    return fail(codigo, t(consulta.motivoParaOperador), http, { requestId });
  }

  return ok(
    {
      slots: consulta.slots.map((s) => ({
        inicio: s.inicio.toISOString(),
        fim: s.fim.toISOString(),
      })),
      fuso_da_regra: consulta.fusoDaRegra,
      // "Não publiquei meus horários" e "não tenho vaga" chegam como a mesma
      // lista vazia se a tela não puder distingui-los (DECISÃO 1.1).
      publicou_horarios: consulta.publicouHorarios,
      // O fuso não foi escolhido por ninguém: veio do default. A tela precisa
      // poder pedir que a pessoa confirme, porque a IA oferece horário com ele.
      fuso_suposto: consulta.fusoSuposto,
      // Fechado na ação, aberto na informação: o horário fica bloqueado, e a
      // tela pode dizer desde quando a agenda conectada parou de atualizar.
      fontes_defasadas: consulta.fontesDefasadas,
      google_cobertura_parcial: consulta.googleCoberturaParcial,
      // Diferente de `fontes_defasadas`: lá a conexão já trouxe eventos e parou
      // de atualizar;
      agenda_externa_nunca_lida: consulta.agendaExternaNuncaLida,
      ...(consulta.servico ? { servico: consulta.servico } : {}),
    },
    { requestId },
  );
}

