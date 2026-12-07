








const SEPARATE = /(?<![a-zA-Z0-9])(waha|meta_cloud|zernio|datafy|graph\.facebook\.com)(?![a-zA-Z0-9])/i;

/**
 * Grafia PascalCase dentro de identificador: `WahaClient`,
 * `WahaChannelAdapter`, `createWahaSession`.
 */
const PASCAL = /(Waha|Zernio|Datafy)(?![a-z0-9])/;


export function namesProvider(text: string): boolean {
  return SEPARATE.test(text) || PASCAL.test(text);
}


export const PATTERNS = { SEPARADO: SEPARATE, PASCAL } as const;
