
import { CONFIGURATION_PATTERNS } from "./configuracao";
import { READ_PATTERNS } from "./leitura";
import { OPERATION_PATTERNS } from "./operacao";
import { tokenPort, type PortPattern } from "./porta";

export { UUID_PATTERN, patternPath, tokenPort, type PortPattern } from "./porta";

export const PORT_PATTERNS: readonly PortPattern[] = [
  ...CONFIGURATION_PATTERNS,
  ...OPERATION_PATTERNS,
  ...READ_PATTERNS,
];

export const TOKEN_PORTS: RegExp[] = PORT_PATTERNS.map(tokenPort);
