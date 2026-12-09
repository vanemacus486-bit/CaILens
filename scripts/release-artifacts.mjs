import { readFileSync, existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

/** Tauri may reference package.json instead of containing a literal version. */
export function resolveReleaseVersion(root) {
  const configPath = join(root, 'src-tauri', 'tauri.conf.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const packageVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  let version = config.version;
  if (!/^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(version ?? '')) {
    const manifest = isAbsolute(version ?? '') ? version : resolve(dirname(configPath), version ?? '');
    if (!existsSync(manifest)) throw new Error('Tauri version manifest is missing.');
    version = JSON.parse(readFileSync(manifest, 'utf8')).version;
  }
  if (version !== packageVersion) throw new Error('Tauri and package.json versions must match.');
  if (!/^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/.test(version)) {
    throw new Error('A valid release version is required.');
  }
  return { version, config };
}

/** Match the complete version token, not a substring such as 4.1.0 in 14.1.0. */
export function selectInstallers(names, version, kind) {
  const extension = kind === 'nsis' ? '-setup.exe' : '.msi';
  const installers = names.filter((name) => name.startsWith(`CaILens_${version}_`) && name.endsWith(extension));
  return installers.flatMap((name) => names.includes(`${name}.sig`) ? [name, `${name}.sig`] : [name]);
}
