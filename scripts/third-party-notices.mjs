// Writes public/THIRD_PARTY_NOTICES.txt (copied into dist/ by Vite) from the license files of every
// runtime dependency in package-lock.json, so the bundled MIT code ships with its notices.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HEADER = `Darpan third-party notices
==========================

Darpan is licensed under the Apache License 2.0 (see LICENSE). The bundled build includes the
packages and design references listed below, each under its own license.

Assets
------
The logo, medallion and icons are original project artwork generated with an AI image tool and
released under the project license.

Themes
------
The "Dracula" and "Solarized" color themes use the published palettes of those projects.

Dracula Theme - MIT License
Copyright (c) 2016 Dracula Theme
https://draculatheme.com/

Solarized - MIT License
Copyright (c) 2011 Ethan Schoonover
https://ethanschoonover.com/solarized/

Permission is hereby granted, free of charge, to any person obtaining a copy of these color
palettes and associated documentation files, to deal in them without restriction, including
without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies, subject to the inclusion of the above copyright notice and this permission notice. The
palettes are provided "as is", without warranty of any kind.
`;

/** Runtime packages from the lockfile: [{ name, version, dir }] sorted by name. */
export function runtimePackages(root) {
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const out = [];
  for (const [path, info] of Object.entries(lock.packages ?? {})) {
    if (!path || info.dev || info.devOptional) continue;
    const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
    out.push({ name, version: info.version, dir: join(root, path), license: info.license });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function licenseText(dir) {
  const file = readdirSync(dir).find((f) => /^(licen[sc]e|copying)(\.|$)/i.test(f));
  if (!file) throw new Error(`no license file in ${dir}`);
  return readFileSync(join(dir, file), "utf8").trim();
}

export function buildNotices(root) {
  const sections = runtimePackages(root).map((p) => {
    const title = `${p.name}@${p.version} (${p.license ?? "see license text"})`;
    return `${title}\n${"-".repeat(title.length)}\n${licenseText(p.dir)}\n`;
  });
  return `${HEADER}\nRuntime dependencies\n====================\n\n${sections.join("\n")}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const target = join(root, "public", "THIRD_PARTY_NOTICES.txt");
  if (!existsSync(join(root, "node_modules"))) {
    console.error("third-party-notices: run npm ci first");
    process.exit(1);
  }
  writeFileSync(target, buildNotices(root));
  console.log("wrote public/THIRD_PARTY_NOTICES.txt");
}
