
import { slotKey } from "@/lib/channels/meta/build-components";
import { renderTemplateBody } from "@/lib/channels/meta/render-template";
import { isStatusSendable } from "@/lib/channels/meta/template-binding";
import { deriveTemplateContract } from "@/lib/channels/meta/template-contract";
import { variavelPreenchivelPeloFluxo } from "@/lib/channels/meta/variaveis-do-fluxo";

export interface LinhaDeModeloDoCanal {
  id: string;
  name: string;
  language: string;
  status: string;
  parameter_format: string | null;
  components: unknown;
}

export interface ModeloAprovadoDoFluxo {
  /** `meta_templates.id` — o que o passo grava em `template_id`/`fallback_template_id`. */
  id: string;
  name: string;
  language: string;

  texto: string;

  variaveis: VariavelDoModelo[];
}

export interface VariavelDoModelo {

  chave: string;

  marcador: string;

  antes: string;
  depois: string;
  noCabecalho: boolean;
}

export function modelosQueOFluxoEnvia(rows: LinhaDeModeloDoCanal[]): ModeloAprovadoDoFluxo[] {
  const output: ModeloAprovadoDoFluxo[] = [];
  for (const l of rows) {
    if (!isStatusSendable(l.status)) continue;
    const contract = deriveTemplateContract({
      name: l.name,
      language: l.language,
      ...(l.parameter_format ? { parameter_format: l.parameter_format } : {}),
      components: l.components as never,
    });
    if (contract.slots.some((slot) => !variavelPreenchivelPeloFluxo(slot))) continue;
    output.push({
      id: l.id,
      name: l.name,
      language: l.language,
      texto: renderTemplateBody(l.components, {}, {
        name: l.name,
        language: l.language,
        ...(l.parameter_format ? { parameterFormat: l.parameter_format } : {}),
      }),
      variaveis: contract.slots.map((slot) => ({
        chave: slotKey(slot.address, slot.key),
        marcador: `{{${slot.key}}}`,
        antes: slot.contextBefore,
        depois: slot.contextAfter,
        noCabecalho: slot.address.kind === "header",
      })),
    });
  }
  return output;
}
