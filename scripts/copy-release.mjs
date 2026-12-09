import { copyFileSync, cpSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveReleaseVersion, selectInstallers } from './release-artifacts.mjs';

/**
 * 工作目录若被标记为 Low Integrity（沙箱/加固残留的 Mandatory Label），
 * 新建出来的 exe 会继承 Low IL —— 而 Windows 的 ShellExecuteEx 拒绝启动
 * Low IL 映像，直接返回 ERROR_CANCELLED(1223)。表现就是双击/启动器
 * （DeskBox 等走 ShellExecuteEx 的程序）报「无法打开此文件，可能未设置默认程序」。
 * 因此发布产物必须显式抬到 Medium IL；非 Windows 或 icacls 不可用时静默跳过。
 */
function liftIntegrityLevel(file) {
  if (process.platform !== 'win32') return;
  try {
    execFileSync('icacls', [file, '/setintegritylevel', 'Medium'], { stdio: 'ignore' });
    console.log(`Lifted integrity → Medium: ${file}`);
  } catch {
    // 没有权限或 icacls 缺失不该阻断打包，只提示
    console.warn(`warn: could not set integrity level on ${file}`);
  }
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const releaseDir = join(root, 'release');

const target = process.argv[2];
if (!target) {
  console.error('Usage: node copy-release.mjs <tauri>');
  process.exit(1);
}

mkdirSync(releaseDir, { recursive: true });

if (target === 'tauri') {
  const { version, config } = resolveReleaseVersion(root);
  const targetDir = join(root, 'src-tauri', 'target', 'release');
  const bundleDir = join(targetDir, 'bundle');
  const msiDir = join(bundleDir, 'msi');
  const nsisDir = join(bundleDir, 'nsis');

  // Validate every required source before copying anything; stale bundles are
  // never a substitute for the installer produced for this package version.
  const bundles = [];
  const targets = config.bundle?.targets ?? [];
  for (const [kind, dir] of [['nsis', nsisDir], ['msi', msiDir]]) {
    if (!targets.includes(kind) && targets !== 'all') continue;
    const selected = existsSync(dir) ? selectInstallers(readdirSync(dir), version, kind) : [];
    if (!selected.some((name) => !name.endsWith('.sig'))) {
      throw new Error(`Missing ${kind} installer for ${version}. Run a fresh Tauri build.`);
    }
    if (config.bundle?.createUpdaterArtifacts) {
      for (const name of selected.filter((item) => !item.endsWith('.sig'))) {
        if (!selected.includes(`${name}.sig`)) throw new Error(`Missing updater signature: ${name}.sig`);
      }
    }
    bundles.push(...selected.map((name) => ({ dir, name })));
  }
  if (!existsSync(join(targetDir, 'CaILens.exe'))) throw new Error('Missing portable CaILens.exe.');

  let copied = 0;

  // A portable exe has no installer to deploy Tauri resources. Ship the complete
  // relocatable CLI beside it, matching bundle.resources' `cli/` destination.
  const cliResources = join(root, 'src-tauri', 'resources', 'cli');
  if (!existsSync(join(cliResources, 'bin', 'cailens.js'))) {
    throw new Error('Desktop CLI resources are missing. Run node scripts/prepare-cli.mjs before tauri build.');
  }
  cpSync(cliResources, join(releaseDir, 'cli'), { recursive: true });
  console.log('Copied desktop CLI resources → release/cli/ (keep beside CaILens.exe)');

  // Copy raw exe + DLLs (always needed alongside exe)
  for (const f of readdirSync(targetDir)) {
    if (f === 'CaILens.exe' || f.endsWith('.dll')) {
      copyFileSync(join(targetDir, f), join(releaseDir, f));
      console.log(`Copied ${f} → release/`);
      // 复制后会继承工作目录的完整性标签；Low IL 的 exe 起不来，必须抬平
      liftIntegrityLevel(join(releaseDir, f));
      copied++;
    }
  }

  // Copy installer artifacts. With createUpdaterArtifacts=true Tauri also
  // creates a matching .sig; both must be published for local/manual releases.
  for (const { dir, name } of bundles) {
    copyFileSync(join(dir, name), join(releaseDir, name));
    console.log(`Copied ${name} → release/`);
    copied++;
  }
  if (copied === 0) {
    console.log('No Tauri build artifacts found. Run `npm run tauri:build` first.');
  } else {
    console.log(`Done — ${copied} file(s) copied to release/`);
  }
} else {
  console.error(`Unknown target: ${target}. Use "tauri".`);
  process.exit(1);
}
