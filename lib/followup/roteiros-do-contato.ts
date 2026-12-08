
import { flowGraphSchema, type ResponseDestination } from "./graph-schema";
import { responseDestination, mapChecklist, checklistValues } from "./atendimento";
import {
  dealSummary,
  type DealCandidate,
  type ScreenDeal,
} from "./negocio-do-roteiro";

export interface ScriptField {
  key: string;
  label: string;

  valor: string | null;

  onde?: Extract<ResponseDestination, "negocio">;
}

export interface ContactScript {
  enrollment_id: string;
  nome: string;
  status: string;
  iniciado_em: string;
  concluido_em: string | null;
  campos: ScriptField[];

  negocio?: ScreenDeal;
}

export interface ScriptLine {
  id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  nome: string;
  graph: unknown;

  negocio?: { vinculoId: string | null; candidatos: readonly DealCandidate[] };

  camposDoNegocio?: unknown;
}


export function buildContactScripts(
  rows: readonly ScriptLine[],
  customFields: unknown,
): ContactScript[] {
  const output: ContactScript[] = [];
  for (const row of rows) {
    const graphLocal = flowGraphSchema.safeParse(row.graph);
    if (!graphLocal.success) continue;
    const checklist = mapChecklist(graphLocal.data);
    if (!checklist.ok) continue;


    const values = checklistValues(
      checklist.checklist,
      customFields,
      row.camposDoNegocio ?? {},
    );
    const questionToCard = checklist.checklist.passos.some(
      (p) => p.kind === "collect" && responseDestination(p.node.config) === "negocio",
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


                ...(responseDestination(p.node.config) === "negocio"
                  ? { onde: "negocio" as const }
                  : {}),
              },
            ]
          : [],
      ),


      ...(questionToCard && row.negocio !== undefined
        ? { negocio: dealSummary(row.negocio.candidatos, row.negocio.vinculoId) }
        : {}),
    });
  }
  return output;
}
