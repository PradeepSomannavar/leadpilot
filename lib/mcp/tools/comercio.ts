/** Capacidades de COMÉRCIO — o que o cliente já comprou e o que existe à venda. */
import { z } from "zod";

import type { McpToolDefinition } from "../types";
import { buscarComRelaxamento } from "@/lib/catalogo/busca";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { formatCents } from "@/lib/money";

// pedidos de um cliente

const pedidosInputShape = {
  contact_id: z.string().uuid().describe("The customer whose orders you want to see."),
  limite: z.number().int().min(1).max(20).optional().default(10),
};

export const crmListContactOrders: McpToolDefinition<typeof pedidosInputShape> = {
  name: "crm_list_contact_orders",
  description:
    "Lists a contact's orders, from most recent to oldest, with status, amount, payment method, delivery status and tracking code. Use it before promising a time frame or repeating an offer: the customer may have already bought. In a support conversation, it returns only the orders of this conversation's contact.",
  inputSchema: pedidosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // A mesma recusa de `crm_get_contact` (#2158), e ANTES da consulta:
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
        // conteúdo não volta:
        ...(p.is_anonymized ? { aviso: "order anonymized at the data subject's request" } : {}),
      })),
    };
  },
};

// buscar no catálogo

const produtosInputShape = {
  termo: z
    .string()
    .trim()
    .min(2)
    .describe("what the person said — it can be the name, the brand, the code or all of them together"),
  limite: z.number().int().min(1).max(20).optional().default(8),
  somente_disponiveis: z.boolean().optional().default(true),
};

/** O aviso que a busca manda junto com o resultado. */
/** Tamanho da página da varredura do catálogo. */
const TAMANHO_DA_PAGINA = 1000;

/** Teto DECLARADO da varredura: 10 páginas = 10 000 produtos. */
const PAGINAS_MAXIMAS = 10;

export function avisosDaBusca(input: { empate: boolean; ignorados: readonly string[] }): string {
  const avisos: string[] = [];
  if (input.ignorados.length > 0) {
    avisos.push(
      `there's no product with ${input.ignorados.join(" nem ")} in this store's catalog. What's here was found IGNORING that number. If it was the capacity, size or model the person asked for, say the store doesn't have that option — DON'T reply with these prices as if they were what they asked for. If it was a quantity or budget, carry on normally.`,
    );
  }
  if (input.empate) {
    avisos.push(
      "more than one product equally matches what the person said, and their prices are different. Ask which one before giving a price.",
    );
  }
  return avisos.join(" ");
}

/**
 * O vocabulário fechado do vazio desta busca. Quem contar "não achei" depois —
 * por loja, por termo — conta por estes valores, não por texto de mensagem.
 */
export type MotivoDeVazio = "sem_estoque" | "varredura_parcial" | "nao_encontrado";

/** "Não achei" NÃO é sucesso. */
export function motivoDoVazioDaBusca(resultado: unknown): string | null {
  if (resultado === null || typeof resultado !== "object") return null;
  const r = resultado as { produtos?: unknown; motivo?: unknown };
  if (!Array.isArray(r.produtos) || r.produtos.length > 0) return null;
  return typeof r.motivo === "string" && r.motivo.length > 0 ? r.motivo : null;
}

