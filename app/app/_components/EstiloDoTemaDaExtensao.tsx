/** The organization's EXTENSION theme CSS block. */
export function EstiloDoTemaDaExtensao({ css }: { css: string | null }) {
  if (!css) return null;
  return (
    <div data-tema-extensao="" className="contents">
      <style id="tema-extensao" dangerouslySetInnerHTML={{ __html: css }} />
    </div>
  );
}