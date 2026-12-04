const t = (text: string) => text;

const TYPE_OF_STAGE: Record<string, string> = {
  concluida: "Completed",
  etapas: "Pipeline stages",
};

export function SeletorPorEntries() {
  return (
    <select>
      {Object.entries(TYPE_OF_STAGE).map(([value, label]) => (
        <option key={value} value={value}>
          {t(label)}
        </option>
      ))}
    </select>
  );
}

export function ListaPorValues() {
  return <ul>{Object.values(TYPE_OF_STAGE).map((label) => <li key={label}>{t(label)}</li>)}</ul>;
}

export function ListaDeRuntime({ itens: items }: { itens: string[] }) {
  return <ul>{items.map((item) => <li key={item}>{t(item)}</li>)}</ul>;
}