export const crmSearchProducts: McpToolDefinition<typeof produtosInputShape> = {
  name: "crm_search_products",
  description:
    "Searches the store's catalog and returns the EXACT PRICE, what's available and each product's code. Use it ALWAYS when the person asks for a price, and reply with the value that comes back here — never with a value you remember or estimate: a wrong price told to a customer is a promise the store will have to keep or undo. Pass what the person wrote, the way they wrote it: the search understands typos ('ifone') and finds by brand, category or code. ⚠️ IF MORE THAN ONE product comes back with `empate: true`, DON'T choose on your own — both equally match what they said, and the difference between them is the price. Ask which one. An empty list only means the store doesn't have the item when the search managed to scan the WHOLE catalog: if the response says the scan was partial, don't claim the store doesn't have it — say you'll confirm with the team. In any case, don't make up a price and never make up a value you remember. A product with `fotos` has a photo saved: when presenting it, pass its `codigo` in `produto_codigo` in send_message, and the photo goes along with the text.",
  inputSchema: produtosInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  // Vazio aqui não é sucesso: `produtos: []` com motivo é "não achei" e passa a
  // ser auditado como falha, para o painel parar de dizer "nenhuma falha" …
  motivoDoVazio: motivoDoVazioDaBusca,
  // O que a pessoa escreveu vai junto do registro: é o que deixa o painel
  // contar "não achei POR TERMO" — a lista de compras do dono da loja (issue …
  termoBuscado: (input) => (input.termo.trim().length > 0 ? input.termo.trim() : null),
  handler: async (input, ctx) => {
    // Traz os ativos da org e pontua em memória. A busca por token (palavra
    // difusa, número exato) não é exprimível num `ilike` — e é ela que impede o …
    const linhas: unknown[] = [];
    let total: number | null = null;
    let alcancouOFim = false;
    for (let pagina = 0; pagina < PAGINAS_MAXIMAS; pagina++) {
      const de = pagina * TAMANHO_DA_PAGINA;
      const { data: lote, error, count } = await ctx.supabase
        .from("catalog_products")
        .select(
          "id, codigo, nome, descricao, marca, categoria, capacidade, preco_cents, moeda, controla_estoque, quantidade, ativo, fotos",
          { count: "exact" },
        )
        .eq("organization_id", ctx.organizationId)
        .eq("ativo", true)
        // Ordem estável e única: o corte, quando houver, é reproduzível — e a
        // paginação por `range` só é correta sobre uma ordem determinística.
        .order("codigo", { ascending: true })
        .range(de, de + TAMANHO_DA_PAGINA - 1);

      if (error) throw new Error(`buscar_produtos_falhou: ${error.message}`);
      if (count !== null) total = count;
      const recebidas = lote ?? [];
      linhas.push(...recebidas);
      // Página vazia = não há mais nada. Vale mesmo sem count.
      if (recebidas.length === 0) {
        alcancouOFim = true;
        break;
      }
      // Com count, dá para parar sem gastar a ida que confirmaria o vazio —
      // que é o caso da esmagadora maioria das lojas, pequenas e numa página só.
      if (total !== null && linhas.length >= total) {
        alcancouOFim = true;
        break;
      }
    }

    const data = linhas;
    // A varredura foi parcial? Isso é o que separa "não achei no que varri" de
    // "a loja não tem" — e só a segunda pode ser dita ao cliente.
    const varreduraParcial = !alcancouOFim;

    type Linha = {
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

    // Desligada na empresa, a capacidade guardada não pontua nem sai na resposta.
    const capacidadeLigada = (await capacidadesDaOrganizacao(ctx.supabase, ctx.organizationId)).includes(
      "capacidade_do_produto",
    );
    const produtos: Linha[] = capacidadeLigada
      ? (data as Linha[])
      : (data as Linha[]).map((linha) => ({ ...linha, capacidade: null }));

    const { achados, ignorados } = buscarComRelaxamento(produtos, input.termo);

    // `controla_estoque` é o conserto de uma armadilha da versão anterior, que
    // filtrava por quantidade sempre:
    const disponiveis = input.somente_disponiveis
      ? achados.filter((a) => !a.produto.controla_estoque || a.produto.quantidade > 0)
      : achados;

    const topo = disponiveis.slice(0, input.limite);

    if (topo.length === 0) {
      if (achados.length > 0) {
        return {
          produtos: [],
          // Existe, mas ninguém pode comprar. Para a auditoria isto é vazio
          // declarado — "não achei um produto que dê para vender" —, não sucesso.
          motivo: "sem_estoque" satisfies MotivoDeVazio,
          mensagem:
            "that product exists in the catalog, but it's out of stock. Don't promise: offer to let them know when it arrives.",
        };
      }
      // Afirmar ausência exige ter varrido o catálogo inteiro. Sobre uma
      // amostra, a frase honesta é outra — e ela leva o agente a uma conduta …
      return {
        produtos: [],
        // Os dois vazios NÃO são o mesmo vazio, e a auditoria agora os separa:
        // varredura parcial é "não sei", ausência é "não tem" (#484).
        motivo: (varreduraParcial ? "varredura_parcial" : "nao_encontrado") satisfies MotivoDeVazio,
        mensagem: varreduraParcial
          ? `I didn't find it among the ${linhas.length} products I was able to look up, and ${(total === null
              ? "the server didn't report how many products this store's catalog has in total: I don't know. "
              : `this store's catalog has ${total}. `)}DON'T say the store doesn't have it — say you'll confirm with the team. If the person knows the exact code or name, ask for it: with it the search finds it.`
          : "there's nothing with that name in the store's catalog. Don't make up a price — say you'll confirm with the team.",
      };
    }

    // Empate é o sinal de que a pessoa precisa escolher. Ex.: "iphone 15 pro 256"
    // casa o Pro e o Pro Max igualmente, e a diferença entre eles é o preço.
    const empate = topo.length > 1 && topo[0]!.nota === topo[1]!.nota;

    const mensagem = avisosDaBusca({ empate, ignorados });

    return {
      produtos: topo.map(({ produto }) => ({
        codigo: produto.codigo,
        nome: produto.nome,
        preco: formatCents(produto.preco_cents, produto.moeda),
        preco_cents: produto.preco_cents,
        ...(produto.marca ? { marca: produto.marca } : {}),
        ...(produto.descricao ? { descricao: produto.descricao } : {}),
        ...(produto.capacidade ? { capacidade: produto.capacidade } : {}),
        disponivel: !produto.controla_estoque || produto.quantidade > 0,
        // Quantas fotos, e não quais: o caminho é vocabulário interno e a URL
        // assinada expira.
        ...(produto.fotos && produto.fotos.length > 0 ? { fotos: produto.fotos.length } : {}),
      })),
      empate,
      // Relaxamento é o irmão do empate: nos dois a busca sabe que a resposta
      // NÃO é exatamente o que foi pedido, e nos dois quem decide é a pessoa. …
      ...(ignorados.length > 0 ? { numeros_ignorados: ignorados } : {}),
      ...(mensagem ? { mensagem } : {}),
    };
  },
};
