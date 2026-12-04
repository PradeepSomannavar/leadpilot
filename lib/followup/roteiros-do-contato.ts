
import { flowGraphSchema, type DestinoDaResposta } from "./graph-schema";
import { destinoDaResposta, mapearChecklist, valoresDoChecklist } from "./atendimento";
import {
  resumoDoNegocio,
  type CandidatoAoNegocio,
  type NegocioNaTela,
} from "./negocio-do-roteiro";

export interface CampoDoRoteiro {
  key: string;
  label: string;

  valor: string | null;

  onde?: Extract<DestinoDaResposta, "negocio">;
}

export interface RoteiroDoContato {
  enrollment_id: string;
  nome: string;
  status: string;
  iniciado_em: string;
  concluido_em: string | null;
  campos: CampoDoRoteiro[];

  negocio?: NegocioNaTela;
}

export interface LinhaDoRoteiro {
  id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  nome: string;
  graph: unknown;

  negocio?: { vinculoId: string | null; candidatos: readonly CandidatoAoNegocio[] };

  camposDoNegocio?: unknown;
}


export function montarRoteirosDoContato(
  rows: readonly LinhaDoRoteiro[],
  customFields: unknown,
): RoteiroDoContato[] {
  const output: RoteiroDoContato[] = [];
  for (const row of rows) {
    const graphLocal = flowGraphSchema.safeParse(row.graph);
    if (!graphLocal.success) continue;
    const checklist = mapearChecklist(graphLocal.data);
    if (!checklist.ok) continue;


    const values = valoresDoChecklist(
      checklist.checklist,
      customFields,
      row.camposDoNegocio ?? {},
    );
    const questionToCard = checklist.checklist.passos.some(
      (p) => p.kind === "collect" && destinoDaResposta(p.node.config) === "negocio",
    );
    output.push({
      enrollment_id: row.id,
      nome: row.nome,
      status: row.status,
      iniciado_em: row.started_at,
      concluido_em: row.completed_at,
      campos: checklist.checklist.passos.flatMap((p) =>
        p.kind === "collect"
          ? [
              {
                key: p.node.config.key,
                label: p.node.config.label,
                valor: values[p.node.config.key] ?? null,


                ...(destinoDaResposta(p.node.config) === "negocio"
                  ? { onde: "negocio" as const }
                  : {}),
              },
            ]
          : [],
      ),


      ...(questionToCard && row.negocio !== undefined
        ? { negocio: resumoDoNegocio(row.negocio.candidatos, row.negocio.vinculoId) }
        : {}),
    });
  }
  return output;
}
