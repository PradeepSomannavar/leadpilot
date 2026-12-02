
import { z } from "zod";


export const CAMPANHAS_VIVAS = [
  "draft",
  "preparing",
  "ready",
  "scheduled",
  "running",
  "paused",
] as const;

export const filtroDeAudienciaSchema = z
  .strictObject({

    com_todas_tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),

    com_alguma_tag: z.array(z.string().trim().min(1).max(40)).max(10).default([]),

    sem_tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),


    funis: z.array(z.string().uuid()).max(20).default([]),

    etapas: z.array(z.string().uuid()).max(50).default([]),

    responsaveis: z.array(z.string().uuid()).max(50).default([]),

    situacoes_do_negocio: z.array(z.enum(["open", "won", "lost"])).max(3).default([]),


    sem_interacao_ha_dias: z.number().int().min(1).max(3650).nullable().default(null),

    com_interacao_ha_dias: z.number().int().min(0).max(3650).nullable().default(null),

    cadastrado_de: z.string().datetime().nullable().default(null),
    cadastrado_ate: z.string().datetime().nullable().default(null),

    origens: z.array(z.string().trim().min(1).max(40)).max(20).default([]),


    incluir_contatos: z.array(z.string().uuid()).max(5000).default([]),

    excluir_contatos: z.array(z.string().uuid()).max(5000).default([]),


    limite: z.number().int().min(1).max(5000).default(500),
  })
  .refine(
    (f) =>
      f.com_todas_tags.length > 0 ||
      f.com_alguma_tag.length > 0 ||
      f.sem_tags.length > 0 ||
      f.funis.length > 0 ||
      f.etapas.length > 0 ||
      f.responsaveis.length > 0 ||
      f.situacoes_do_negocio.length > 0 ||
      f.origens.length > 0 ||
      f.sem_interacao_ha_dias !== null ||
      f.com_interacao_ha_dias !== null ||
      f.cadastrado_de !== null ||
      f.cadastrado_ate !== null ||
      f.incluir_contatos.length > 0,
    { message: "Choose at least one criterion — an audience without a selection can't be checked." },
  );

export type FiltroDeAudiencia = z.infer<typeof filtroDeAudienciaSchema>;


export const FILTRO_VAZIO = {
  com_todas_tags: [],
  com_alguma_tag: [],
  sem_tags: [],
  funis: [],
  etapas: [],
  responsaveis: [],
  situacoes_do_negocio: [],
  sem_interacao_ha_dias: null,
  com_interacao_ha_dias: null,
  cadastrado_de: null,
  cadastrado_ate: null,
  origens: [],
  incluir_contatos: [],
  excluir_contatos: [],
  limite: 500,
} satisfies FiltroDeAudiencia;


export function usaNegocio(filter: FiltroDeAudiencia): boolean {
  return (
    filter.funis.length > 0 ||
    filter.etapas.length > 0 ||
    filter.responsaveis.length > 0 ||
    filter.situacoes_do_negocio.length > 0
  );
}


export function limiteDeSilencio(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}
