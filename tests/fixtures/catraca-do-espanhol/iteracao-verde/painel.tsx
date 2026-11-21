const t = (texto: string) => texto;

const TIPO_DA_ETAPA: Record<string, string> = {
  concluida: "Completed",
  etapas: "Pipeline stages",
};

export function SeletorPorEntries() {
  return (
    <select>
      {Object.entries(TIPO_DA_ETAPA).map(([valor, rotulo]) => (
        <option key={valor} value={valor}>
          {t(rotulo)}
        </option>
      ))}
    </select>
  );
}

export function ListaPorValues() {
  return <ul>{Object.values(TIPO_DA_ETAPA).map((rotulo) => <li key={rotulo}>{t(rotulo)}</li>)}</ul>;
}

export function ListaDeRuntime({ itens }: { itens: string[] }) {
  return <ul>{itens.map((item) => <li key={item}>{t(item)}</li>)}</ul>;
}
