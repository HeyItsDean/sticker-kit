export const VERSION_PATTERN: RegExp;
export const TARGETS: { path: string; read(text: string): string | undefined; write(text: string, version: string): string }[];
export function readVersions(root: string): Record<string, string | undefined>;
export function setVersion(root: string, version: string): string[];
