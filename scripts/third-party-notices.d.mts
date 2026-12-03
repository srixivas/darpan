export function runtimePackages(root: string): {
  name: string;
  version: string;
  dir: string;
  license?: string;
}[];
export function buildNotices(root: string): string;
