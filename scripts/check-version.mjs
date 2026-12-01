// Fails when package.json, manifest.json and (for tag builds) the git tag disagree on the version.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Returns a list of problems; empty means all versions agree. */
export function checkVersions({ packageVersion, manifestVersion, refName, refType }) {
  const problems = [];
  if (packageVersion !== manifestVersion) {
    problems.push(
      `package.json version ${packageVersion} does not match manifest.json version ${manifestVersion}`,
    );
  }
  if (refType === "tag") {
    if (!/^v\d+\.\d+\.\d+$/.test(refName ?? "")) {
      problems.push(`tag "${refName}" is not strict vMAJOR.MINOR.PATCH`);
    } else if (refName !== `v${packageVersion}`) {
      problems.push(`tag ${refName} does not match package.json version v${packageVersion}`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8"));
  const problems = checkVersions({
    packageVersion: read("../package.json").version,
    manifestVersion: read("../public/manifest.json").version,
    refName: process.env.GITHUB_REF_NAME,
    refType: process.env.GITHUB_REF_TYPE,
  });
  if (problems.length > 0) {
    for (const p of problems) console.error(`version check failed: ${p}`);
    process.exit(1);
  }
  console.log("versions agree");
}
