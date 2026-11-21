import { AgendaCarregando } from "@/components/agenda/estados";

/**
 * O esqueleto tem a FORMA da grade — sete colunas e a faixa de horas — e não
 * três barras genéricas.
 */
export default function AgendaLoading() {
  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <div className="h-14" />
      <AgendaCarregando />
    </div>
  );
}
