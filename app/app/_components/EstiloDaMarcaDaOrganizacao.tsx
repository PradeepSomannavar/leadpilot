/**
 * O bloco de CSS da marca da ORGANIZAÇÃO — e o motivo de ele NÃO ir para o
 * `<head>`.
 */
export function EstiloDaMarcaDaOrganizacao({ css }: { css: string | null }) {
  // `null` is normal, not a failure: an organization without custom branding has
  // nothing to inject, and the installation color (set at the root) still applies. …
  if (!css) return null;
  // The text has passed the format allowlist in `lib/branding/css.ts`, which rejects
  // `<` and returns `null` rather than a partial string.
  return <style id="marca-organizacao" dangerouslySetInnerHTML={{ __html: css }} />;
}
