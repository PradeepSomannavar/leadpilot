/** O PRÉ-VOO DA DEFINIÇÃO APROVADA, PARA QUALQUER CANAL. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { linhaDoEspelho } from "./linha-do-espelho";
import { missingSlots } from "./meta/build-components";
import { bindingState } from "./meta/template-binding";
import { deriveTemplateContract, type TemplateContract } from "./meta/template-contract";

export interface PedidoDeDefinicao {
  organizationId: string;
  /** A conexão dona da definição. */
  channelSessionId: string | null;
  name: string;
  language: string;
  values: Record<string, string>;
}

/**
 * Lança com uma frase acionável quando a definição não serve. Silêncio é
 * aprovação.
 */
export async function conferirDefinicao(
  db: SupabaseClient,
  pedido: PedidoDeDefinicao,
): Promise<TemplateContract | null> {
  if (!pedido.name || !pedido.language) {
    throw new Error("template_incompleto: name and language are required in type=template");
  }

  // A linha desta conexão, ou a do canal oficial (gravada sem conexão). Sem o
  // segundo passo, o canal oficial nunca era conferido:
  const { data, error } = await linhaDoEspelho(
    db,
    "name, language, status, contract_hash, components, parameter_format",
    pedido,
  );

  // Falha de leitura não é definição inválida. Barrar aqui trocaria um envio
  // que ia dar certo por um erro nosso.
  if (error) return null;

  const linha = data as {
    name: string;
    language: string;
    status: string;
    contract_hash: string;
    components: unknown;
    parameter_format?: string;
  } | null;

  // Não espelhada: deixa passar. Ver o cabeçalho.
  if (!linha) return null;

  const estado = bindingState(
    {
      name: pedido.name,
      language: pedido.language,
      contractHash: linha.contract_hash,
      values: pedido.values,
    },
    {
      name: linha.name,
      language: linha.language,
      contractHash: linha.contract_hash,
      status: linha.status,
    },
  );

  if (estado === "not_approved") {
    throw new Error(
      `template_not_approved: "${pedido.name}" (${pedido.language}) is ${linha.status} — the platform only delivers an APPROVED definition.`,
    );
  }

  const contrato = deriveTemplateContract({
    name: linha.name,
    language: linha.language,
    parameter_format: linha.parameter_format,
    components: linha.components as Parameters<typeof deriveTemplateContract>[0]["components"],
  });
  const faltando = missingSlots(contrato, pedido.values);

  if (faltando.length > 0) {
    // O nome de cada buraco, e não "faltam 2": o operador precisa saber QUAL
    // preencher, e essa é a diferença entre a frase servir e não servir.
    const nomes = faltando.map((s) => s.key).join(", ");
    throw new Error(
      `template_missing_values: "${pedido.name}" espera ${faltando.length} valor(es) — falta: ${nomes}`,
    );
  }
  return contrato;
}
