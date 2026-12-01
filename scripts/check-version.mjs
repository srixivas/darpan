// Fails when package.json, manifest.json and (in CI) the git tag disagree on the version.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Returns a list of problems; empty means all versions agree. */
export function checkVersions({ packageVersion, manifestVersion, refName }) {
  const problems = [];
  if (packageVersion !== manifestVersion) {
    problems.push(
      `package.json version ${packageVersion} does not match manifest.json version ${manifestVersion}`,
    );
  }
  if (refName && refName !== `v${packageVersion}`) {
    problems.push(`tag ${refName} does not match package.json version v${packageVersion}`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
  const problems = checkVersions({
    packageVersion: read("../package.json").version,
    manifestVersion: read("../public/manifest.json").version,
    refName: process.env.GITHUB_REF_NAME,
  });
  if (problems.length > 0) {
    for (const p of problems) console.error(`version check failed: ${p}`);
    process.exit(1);
  }
  console.log("versions agree");
}
