
import { z } from "zod";

import type { McpToolDefinition } from "../types";
import { searchWithRelaxation } from "@/lib/catalogo/busca";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { formatCents } from "@/lib/money";



const requestedInputShape = {
  contact_id: z.string().uuid().describe("The customer whose orders you want to see."),
  limite: z.number().int().min(1).max(20).optional().default(10),
};

export const crmListContactOrders: McpToolDefinition<typeof requestedInputShape> = {
  name: "crm_list_contact_orders",
  description:
    "Lists a contact's orders, from most recent to oldest, with status, amount, payment method, delivery status and tracking code. Use it before promising a time frame or repeating an offer: the customer may have already bought. In a support conversation, it returns only the orders of this conversation's contact.",
  inputSchema: requestedInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {

    if (ctx.contatoDoTurno && input.contact_id !== ctx.contatoDoTurno) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — the orders of a customer who isn't this conversation's aren't yours to see; carry on the conversation with whoever is talking.",
      };
    }
    const { data, error } = await ctx.supabase
      .from("orders")
      .select(
        "id, external_id, external_provider, status, total_cents, currency, payment_method, fulfillment_status, tracking_code, ordered_at, is_anonymized",
      )
      .eq("organization_id", ctx.organizationId)
      .eq("contact_id", input.contact_id)
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(input.limite);

    if (error) throw new Error(`listar_pedidos_falhou: ${error.message}`);

    return {
      pedidos: (data ?? []).map((p) => ({
        ...p,
        // Pedido anonimizado por LGPD continua contando para histórico, mas o

        ...(p.is_anonymized ? { aviso: "order anonymized at the data subject's request" } : {}),
      })),
    };
  },
};



const productsInputShape = {
  termo: z
    .string()
    .trim()
    .min(2)
    .describe("what the person said — it can be the name, the brand, the code or all of them together"),
  limite: z.number().int().min(1).max(20).optional().default(8),
  somente_disponiveis: z.boolean().optional().default(true),
};



const SIZE_OF_PAGE = 1000;


const PAGES_MAXIMUM = 10;

export function avisosDaBusca(input: { empate: boolean; ignorados: readonly string[] }): string {
  const notices: string[] = [];
  if (input.ignorados.length > 0) {
    notices.push(
      `there's no product with ${input.ignorados.join(" nem ")} in this store's catalog. What's here was found IGNORING that number. If it was the capacity, size or model the person asked for, say the store doesn't have that option — DON'T reply with these prices as if they were what they asked for. If it was a quantity or budget, carry on normally.`,
    );
  }
  if (input.empate) {
    notices.push(
      "more than one product equally matches what the person said, and their prices are different. Ask which one before giving a price.",
    );
  }
  return notices.join(" ");
}

/**
 * O vocabulário fechado do vazio desta busca. Quem contar "não achei" depois —
 * por loja, por termo — conta por estes valores, não por texto de mensagem.
 */
export type MotivoDeVazio = "sem_estoque" | "varredura_parcial" | "nao_encontrado";


export function motivoDoVazioDaBusca(result: unknown): string | null {
  if (result === null || typeof result !== "object") return null;
  const r = result as { produtos?: unknown; motivo?: unknown };
  if (!Array.isArray(r.produtos) || r.produtos.length > 0) return null;
  return typeof r.motivo === "string" && r.motivo.length > 0 ? r.motivo : null;
}

