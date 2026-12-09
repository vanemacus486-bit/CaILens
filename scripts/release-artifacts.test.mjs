import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { resolveReleaseVersion, selectInstallers } from './release-artifacts.mjs';

test('copies only complete current-version installers and matching signatures', () => {
  const names = ['CaILens_3.24.6_x64-setup.exe', 'CaILens_4.1.0_x64-setup.exe',
    'CaILens_4.1.0_x64-setup.exe.sig', 'CaILens_14.1.0_x64-setup.exe',
    'CaILens_4.1.01_x64-setup.exe', 'CaILens_4.1.0_x64_en-US.msi',
    'CaILens_3.24.6_x64-setup.exe.sig', 'orphan.exe.sig'];
  assert.deepEqual(selectInstallers(names, '4.1.0', 'nsis'),
    ['CaILens_4.1.0_x64-setup.exe', 'CaILens_4.1.0_x64-setup.exe.sig']);
  assert.deepEqual(selectInstallers(names, '4.1.0', 'msi'), ['CaILens_4.1.0_x64_en-US.msi']);
  assert.deepEqual(selectInstallers(names, '4.2.0', 'nsis'), []);
});

test('resolves package.json version reference and rejects mismatched literal versions', () => {
  mkdirSync('.tmp', { recursive: true });
  const root = mkdtempSync(join('.tmp', 'cailens-release-'));
  try {
    mkdirSync(join(root, 'src-tauri'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '4.1.0' }));
    const config = join(root, 'src-tauri', 'tauri.conf.json');
    writeFileSync(config, JSON.stringify({ version: '../package.json' }));
    assert.equal(resolveReleaseVersion(root).version, '4.1.0');
    writeFileSync(config, JSON.stringify({ version: '3.24.6' }));
    assert.throws(() => resolveReleaseVersion(root), /must match/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test('copy command rejects an old-only bundle before copying and excludes stale installers', () => {
  mkdirSync('.tmp', { recursive: true });
  const root = mkdtempSync(join('.tmp', 'cailens-copy-'));
  try {
    mkdirSync(join(root, 'scripts'), { recursive: true });
    for (const name of ['copy-release.mjs', 'release-artifacts.mjs']) {
      cpSync(fileURLToPath(new URL(name, import.meta.url)), join(root, 'scripts', name));
    }
    const nsis = join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
    const cli = join(root, 'src-tauri', 'resources', 'cli', 'bin');
    mkdirSync(nsis, { recursive: true });
    mkdirSync(cli, { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '4.1.0' }));
    writeFileSync(join(root, 'src-tauri', 'tauri.conf.json'), JSON.stringify({
      version: '../package.json', bundle: { targets: ['nsis'], createUpdaterArtifacts: false },
    }));
    writeFileSync(join(root, 'src-tauri', 'target', 'release', 'CaILens.exe'), 'fixture');
    writeFileSync(join(cli, 'cailens.js'), 'fixture');
    writeFileSync(join(nsis, 'CaILens_3.24.6_x64-setup.exe'), 'old');
    const run = () => spawnSync(process.execPath, [join(root, 'scripts', 'copy-release.mjs'), 'tauri'], { encoding: 'utf8' });
    assert.notEqual(run().status, 0);
    assert.equal(existsSync(join(root, 'release', 'CaILens.exe')), false);
    writeFileSync(join(nsis, 'CaILens_4.1.0_x64-setup.exe'), 'new');
    const copied = run();
    assert.equal(copied.status, 0, copied.stderr);
    assert.equal(existsSync(join(root, 'release', 'CaILens_4.1.0_x64-setup.exe')), true);
    assert.equal(readdirSync(join(root, 'release')).some((name) => name.includes('3.24.6')), false);
    assert.equal(existsSync(join(root, 'release', 'cli', 'bin', 'cailens.js')), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
