import { z } from "zod";


export const proposalItemSchema = z.object({
  id: z.string().uuid().optional(),
  product_id: z.string().uuid().nullable(),
  descricao: z.string().trim().min(1).max(500),
  quantidade: z.number().positive(),
  preco_unitario_cents: z.number().int().nonnegative().nullable(),
  desconto_cents: z.number().int().nonnegative().default(0),
  position: z.number(),
});

export const proposalCreateSchema = z.object({
  lead_id: z.string().uuid(),
  titulo: z.string().trim().min(1).max(200),
  condicoes: z.string().max(4000).nullable().optional(),
  valid_until: z.string().date().nullable().optional(),
  itens: z.array(proposalItemSchema).default([]),
});
export type ProposalCreateInput = z.infer<typeof proposalCreateSchema>;
