export const PERMISSIONS: string[];
export const MAX_FILE_BYTES: number;
export const VOCAB_ALLOW: Record<string, string[]>;
export function checkPaths(files: string[]): string[];
export function checkText(file: string, text: string): string[];
export function checkManifest(manifest: Record<string, unknown>): string[];
export function checkLockfile(lock: { packages?: Record<string, { resolved?: string }> }): string[];
export function checkSizes(sizes: [string, number][]): string[];
export function runChecks(root: string): string[];