export const crmSearchProducts: McpToolDefinition<typeof productsInputShape> = {
  name: "crm_search_products",
  description:
    "Searches the store's catalog and returns the EXACT PRICE, what's available and each product's code. Use it ALWAYS when the person asks for a price, and reply with the value that comes back here — never with a value you remember or estimate: a wrong price told to a customer is a promise the store will have to keep or undo. Pass what the person wrote, the way they wrote it: the search understands typos ('ifone') and finds by brand, category or code. ⚠️ IF MORE THAN ONE product comes back with `empate: true`, DON'T choose on your own — both equally match what they said, and the difference between them is the price. Ask which one. An empty list only means the store doesn't have the item when the search managed to scan the WHOLE catalog: if the response says the scan was partial, don't claim the store doesn't have it — say you'll confirm with the team. In any case, don't make up a price and never make up a value you remember. A product with `fotos` has a photo saved: when presenting it, pass its `codigo` in `produto_codigo` in send_message, and the photo goes along with the text.",
  inputSchema: productsInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  // Vazio aqui não é sucesso: `produtos: []` com motivo é "não achei" e passa a

  motivoDoVazio: motivoDoVazioDaBusca,


  termoBuscado: (input) => (input.termo.trim().length > 0 ? input.termo.trim() : null),
  handler: async (input, ctx) => {
    // Traz os ativos da org e pontua em memória. A busca por token (palavra

    const rows: unknown[] = [];
    let total: number | null = null;
    let reachedOEnd = false;
    for (let page = 0; page < PAGES_MAXIMUM; page++) {
      const from = page * SIZE_OF_PAGE;
      const { data: batch, error, count } = await ctx.supabase
        .from("catalog_products")
        .select(
          "id, codigo, nome, descricao, marca, categoria, capacidade, preco_cents, moeda, controla_estoque, quantidade, ativo, fotos",
          { count: "exact" },
        )
        .eq("organization_id", ctx.organizationId)
        .eq("ativo", true)


        .order("codigo", { ascending: true })
        .range(from, from + SIZE_OF_PAGE - 1);

      if (error) throw new Error(`buscar_produtos_falhou: ${error.message}`);
      if (count !== null) total = count;
      const received = batch ?? [];
      rows.push(...received);
      // Página vazia = não há mais nada. Vale mesmo sem count.
      if (received.length === 0) {
        reachedOEnd = true;
        break;
      }
      // Com count, dá para parar sem gastar a ida que confirmaria o vazio —

      if (total !== null && rows.length >= total) {
        reachedOEnd = true;
        break;
      }
    }

    const data = rows;


    const scanPartial = !reachedOEnd;

    type Row = {
      id: string;
      codigo: string;
      nome: string;
      descricao: string | null;
      marca: string | null;
      categoria: string | null;
      capacidade: string | null;
      preco_cents: number;
      moeda: string;
      controla_estoque: boolean;
      quantidade: number;
      fotos: string[] | null;
    };


    const capacityEnabled = (await capacidadesDaOrganizacao(ctx.supabase, ctx.organizationId)).includes(
      "capacidade_do_produto",
    );
    const products: Row[] = capacityEnabled
      ? (data as Row[])
      : (data as Row[]).map((row) => ({ ...row, capacidade: null }));

    const { achados: found, ignorados: ignored } = searchWithRelaxation(products, input.termo);



    const available = input.somente_disponiveis
      ? found.filter((a) => !a.produto.controla_estoque || a.produto.quantidade > 0)
      : found;

    const top = available.slice(0, input.limite);

    if (top.length === 0) {
      if (found.length > 0) {
        return {
          produtos: [],
          // Existe, mas ninguém pode comprar. Para a auditoria isto é vazio

          motivo: "sem_estoque" satisfies MotivoDeVazio,
          mensagem:
            "that product exists in the catalog, but it's out of stock. Don't promise: offer to let them know when it arrives.",
        };
      }


      return {
        produtos: [],
        // Os dois vazios NÃO são o mesmo vazio, e a auditoria agora os separa:

        motivo: (scanPartial ? "varredura_parcial" : "nao_encontrado") satisfies MotivoDeVazio,
        mensagem: scanPartial
          ? `I didn't find it among the ${rows.length} products I was able to look up, and ${(total === null
              ? "the server didn't report how many products this store's catalog has in total: I don't know. "
              : `this store's catalog has ${total}. `)}DON'T say the store doesn't have it — say you'll confirm with the team. If the person knows the exact code or name, ask for it: with it the search finds it.`
          : "there's nothing with that name in the store's catalog. Don't make up a price — say you'll confirm with the team.",
      };
    }



    const tie = top.length > 1 && top[0]!.nota === top[1]!.nota;

    const message = avisosDaBusca({ empate: tie, ignorados: ignored });

    return {
      produtos: top.map(({ produto: product }) => ({
        codigo: product.codigo,
        nome: product.nome,
        preco: formatCents(product.preco_cents, product.moeda),
        preco_cents: product.preco_cents,
        ...(product.marca ? { marca: product.marca } : {}),
        ...(product.descricao ? { descricao: product.descricao } : {}),
        ...(product.capacidade ? { capacidade: product.capacidade } : {}),
        disponivel: !product.controla_estoque || product.quantidade > 0,


        ...(product.fotos && product.fotos.length > 0 ? { fotos: product.fotos.length } : {}),
      })),
      empate: tie,


      ...(ignored.length > 0 ? { numeros_ignorados: ignored } : {}),
      ...(message ? { mensagem: message } : {}),
    };
  },
};
