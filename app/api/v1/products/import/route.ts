import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/products/import — o catálogo a partir da planilha que a loja já tem. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { comIdDaRequisicao, fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { chaveDoCodigo, lerPlanilha, type ErroDaLinha } from "@/lib/catalogo/planilha";
import { guardarFotosPorUrl } from "@/lib/catalogo/fotos-por-url";
import { apagarDoBucket } from "@/lib/catalogo/fotos-no-bucket";
import { traduzir } from "@/lib/i18n/dicionario";
import { CSV_MAX_BYTES, CSV_MAX_DATA_ROWS, decodificarCsv } from "@/lib/contacts/csv";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { COLUNAS_DO_PRODUTO } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Lote grande o bastante para uma planilha de loja caber em 3 idas ao banco. */
const LOTE = 200;

/** O teto de linhas por resposta do PostgREST (`max_rows` em `supabase/config.toml`). */
const PAGINA = 1000;

/**
 * A linha da planilha acompanha o produto até o insert — é o que permite dizer
 * QUAL linha o banco recusou —, mas não é coluna da tabela.
 */
function semALinha<T extends { linha: number }>({ linha: _linha, ...resto }: T): Omit<T, "linha"> {
  return resto;
}

interface ResumoDaImportacao {
  total_linhas: number;
  criados: number;
  atualizados: number;
  /** Quantos produtos tiveram a descrição escrita pela planilha. */
  descricoes: number;
  erros: ErroDaLinha[];
  colunas_ignoradas: string[];
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Preço de venda é escrita de gestão: o mesmo papel do POST unitário.
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  // 64 KB de folga para o envelope multipart; o tamanho do CSV é conferido abaixo.
  const corpo = await lerCorpoComTeto(req, CSV_MAX_BYTES + 64 * 1024, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
  });
  if (!corpo.ok) return corpo.response;

  let arquivo: File;
  try {
    const form = await corpo.corpo.formData();
    const f = form.get("file");
    if (!(f instanceof File)) throw new Error("no file");
    arquivo = f;
  } catch {
    return fail("validation_failed", t("Send the file in the 'file' field."), 422, { requestId });
  }

  const nome = arquivo.name ?? "";
  const tipoOk =
    nome.toLowerCase().endsWith(".csv") ||
    arquivo.type === "text/csv" ||
    arquivo.type === "application/vnd.ms-excel";
  if (!tipoOk) {
    return fail(
      "validation_failed",
      t("Unsupported format — send a .csv file. In Excel, use 'Save As' → 'CSV UTF-8'."),
      422,
      { requestId },
    );
  }
  if (arquivo.size > CSV_MAX_BYTES) {
    return fail(
      "validation_failed",
      t("File larger than ") + `${Math.floor(CSV_MAX_BYTES / 1024 / 1024)}MB.`,
      413,
      { requestId },
    );
  }

  // Os BYTES, não `arquivo.text()`: o Excel em pt-BR exporta cp1252 e
  // `File.text()` decodifica sempre como UTF-8 — o nome entrava corrompido no …
  const decodificado = decodificarCsv(await arquivo.arrayBuffer());
  if ("erro" in decodificado) {
    return fail("validation_failed", t(decodificado.erro), 422, { requestId });
  }
  const supabase = await createClient();
  const lido = lerPlanilha(decodificado.texto, t, {
    capacidade: (await capacidadesDaOrganizacao(supabase, orgId)).includes("capacidade_do_produto"),
  });
  // Problema do ARQUIVO (falta a coluna de preço) é 422 com a frase inteira —
  // e não um relatório com 300 erros idênticos.
  if ("erro" in lido) return fail("validation_failed", lido.erro, 422, { requestId });

  const totalLinhas = lido.produtos.length + lido.erros.length;
  if (totalLinhas > CSV_MAX_DATA_ROWS) {
    return fail(
      "validation_failed",
      `${t("Maximum of")} ${CSV_MAX_DATA_ROWS} ${t("products per import — split the spreadsheet.")}`,
      422,
      { requestId },
    );
  }
  if (lido.produtos.length === 0) {
    return ok(
      {
        total_linhas: totalLinhas,
        criados: 0,
        atualizados: 0,
        descricoes: 0,
        erros: lido.erros,
        colunas_ignoradas: lido.colunasIgnoradas,
      } satisfies ResumoDaImportacao,
      { requestId },
    );
  }

  // Os códigos já cadastrados na organização servem a duas coisas.
  /** O que já está gravado: `id` e `fotos` além do código. */
  const conhecidos: Array<{ id: string; codigo: string; fotos: string[] | null }> = [];
  // Avança pelo que VEIO, não pelo que pediu, e para na página vazia: uma
  // instalação com `max_rows` menor que a página não fica com o catálogo cortado.
  for (;;) {
    const { data, error } = await supabase
      .from("catalog_products")
      .select("id, codigo, fotos")
      .eq("organization_id", orgId)
      .order("codigo")
      .range(conhecidos.length, conhecidos.length + PAGINA - 1);
    // Sem o catálogo atual não há como saber quem é repetido: seguir gravaria
    // exatamente a duplicata que esta conferência existe para impedir.
    if (error) {
      return fail(
        "internal_error",
        t("Couldn't check what's already saved, so nothing was changed. Try again in a moment."),
        500,
        { requestId },
      );
    }
    if (!data || data.length === 0) break;
    conhecidos.push(...(data as Array<{ id: string; codigo: string; fotos: string[] | null }>));
  }
  const cadastrados = conhecidos.map((r) => r.codigo);
  const antigos = new Set(cadastrados);
  const idPorCodigo = new Map(conhecidos.map((r) => [r.codigo, r.id]));
  const fotosPorCodigo = new Map(conhecidos.map((r) => [r.codigo, r.fotos ?? []]));
  const porChave = new Map<string, string[]>();
  for (const codigo of cadastrados) {
    const chave = chaveDoCodigo(codigo);
    porChave.set(chave, [...(porChave.get(chave) ?? []), codigo]);
  }

  const erros: ErroDaLinha[] = [...lido.erros];
  const aceitos = lido.produtos.filter((p) => {
    if (antigos.has(p.codigo)) return true;
    const outraCaixa = porChave.get(chaveDoCodigo(p.codigo));
    if (!outraCaixa) return true;
    erros.push({
      linha: p.linha,
      motivo:
        `"${p.codigo}"` +
        t(": this code is already in the catalog, written ") +
        outraCaixa.map((c) => `"${c}"`).join(", ") +
        t(". Upper and lower case don't change the code — write it the same way as in the catalog to update the product."),
    });
    return false;
  });
  let gravados = 0;
  /** Os códigos que REALMENTE entraram — a limpeza das fotos antigas depende disso. */
  const gravadosPorCodigo = new Set<string>();

  // A moeda vem da organização, igual ao cadastro manual — mas só entra na
  // linha de produto NOVO.
  const moeda = await moedaDaOrganizacao(supabase, orgId);

  const base = (p: (typeof lido.produtos)[number]) => ({
    linha: p.linha,
    organization_id: orgId,
    codigo: p.codigo,
    nome: p.nome,
    preco_cents: p.preco_cents,
    custo_cents: p.custo_cents,
    marca: p.marca ?? null,
    categoria: p.categoria ?? null,
    ...(p.capacidade !== undefined ? { capacidade: p.capacidade } : {}),
    controla_estoque: p.controla_estoque,
    quantidade: p.quantidade,
    origem: "planilha",
  });

  /**
   * O caminho no bucket é `<org>/<produto>/<uuid>.<ext>`: sem o id do produto
   * não há onde guardar.
   */
  const preparadas: Array<(typeof lido.produtos)[number] & { fotos?: string[]; id?: string }> = [];
  for (const p of aceitos) {
    if (!p.fotos || p.fotos.length === 0) {
      preparadas.push(p);
      continue;
    }
    const idExistente = idPorCodigo.get(p.codigo);
    const produtoId = idExistente ?? randomUUID();
    const guardadas = await guardarFotosPorUrl({ orgId, produtoId, urls: p.fotos, t });
    if (!guardadas.ok) {
      erros.push({ linha: p.linha, motivo: guardadas.motivo });
      continue;
    }
    preparadas.push(
      idExistente
        ? { ...p, fotos: guardadas.caminhos }
        : { ...p, id: produtoId, fotos: guardadas.caminhos },
    );
  }

  const paraGravar = preparadas.map((p) => {
    const existente = antigos.has(p.codigo);
    return {
      ...base(p),
      ...(existente ? {} : { moeda }),
      ...(p.id ? { id: p.id } : {}),
      ...(p.fotos ? { fotos: p.fotos } : {}),
    };
  });

  /** Grava um grupo de shape uniforme, em lotes, com reteste linha a linha no que falhar. */
  async function gravarEmLotes(
    itens: typeof paraGravar,
    modo: "upsert" | "insert",
  ): Promise<void> {
    const enviar = (linhas: Array<Record<string, unknown>>) =>
      modo === "insert"
        ? supabase.from("catalog_products").insert(linhas)
        : supabase.from("catalog_products").upsert(linhas, { onConflict: "organization_id,codigo" });

    for (let i = 0; i < itens.length; i += LOTE) {
      const lote = itens.slice(i, i + LOTE);
      const { error } = await enviar(lote.map(semALinha));

      if (!error) {
        gravados += lote.length;
        for (const linha of lote) gravadosPorCodigo.add(linha.codigo);
        continue;
      }

      // O lote é tudo-ou-nada. Uma linha ruim não pode derrubar as outras 199, e
      // o relatório precisa nomear QUAL linha — então o lote que falhou é …
      for (const produto of lote) {
        const { error: individual } = await enviar([semALinha(produto)]);
        if (individual) {
          erros.push({ linha: produto.linha, motivo: `"${produto.nome}": ${individual.message}` });
          continue;
        }
        gravados += 1;
        gravadosPorCodigo.add(produto.codigo);
      }
    }
  }

  /**
   * O grupo `novo+foto` NÃO é upsert: o `id` que ele carrega é o da pasta da
   * foto, e num upsert a chave presente também é escrita no `DO UPDATE` — um …
   */
  const grupos = new Map<string, typeof paraGravar>();
  for (const linha of paraGravar) {
    const chave = `${antigos.has(linha.codigo) ? "existente" : "novo"}${"fotos" in linha ? "+foto" : ""}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), linha]);
  }
  for (const [chave, linhas] of grupos) {
    await gravarEmLotes(linhas, chave === "novo+foto" ? "insert" : "upsert");
  }

  // A foto que a planilha substituiu sai do bucket — a mesma limpeza que o PUT
  // da tela faz. Só de quem REALMENTE entrou:
  for (const p of preparadas) {
    if (!p.fotos || !gravadosPorCodigo.has(p.codigo)) continue;
    const id = p.id ?? idPorCodigo.get(p.codigo);
    if (!id) continue;
    const antigas = (fotosPorCodigo.get(p.codigo) ?? []).filter((c) => !p.fotos!.includes(c));
    await apagarDoBucket(orgId, id, antigas, requestId);
  }

  // A descrição, num passo À PARTE e só onde a célula trouxe texto (ver o topo
  // do arquivo): nunca no upsert, que a apagaria de quem reimporta sem ela.
  let descricoes = 0;
  for (const p of preparadas) {
    if (!p.descricao || !gravadosPorCodigo.has(p.codigo)) continue;
    const { error } = await supabase
      .from("catalog_products")
      .update({ descricao: p.descricao })
      .eq("organization_id", orgId)
      .eq("codigo", p.codigo);
    if (error) erros.push({ linha: p.linha, motivo: `"${p.nome}": ${error.message}` });
    else descricoes += 1;
  }

  const existentes = paraGravar.filter((p) => antigos.has(p.codigo));
  // Linha recusada pelo banco não conta como atualizada nem desconta um novo
  // que entrou. O mesmo conjunto já governa a descrição e a troca das fotos.
  const atualizados = existentes.filter((p) => gravadosPorCodigo.has(p.codigo)).length;
  const criados = Math.max(0, gravados - atualizados);

  await audit({
    organizationId: orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.imported",
    resourceType: "catalog_products",
    resourceId: null,
    requestId,
    metadata: {
      actor_type: "user",
      total_linhas: totalLinhas,
      criados,
      atualizados,
      descricoes,
      erros: erros.length,
    },
  });

  return ok(
    {
      total_linhas: totalLinhas,
      criados,
      atualizados,
      descricoes,
      erros,
      colunas_ignoradas: lido.colunasIgnoradas,
    } satisfies ResumoDaImportacao,
    { requestId },
  );
}

/** GET devolve o modelo de planilha, para a pessoa não ter de adivinhar as colunas. */
export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;

  const modelo = [
    "codigo,nome,marca,categoria,preco,custo,estoque,descricao,foto",
    'IP15-128,iPhone 15 128GB,Apple,Celular,5499.00,4100.00,3,"Tela de 6,1 polegadas, 128 GB",',
    "PERF-212,212 VIP Men 100ml,Carolina Herrera,Perfume,449.90,280.00,7,,",
  ].join("\n");

  return comIdDaRequisicao(new Response(`﻿${modelo}\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="modelo-catalogo.csv"',
      "x-request-id": requestId,
    },
  }), requestId);
}
