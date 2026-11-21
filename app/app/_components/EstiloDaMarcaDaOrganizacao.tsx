/**
 * O bloco de CSS da marca da ORGANIZAÇÃO — e o motivo de ele NÃO ir para o
 * `<head>`.
 */
export function EstiloDaMarcaDaOrganizacao({ css }: { css: string | null }) {
  // `null` é o caso comum, não falha: organização que não configurou marca não
  // tem o que injetar, e a cor da instalação (emitida na raiz) continua valendo. …
  if (!css) return null;
  // Texto já passado pela allowlist de forma de `lib/branding/css.ts`, que recusa
  // `<` e devolve `null` em vez de string parcial.
  return <style id="marca-organizacao" dangerouslySetInnerHTML={{ __html: css }} />;
}
