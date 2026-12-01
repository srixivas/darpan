export function checkVersions(input: {
  packageVersion: string;
  manifestVersion: string;
  refName?: string;
  refType?: string;
}): string[];
