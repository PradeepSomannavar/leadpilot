/**
 * The type of `en.json`, declared instead of inferred.
 *
 * Without this file TypeScript infers a literal type with one property per key
 * (~14,000), and `pnpm typecheck` runs out of memory on the default heap. With
 * `allowArbitraryExtensions` on, TypeScript reads this declaration for
 * `./en.json` instead of the JSON itself. The bundler still loads the real file.
 */
declare const catalogo: Readonly<Record<string, string>>;
export default catalogo;
