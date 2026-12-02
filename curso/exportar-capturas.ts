import { exportarCapturas } from "./exportacao";

const HELP = `Exporta o conjunto completo de capturas reais ES para um clone local do site.

Uso: pnpm exec tsx curso/exportar-capturas.ts --idioma es --saida <pasta> --site <clone>
  --idioma es          Idioma suportado pelo manifesto do site.
  --saida <pasta>      Origem com capturas.json e capturas/<id>.jpg.
  --site <clone>       Clone local do deskcomm-site, com o catálogo PT sincronizado.
  --help              Mostra esta ajuda sem abrir arquivos.

Exige conjunto completo sem falhas, procedência e JPEGs regulares. Preserva as
medidas e os metadados de cada foto, inclusive commits anteriores comprovados.
Prepara stage e restaura o destino se a troca falhar. Não publica nem toca no HTML PT.
`;

try {
  const args = process.argv.slice(2);
  if (args.includes("--help")) process.stdout.write(HELP);
  else {
    const values: Record<string, string> = {};
    for (let i = 0; i < args.length; i++) {
      const key = args[i];
      if (!["--idioma", "--saida", "--site"].includes(key!)) throw new Error("opção desconhecida; use --help");
      const value = args[++i];
      if (!value || value.startsWith("--") || values[key!]) throw new Error("opção ausente ou repetida; use --help");
      values[key!] = value;
    }
    if (values["--idioma"] !== "es") throw new Error("informe --idioma es; o curso PT canônico não é alterado");
    if (!values["--saida"] || !values["--site"]) throw new Error("informe --saida e --site; use --help");
    const result = exportarCapturas({ idioma: "es", saida: values["--saida"], site: values["--site"] });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "falha ao exportar as capturas"}\n`);
  process.exitCode = 1;
}
