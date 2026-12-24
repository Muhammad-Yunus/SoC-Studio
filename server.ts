import express from 'express';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';
import {
  clearBuildCache,
  computeGatewareVerilogHash,
  decideBuildStage,
  fileExistsNonEmpty,
  normalizeTargetForRtlHash,
  parseLitexApiculaScript,
  readBuildCache,
  sha256Text,
  writeBuildCache,
  type BuildStage,
} from './server/buildCache.ts';
import {
  generateSoCArtifacts,
  sanitizeIdentifier,
  validateIdentifierStrict,
} from './server/codegen.ts';
import { reconcileBlocksAndPins } from './src/lib/pinAllocation.ts';
import {
  inferPresetFromBlocks,
  isValidPresetId,
} from './src/lib/presets.ts';
import {
  createProject,
  createProjectVersionRecord,
  deleteFirmwareFile,
  deleteProjectVersionRecord,
  getDb,
  getNextVersionNumber,
  getProjectById,
  getProjectCanvas,
  getProjectVersionById,
  getWorkspaceRoot,
  listBuildJobs,
  listFirmwareFiles,
  listProjects,
  listProjectVersions,
  recordBuildJob,
  replaceFirmwareFiles,
  resetProjectToPreset,
  saveProjectCanvas,
  upsertFirmwareFile,
} from './server/db.ts';
import {
  VersionSnapshotError,
  buildVersionFileName,
  isValidVersionScope,
  logVersionEvent,
  readFirmwareVersionSnapshot,
  readSocVersionSnapshot,
  resolveVersionFilePath,
  sanitizeVersionText,
  versionSnapshotExists,
  writeFirmwareVersionSnapshot,
  writeSocVersionSnapshot,
} from './server/versions.ts';
import {
  detectFirmwareLanguage,
  extractSoCParams,
  generateDefaultFirmwareFiles,
  generateFallbackCsrHeader,
  generateFallbackMemHeader,
  generateFallbackSocHeader,
  generateLinkerScript,
  generateLitexCommonHeader,
  generateLitexSystemHeader,
  generateSocConfigHeader,
  parseGccDiagnostics,
  parseLitexMemoryMap,
  parseSizeOutput,
  readElf32Entry,
  readElf32SramEnd,
  validateFirmwarePath,
  type ParsedLitexMemoryMap,
} from './server/firmware.ts';
import type {
  BuildCacheStatus,
  BuildLogEntry,
  DepCheckItem,
  DepCheckReport,
  FirmwareDiagnostic,
  FirmwareFile,
  FirmwareMemoryUsage,
  GeneratedFile,
  PinMapping,
  SchematicBlock,
  SchematicNet,
  SerialPortInfo,
} from './src/types/soc.ts';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_ORIGINS = new Set<string>([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  ...(process.env.APP_URL ? [process.env.APP_URL.replace(/\/$/, '')] : []),
]);

const IS_WINDOWS = process.platform === 'win32';

function getPythonCandidates(): string[] {
  const home = os.homedir();
  if (IS_WINDOWS) {
    return [
      process.env.LITEX_PYTHON ?? '',
      path.join(home, '.ecs-toolchain', 'venv', 'Scripts', 'python.exe'),
      'python.exe',
      'python3.exe',
      'python',
      'python3',
    ].filter(Boolean);
  }
  return [
    process.env.LITEX_PYTHON ?? '',
    path.join(home, '.ecs-toolchain', 'venv', 'bin', 'python3'),
    '/opt/ecs-toolchain/venv/bin/python3',
    'python3',
  ].filter(Boolean);
}

function isWindowsAppsStub(filePath: string): boolean {
  return IS_WINDOWS && filePath.toLowerCase().includes('\\microsoft\\windowsapps\\');
}

function getWindowsOssRoot(): string | undefined {
  if (!IS_WINDOWS) return undefined;
  const home = os.homedir();
  const ossRootEnv =
    process.env.OSS_CAD_SUITE_ROOT ||
    (process.env.OSS_CAD_SUITE_BIN ? path.dirname(process.env.OSS_CAD_SUITE_BIN) : undefined);
  const winOssRoots = [
    ossRootEnv,
    path.join(home, '.ecs-toolchain', 'oss-cad-suite'),
    path.join(home, 'oss-cad-suite'),
    'C:\\oss-cad-suite',
    'C:\\tools\\oss-cad-suite',
    'C:\\FPGA\\oss-cad-suite',
    'D:\\oss-cad-suite',
    'D:\\tools\\oss-cad-suite',
  ].filter((p): p is string => Boolean(p));
  return winOssRoots.find((dir) => fs.existsSync(path.join(dir, 'bin', 'yosys.exe')));
}

function buildToolchainEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  const ossRootEnv =
    process.env.OSS_CAD_SUITE_ROOT ||
    (process.env.OSS_CAD_SUITE_BIN ? path.dirname(process.env.OSS_CAD_SUITE_BIN) : undefined);

  const detectedWinOssRoot = getWindowsOssRoot();
  const winOssRoots = [
    detectedWinOssRoot,
    ossRootEnv,
    path.join(home, '.ecs-toolchain', 'oss-cad-suite'),
    path.join(home, 'oss-cad-suite'),
    'C:\\oss-cad-suite',
    'C:\\tools\\oss-cad-suite',
    'C:\\FPGA\\oss-cad-suite',
    'D:\\oss-cad-suite',
    'D:\\tools\\oss-cad-suite',
  ].filter((p): p is string => Boolean(p));

  const candidatePaths: Array<string | undefined> = IS_WINDOWS
    ? [
        // Order is critical on Windows to avoid 0xC0000139 (STATUS_ENTRYPOINT_NOT_FOUND):
        // 1. Keep LiteX virtualenv Scripts FIRST so venv python.exe / gowin_pack.exe win.
        // 2. Put OSS CAD Suite bin/lib/py3bin BEFORE riscv-gcc\bin and Git\usr\bin so
        //    yosys.exe and nextpnr-himbaechel.exe load their own libstdc++/libgcc/libwinpthread
        //    from oss-cad-suite\lib instead of incompatible DLLs in riscv-gcc\bin.
        //    (riscv-none-elf-gcc.exe still loads its own DLLs from its own exe directory first.)
        process.env.LITEX_VENV_BIN,
        path.join(home, '.ecs-toolchain', 'venv', 'Scripts'),
        process.env.OSS_CAD_SUITE_BIN,
        ...winOssRoots.flatMap((dir) => [
          path.join(dir, 'bin'),
          path.join(dir, 'lib'),
          path.join(dir, 'py3bin'),
        ]),
        path.join(home, '.ecs-toolchain', 'riscv-gcc', 'bin'),
        'C:\\Program Files (x86)\\GnuWin32\\bin',
        'C:\\Program Files\\Git\\usr\\bin',
      ]
    : [
        process.env.LITEX_VENV_BIN,
        path.join(home, '.ecs-toolchain', 'venv', 'bin'),
        path.join(home, '.ecs-toolchain', 'riscv-gcc', 'bin'),
        process.env.OSS_CAD_SUITE_BIN,
        ossRootEnv ? path.join(ossRootEnv, 'bin') : undefined,
        path.join(home, '.ecs-toolchain', 'oss-cad-suite', 'bin'),
        path.join(home, 'oss-cad-suite', 'bin'),
        '/opt/ecs-toolchain/venv/bin',
        '/opt/ecs-toolchain/oss-cad-suite/bin',
        '/opt/ecs-toolchain/riscv-gcc/bin',
      ];

  // Clone env cleanly; on Windows collapse any duplicate Path/PATH keys into one PATH
  // so CreateProcessW never shadows our prepended OSS CAD Suite bin/lib/py3bin entries.
  const env: NodeJS.ProcessEnv = {};
  let existingPath = '';
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k.toLowerCase() === 'path') {
      existingPath = existingPath ? `${existingPath}${path.delimiter}${v}` : v;
      continue;
    }
    if (IS_WINDOWS && (k.toLowerCase() === 'pythonhome' || k.toLowerCase() === 'pythonpath')) {
      continue;
    }
    env[k] = v;
  }

  const extraPaths = Array.from(
    new Set(candidatePaths.filter((p): p is string => Boolean(p && fs.existsSync(p)))),
  );
  const existingSegments = existingPath.split(path.delimiter).filter(Boolean);
  env.PATH = Array.from(new Set([...extraPaths, ...existingSegments])).join(path.delimiter);

  if (IS_WINDOWS) {
    if (!env.PYTHONUTF8) env.PYTHONUTF8 = '1';
    if (detectedWinOssRoot) {
      env.YOSYSHQ_ROOT = env.YOSYSHQ_ROOT || detectedWinOssRoot;
      const sojDir = path.join(detectedWinOssRoot, 'share', 'openFPGALoader');
      if (fs.existsSync(sojDir)) {
        env.OPENFPGALOADER_SOJ_DIR = env.OPENFPGALOADER_SOJ_DIR || sojDir;
      }
    }
  }
  return env;
}

function resolveExecutable(candidates: string[]): string {
  const env = buildToolchainEnv();
  const pathDirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  // On Windows, prefer .exe/.cmd/.bat BEFORE extensionless POSIX shell scripts
  // (OSS CAD Suite ships both bare wrapper files and .exe binaries).
  const winExts = IS_WINDOWS ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && fs.existsSync(candidate) && !isWindowsAppsStub(candidate)) {
      return candidate;
    }
    const hasExt = path.extname(candidate) !== '';
    const suffixes = hasExt ? [''] : winExts;
    for (const dir of pathDirs) {
      for (const ext of suffixes) {
        const full = path.join(dir, candidate + ext);
        if (fs.existsSync(full) && !isWindowsAppsStub(full)) {
          return full;
        }
      }
    }
  }
  return candidates[0];
}

function resolveSafeWorkspacePath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error('Path traversal rejected: target escapes sandboxed workspace.');
  }
  return target;
}

function firstNonEmptyLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  );
}

function formatExitCode(code: string | number | undefined): string {
  if (typeof code === 'number' && code > 0x7fffffff) {
    return `0x${(code >>> 0).toString(16).toUpperCase()}`;
  }
  return String(code ?? '');
}

async function checkCommand(
  candidates: string[],
  args: string[],
): Promise<{ available: boolean; version: string | null; binaryPath: string }> {
  const exe = resolveExecutable(candidates);
  const env = buildToolchainEnv();
  const ossRoot = getWindowsOssRoot();
  const isOssTool =
    IS_WINDOWS &&
    Boolean(ossRoot) &&
    candidates.some((c) => /^(yosys|nextpnr|openfpgaloader)/i.test(path.basename(c)));

  // For Windows OSS CAD Suite binaries, put oss-cad-suite\bin, \lib, and \py3bin at the
  // very front of PATH (mirrors check_deps_windows.ps1) to guarantee matching MinGW DLLs.
  const toolEnv: NodeJS.ProcessEnv = { ...env };
  if (isOssTool && ossRoot) {
    const ossDirs = [
      path.join(ossRoot, 'bin'),
      path.join(ossRoot, 'lib'),
      path.join(ossRoot, 'py3bin'),
    ].filter((dir) => fs.existsSync(dir));
    const currentSegs = (toolEnv.PATH ?? '').split(path.delimiter).filter(Boolean);
    toolEnv.PATH = Array.from(new Set([...ossDirs, ...currentSegs])).join(path.delimiter);
    toolEnv.YOSYSHQ_ROOT = ossRoot;
  }

  try {
    const { stdout, stderr } = await execFileAsync(exe, args, {
      env: toolEnv,
      cwd: isOssTool ? ossRoot : undefined,
      timeout: 15000,
      maxBuffer: 512 * 1024,
      windowsHide: true,
    });
    const text = firstNonEmptyLine(`${stdout}\n${stderr}`);
    return { available: true, version: text.slice(0, 90) || 'installed', binaryPath: exe };
  } catch (err) {
    // Fallback for Windows OSS CAD Suite tools that require environment.bat
    if (isOssTool && ossRoot) {
      const envBat = path.join(ossRoot, 'environment.bat');
      if (fs.existsSync(envBat)) {
        for (const cmdName of candidates) {
          try {
            const safeArgs = args.map((a) => a.replace(/"/g, '')).join(' ');
            const { stdout, stderr } = await execFileAsync(
              process.env.ComSpec || 'cmd.exe',
              ['/d', '/s', '/c', `"call "${envBat}" >nul 2>&1 && ${cmdName} ${safeArgs}"`],
              {
                env: toolEnv,
                cwd: ossRoot,
                timeout: 15000,
                maxBuffer: 512 * 1024,
                windowsHide: true,
                windowsVerbatimArguments: true,
              },
            );
            const text = firstNonEmptyLine(`${stdout}\n${stderr}`);
            if (text) {
              return { available: true, version: text.slice(0, 90), binaryPath: exe };
            }
          } catch {
            // Try next candidate
          }
        }
      }
    }
    const e = err as Error & { code?: string | number; stderr?: string };
    const codeLabel = formatExitCode(e.code);
    console.warn(`[check-deps] Failed running ${exe} ${args.join(' ')}: ${codeLabel} ${e.message}`);
    const existsOnDisk = path.isAbsolute(exe) && fs.existsSync(exe);
    return {
      available: false,
      version: existsOnDisk && codeLabel ? `Found but failed (${codeLabel})` : null,
      binaryPath: exe,
    };
  }
}

async function runDependencyChecks(): Promise<DepCheckReport> {
  const pythonCandidates = getPythonCandidates();

  const specs: Array<{
    id: string;
    name: string;
    category: DepCheckItem['category'];
    cmds: string[];
    args: string[];
    requiredFor: string;
  }> = [
    {
      id: 'python3',
      name: 'Python 3',
      category: 'LiteX & Boards',
      cmds: pythonCandidates,
      args: ['--version'],
      requiredFor: 'LiteX SoC generator & Migen',
    },
    {
      id: 'litex',
      name: 'LiteX & LiteX-Boards (sipeed_tang_nano_9k)',
      category: 'LiteX & Boards',
      cmds: pythonCandidates,
      args: ['-c', 'import litex, migen, litex_boards.platforms.sipeed_tang_nano_9k as p; dev = p.Platform(toolchain="apicula").device; print(f"LiteX ready ({dev})")'],
      requiredFor: 'SoCCore RTL & Wishbone crossbar generation',
    },
    {
      id: 'yosys',
      name: 'Yosys Open SYnthesis Suite',
      category: 'Gowin FPGA Toolchain',
      cmds: ['yosys'],
      args: ['-V'],
      requiredFor: 'Verilog RTL synthesis for GW1NR-9C',
    },
    {
      id: 'nextpnr-gowin',
      name: 'nextpnr-himbaechel / nextpnr-gowin (Apicula)',
      category: 'Gowin FPGA Toolchain',
      cmds: ['nextpnr-himbaechel', 'nextpnr-gowin'],
      args: ['--version'],
      requiredFor: 'Place & route for Gowin GW1NR-9C',
    },
    {
      id: 'openfpgaloader',
      name: 'openFPGALoader',
      category: 'Gowin FPGA Toolchain',
      cmds: ['openFPGALoader'],
      args: ['--Version'],
      requiredFor: 'USB-JTAG SRAM load & SPI Flash programming',
    },
    {
      id: 'riscv-gcc',
      name: 'RISC-V Bare-Metal GCC (riscv-none-elf / riscv64-unknown-elf)',
      category: 'RISC-V Toolchain',
      cmds: ['riscv-none-elf-gcc', 'riscv64-unknown-elf-gcc', 'riscv32-unknown-elf-gcc'],
      args: ['--version'],
      requiredFor: 'PicoRV32 BIOS & bare-metal firmware ELF build',
    },
    {
      id: 'git',
      name: 'Git',
      category: 'Build Essentials',
      cmds: ['git'],
      args: ['--version'],
      requiredFor: 'Repository cloning and LiteX setup',
    },
  ];

  const items: DepCheckItem[] = await Promise.all(
    specs.map(async (s) => {
      const res = await checkCommand(s.cmds, s.args);
      return {
        id: s.id,
        name: s.name,
        category: s.category,
        command: `${s.cmds[0]} ${s.args.join(' ')}`,
        available: res.available,
        version: res.version,
        requiredFor: s.requiredFor,
      };
    }),
  );

  return {
    checkedAt: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    allReady: items.every((i) => i.available),
    items,
  };
}

function writeGeneratedArtifactsToSandbox(
  slug: string,
  files: ReturnType<typeof generateSoCArtifacts>,
): string {
  const safeSlug = validateIdentifierStrict(slug, 'project slug');
  const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
  fs.mkdirSync(projectDir, { recursive: true });

  for (const file of files) {
    const destPath = resolveSafeWorkspacePath(projectDir, file.path);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, file.content, 'utf8');
  }
  return projectDir;
}

function normalizeSerialPortName(port: string): string {
  const trimmed = port.trim();
  return /^COM\d+$/i.test(trimmed) ? trimmed.toUpperCase() : trimmed;
}

function compareSerialPorts(a: string, b: string): number {
  const ma = /^COM(\d+)$/i.exec(a);
  const mb = /^COM(\d+)$/i.exec(b);
  if (ma && mb) return Number(ma[1]) - Number(mb[1]);
  if (ma) return -1;
  if (mb) return 1;
  return a.localeCompare(b);
}

function isLikelyFpgaSerialPort(description?: string, hwid?: string): boolean {
  const hay = `${description ?? ''} ${hwid ?? ''}`;
  return /ftdi|ft2232|ft232|bl702|ch34\d|cp210|tang|gowin|sipeed|usb[\s-]*serial|usb[\s-]*to[\s-]*uart|uart bridge|jtag/i.test(
    hay,
  );
}

function cleanPortDescription(port: string, description?: string): string | undefined {
  if (!description) return undefined;
  const escapedPort = port.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cleaned = description
    .replace(new RegExp(`\\s*\\(${escapedPort}\\)\\s*`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.toUpperCase() === port.toUpperCase()) return undefined;
  return cleaned;
}

function upsertPortDetail(map: Map<string, SerialPortInfo>, info: SerialPortInfo): void {
  const normalized = normalizeSerialPortName(info.port);
  if (!normalized || !/^(COM\d+|\/dev\/[a-zA-Z0-9._-]+)$/i.test(normalized)) return;
  const key = IS_WINDOWS || /^COM\d+$/i.test(normalized) ? normalized.toUpperCase() : normalized;
  const existing = map.get(key);
  const description = cleanPortDescription(normalized, info.description) ?? existing?.description;
  const hwid = (info.hwid && info.hwid !== 'n/a' ? info.hwid.trim() : undefined) ?? existing?.hwid;
  map.set(key, {
    port: normalized,
    description,
    hwid,
    isFpgaLikely: isLikelyFpgaSerialPort(description, hwid),
  });
}

function scanSerialPorts(): string[] {
  if (IS_WINDOWS) {
    return [];
  }
  try {
    const entries = fs.readdirSync('/dev');
    return entries
      .filter((name) => /^(ttyUSB|ttyACM|cu\.usb|tty\.usb|ttyS\d)/.test(name))
      .map((name) => `/dev/${name}`)
      .sort(compareSerialPorts);
  } catch {
    return [];
  }
}

async function scanPortsWithPython(): Promise<{ ok: boolean; details: SerialPortInfo[] }> {
  const pythonBin = resolveExecutable(getPythonCandidates());
  const pyScript = [
    'import json',
    'from serial.tools import list_ports',
    'out = []',
    'for p in list_ports.comports():',
    '  out.append({"port": p.device, "description": p.description or "", "hwid": p.hwid or ""})',
    'print(json.dumps(out))',
  ].join('\n');
  try {
    const { stdout } = await execFileAsync(pythonBin, ['-c', pyScript], {
      timeout: 6000,
      windowsHide: true,
      env: buildToolchainEnv(),
    });
    const parsed = JSON.parse(stdout.trim() || '[]') as Array<{
      port?: string;
      description?: string;
      hwid?: string;
    }>;
    if (!Array.isArray(parsed)) return { ok: false, details: [] };
    const details = parsed
      .filter((item) => typeof item?.port === 'string' && item.port.trim().length > 0)
      .map((item) => ({
        port: item.port!.trim(),
        description: typeof item.description === 'string' ? item.description : undefined,
        hwid: typeof item.hwid === 'string' ? item.hwid : undefined,
      }));
    return { ok: true, details };
  } catch {
    return { ok: false, details: [] };
  }
}

async function scanWindowsPortsWithPowerShell(): Promise<{ ok: boolean; details: SerialPortInfo[] }> {
  const psScript = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$dotnet = @([System.IO.Ports.SerialPort]::GetPortNames())',
    '$pnp = @(Get-CimInstance Win32_PnPEntity -Filter "Name like \'%(COM%)%\'" | ForEach-Object { [PSCustomObject]@{ name = [string]$_.Name; hwid = [string]$_.PNPDeviceID } })',
    '@{ dotnet = $dotnet; pnp = $pnp } | ConvertTo-Json -Compress -Depth 3',
  ].join('; ');
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 7000, windowsHide: true },
    );
    const trimmed = stdout.trim();
    if (!trimmed) return { ok: false, details: [] };
    const parsed = JSON.parse(trimmed) as {
      dotnet?: string[] | string | null;
      pnp?: Array<{ name?: string; hwid?: string }> | { name?: string; hwid?: string } | null;
    };
    const details: SerialPortInfo[] = [];
    const dotnetList = Array.isArray(parsed.dotnet)
      ? parsed.dotnet
      : typeof parsed.dotnet === 'string'
        ? [parsed.dotnet]
        : [];
    for (const portName of dotnetList) {
      if (typeof portName === 'string' && /^COM\d+$/i.test(portName.trim())) {
        details.push({ port: portName.trim().toUpperCase() });
      }
    }
    const pnpList = Array.isArray(parsed.pnp)
      ? parsed.pnp
      : parsed.pnp && typeof parsed.pnp === 'object'
        ? [parsed.pnp]
        : [];
    for (const item of pnpList) {
      const name = typeof item?.name === 'string' ? item.name : '';
      const m = /\((COM\d+)\)/i.exec(name);
      if (m) {
        details.push({
          port: m[1].toUpperCase(),
          description: name,
          hwid: typeof item?.hwid === 'string' ? item.hwid : undefined,
        });
      }
    }
    return { ok: true, details };
  } catch {
    return { ok: false, details: [] };
  }
}

async function scanWindowsPortsWithRegistry(): Promise<SerialPortInfo[]> {
  try {
    const { stdout } = await execFileAsync(
      'reg',
      ['query', 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM'],
      { timeout: 5000, windowsHide: true },
    );
    const details: SerialPortInfo[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      const m = /\sREG_SZ\s+(COM\d+)\s*$/i.exec(line);
      if (m) details.push({ port: m[1].toUpperCase() });
    }
    return details;
  } catch {
    return [];
  }
}

async function scanSerialPortDetailsAsync(): Promise<SerialPortInfo[]> {
  const byPort = new Map<string, SerialPortInfo>();

  // 1. Cross-platform pyserial (ships with LiteX): gives active ports + description + HWID.
  const pyResult = await scanPortsWithPython();
  for (const item of pyResult.details) {
    upsertPortDetail(byPort, item);
  }

  if (IS_WINDOWS) {
    // 2. Windows native PowerShell fallback/enrichment when pyserial is unavailable or returned nothing.
    if (!pyResult.ok || byPort.size === 0) {
      const psResult = await scanWindowsPortsWithPowerShell();
      for (const item of psResult.details) {
        upsertPortDetail(byPort, item);
      }
      // 3. Registry fallback only if both pyserial and PowerShell probes failed.
      if (!pyResult.ok && !psResult.ok) {
        const regDetails = await scanWindowsPortsWithRegistry();
        for (const item of regDetails) {
          upsertPortDetail(byPort, item);
        }
      }
    }
  } else if (byPort.size === 0) {
    // POSIX fallback when pyserial is unavailable or lists nothing.
    for (const devPath of scanSerialPorts()) {
      upsertPortDetail(byPort, { port: devPath });
    }
  }

  return Array.from(byPort.values()).sort((a, b) => compareSerialPorts(a.port, b.port));
}

async function scanSerialPortsAsync(): Promise<string[]> {
  const details = await scanSerialPortDetailsAsync();
  return details.map((d) => d.port);
}

function getFirmwareDir(slug: string): string {
  const safeSlug = sanitizeIdentifier(slug, 'project');
  const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
  const fwDir = resolveSafeWorkspacePath(projectDir, 'firmware');
  fs.mkdirSync(fwDir, { recursive: true });
  return fwDir;
}

function writeFirmwareFilesToDisk(slug: string, files: FirmwareFile[]): string {
  const fwDir = getFirmwareDir(slug);
  for (const file of files) {
    const safeRel = validateFirmwarePath(file.path);
    if (!safeRel) continue;
    const dest = resolveSafeWorkspacePath(fwDir, ...safeRel.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.content, 'utf8');
  }
  return fwDir;
}

function findRealLitexGeneratedHeaders(
  projectId: number,
  slug: string,
): { dir: string; headers: Record<string, string>; parsedMap: ParsedLitexMemoryMap } | null {
  const safeSlug = sanitizeIdentifier(slug, 'project');
  const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
  const candidates = [
    path.join(projectDir, 'build', 'sipeed_tang_nano_9k', 'software', 'include', 'generated'),
  ];
  if (IS_WINDOWS) {
    const homeDriveRoot = path.parse(os.homedir()).root;
    candidates.push(
      path.join(homeDriveRoot, 'ecs_b', `p${projectId}`, 'software', 'include', 'generated'),
      path.join(os.homedir(), '.eb', `p${projectId}`, 'software', 'include', 'generated'),
    );
  }
  for (const dir of candidates) {
    const csrPath = path.join(dir, 'csr.h');
    if (!fs.existsSync(csrPath)) continue;
    try {
      const headers: Record<string, string> = {};
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !/^[a-zA-Z0-9._-]+\.h$/.test(entry.name)) continue;
        headers[entry.name] = fs.readFileSync(path.join(dir, entry.name), 'utf8');
      }
      if (!headers['csr.h']) continue;

      const regionsLdPath = path.join(dir, 'regions.ld');
      const regionsLd = fs.existsSync(regionsLdPath) ? fs.readFileSync(regionsLdPath, 'utf8') : null;
      const csrJsonCandidates = [
        path.join(projectDir, 'generated', 'csr.json'),
        path.join(path.dirname(path.dirname(path.dirname(dir))), 'generated', 'csr.json'),
      ];
      let csrJson: string | null = null;
      for (const jp of csrJsonCandidates) {
        if (fs.existsSync(jp)) {
          csrJson = fs.readFileSync(jp, 'utf8');
          break;
        }
      }
      const parsedMap = parseLitexMemoryMap(headers, { regionsLd, csrJson });
      return { dir, headers, parsedMap };
    } catch {
      // ignore read failure
    }
  }
  return null;
}

function findBiosSramEnd(
  projectId: number,
  slug: string,
  parsedMap?: ParsedLitexMemoryMap | null,
): number | null {
  const safeSlug = sanitizeIdentifier(slug, 'project');
  const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
  const candidates = [
    path.join(projectDir, 'build', 'sipeed_tang_nano_9k', 'software', 'bios', 'bios.elf'),
  ];
  if (IS_WINDOWS) {
    const homeDriveRoot = path.parse(os.homedir()).root;
    candidates.push(
      path.join(homeDriveRoot, 'ecs_b', `p${projectId}`, 'software', 'bios', 'bios.elf'),
      path.join(os.homedir(), '.eb', `p${projectId}`, 'software', 'bios', 'bios.elf'),
    );
  }
  const sramBase = parsedMap?.sramBaseHex ? (parseInt(parsedMap.sramBaseHex, 16) || 0x01000000) >>> 0 : 0x01000000;
  const sramSize = parsedMap?.sramSizeBytes ?? 16384;
  for (const elfPath of candidates) {
    if (!fs.existsSync(elfPath)) continue;
    try {
      const buf = fs.readFileSync(elfPath);
      const end = readElf32SramEnd(buf, sramBase, sramSize);
      if (end !== null) return end;
    } catch {
      // ignore unreadable bios.elf
    }
  }
  return null;
}

function overlayRealAddressesOnBlocks(
  blocks: SchematicBlock[],
  parsedMap: ParsedLitexMemoryMap | null | undefined,
): SchematicBlock[] {
  if (!parsedMap) return blocks;
  return blocks.map((b) => {
    const nextProps = { ...b.properties };
    let nextBody = b.bodyLines;
    let changed = false;
    const instKey = sanitizeIdentifier(b.instanceName, b.blockType).toLowerCase();

    if (b.blockType === 'integrated_rom' && parsedMap.romBaseHex) {
      if (nextProps['Base Address'] !== parsedMap.romBaseHex) {
        nextProps['Base Address'] = parsedMap.romBaseHex;
        changed = true;
      }
    } else if (b.blockType === 'integrated_sram' && parsedMap.sramBaseHex) {
      if (nextProps['Base Address'] !== parsedMap.sramBaseHex) {
        nextProps['Base Address'] = parsedMap.sramBaseHex;
        nextBody = nextBody?.map((ln) =>
          ln.startsWith('Base:') ? `Base: ${parsedMap.sramBaseHex}` : ln,
        );
        changed = true;
      }
    } else if (b.blockType === 'uart' && parsedMap.csrBases['uart']) {
      if (nextProps['Base Address'] !== parsedMap.csrBases['uart']) {
        nextProps['Base Address'] = parsedMap.csrBases['uart'];
        changed = true;
      }
    } else if (b.blockType === 'timer' && parsedMap.csrBases['timer0']) {
      if (nextProps['Base Address'] !== parsedMap.csrBases['timer0']) {
        nextProps['Base Address'] = parsedMap.csrBases['timer0'];
        changed = true;
      }
    } else if (b.blockType === 'gpio_out') {
      const ledAddr = parsedMap.csrBases[instKey] ?? parsedMap.csrBases['led_gpio'];
      if (ledAddr && nextProps['Base Address'] !== ledAddr) {
        nextProps['Base Address'] = ledAddr;
        changed = true;
      }
    } else if (parsedMap.csrBases[instKey] && nextProps['Base Address'] !== parsedMap.csrBases[instKey]) {
      nextProps['Base Address'] = parsedMap.csrBases[instKey];
      changed = true;
    }

    return changed ? { ...b, properties: nextProps, bodyLines: nextBody } : b;
  });
}

function buildSyncedSupportHeaders(
  params: ReturnType<typeof extractSoCParams>,
  realGenerated: { dir: string; headers: Record<string, string>; parsedMap: ParsedLitexMemoryMap } | null,
): FirmwareFile[] {
  const realHeaders = realGenerated?.headers ?? null;
  const files: FirmwareFile[] = [
    {
      path: 'include/soc_config.h',
      language: 'header',
      content: generateSocConfigHeader(params),
      readonly: true,
    },
    {
      path: 'include/system.h',
      language: 'header',
      content: generateLitexSystemHeader(),
      readonly: true,
    },
    {
      path: 'include/hw/common.h',
      language: 'header',
      content: generateLitexCommonHeader(),
      readonly: true,
    },
    {
      path: 'include/generated/soc.h',
      language: 'header',
      content: realHeaders?.['soc.h'] ?? generateFallbackSocHeader(params),
      readonly: true,
    },
    {
      path: 'include/generated/mem.h',
      language: 'header',
      content: realHeaders?.['mem.h'] ?? generateFallbackMemHeader(params),
      readonly: true,
    },
    {
      path: 'include/generated/csr.h',
      language: 'header',
      content: realHeaders?.['csr.h'] ?? generateFallbackCsrHeader(params),
      readonly: true,
    },
  ];
  if (realHeaders) {
    for (const [name, content] of Object.entries(realHeaders)) {
      if (name === 'csr.h' || name === 'soc.h' || name === 'mem.h') continue;
      if (!/^[a-zA-Z0-9._-]+\.h$/.test(name)) continue;
      files.push({
        path: `include/generated/${name}`,
        language: 'header',
        content,
        readonly: true,
      });
    }
  }
  return files;
}

function patchStaleLinkerIfNeeded(
  linkerFile: FirmwareFile | undefined,
  params: ReturnType<typeof extractSoCParams>,
): FirmwareFile | null {
  if (!linkerFile) {
    return {
      path: 'linker.ld',
      language: 'ld',
      content: generateLinkerScript(params),
      readonly: false,
    };
  }
  const originMatch = /ORIGIN\s*=\s*(0x[0-9a-fA-F]+)/i.exec(linkerFile.content);
  if (!originMatch) return null;
  const originNum = parseInt(originMatch[1], 16) >>> 0;
  const isAncientOrigin = originMatch[1].toLowerCase() === '0x10000000' && params.sramBaseHex.toLowerCase() !== '0x10000000';
  const overlapsSramBase = originNum === params.sramBaseNum && params.fwLoadAddrNum > params.sramBaseNum;
  const overlapsBiosBss =
    params.biosSramEndNum !== null &&
    originNum >= params.sramBaseNum &&
    originNum < params.biosSramEndNum;
  if (isAncientOrigin || overlapsSramBase || overlapsBiosBss) {
    console.info(
      `[SDK] Patching linker.ld ORIGIN ${originMatch[1]} -> ${params.fwLoadAddrHex} (avoid live LiteX BIOS SRAM overlap${params.biosSramEndHex ? `; BIOS ends ${params.biosSramEndHex}` : ''}).`,
    );
    return {
      ...linkerFile,
      content: generateLinkerScript(params),
    };
  }
  return null;
}

function ensureFirmwareSeeded(projectId: number): { files: FirmwareFile[]; usingRealCsr: boolean; fwDir: string } | null {
  const canvas = getProjectCanvas(projectId);
  if (!canvas) return null;
  const realGenerated = findRealLitexGeneratedHeaders(projectId, canvas.project.slug);
  const biosSramEnd = findBiosSramEnd(projectId, canvas.project.slug, realGenerated?.parsedMap ?? null);
  let files = listFirmwareFiles(projectId);
  if (files.length === 0) {
    const defaults = generateDefaultFirmwareFiles(
      canvas.project,
      canvas.blocks,
      canvas.pinMappings,
      realGenerated?.headers ?? null,
      realGenerated?.parsedMap ?? null,
      biosSramEnd,
    );
    for (const f of defaults) {
      upsertFirmwareFile(projectId, f);
    }
    files = listFirmwareFiles(projectId);
  } else {
    // Backfill newly added readonly support headers & fix stale/BIOS-overlapping linker origin for existing projects
    const params = extractSoCParams(
      canvas.project,
      canvas.blocks,
      canvas.pinMappings,
      realGenerated?.parsedMap ?? null,
      biosSramEnd,
    );
    const supportHeaders = buildSyncedSupportHeaders(params, realGenerated);
    const existingByPath = new Map(files.map((f) => [f.path, f]));
    let changed = false;
    for (const h of supportHeaders) {
      const existing = existingByPath.get(h.path);
      if (!existing || (existing.readonly && existing.content !== h.content)) {
        upsertFirmwareFile(projectId, h);
        changed = true;
      }
    }
    const patchedLinker = patchStaleLinkerIfNeeded(existingByPath.get('linker.ld'), params);
    if (patchedLinker) {
      upsertFirmwareFile(projectId, patchedLinker);
      changed = true;
    }
    if (changed) {
      files = listFirmwareFiles(projectId);
    }
  }
  const fwDir = writeFirmwareFilesToDisk(canvas.project.slug, files);
  return { files, usingRealCsr: Boolean(realGenerated), fwDir };
}

function resolveRiscvToolPair(): { gcc: string; objcopy: string; size: string } {
  const gccCandidates = ['riscv-none-elf-gcc', 'riscv32-unknown-elf-gcc', 'riscv64-unknown-elf-gcc'];
  const gcc = resolveExecutable(gccCandidates);
  const gccBase = path.basename(gcc).toLowerCase();
  const prefix = gccBase.startsWith('riscv-none-elf')
    ? 'riscv-none-elf-'
    : gccBase.startsWith('riscv32-unknown-elf')
    ? 'riscv32-unknown-elf-'
    : gccBase.startsWith('riscv64-unknown-elf')
    ? 'riscv64-unknown-elf-'
    : 'riscv-none-elf-';
  return {
    gcc,
    objcopy: resolveExecutable([`${prefix}objcopy`]),
    size: resolveExecutable([`${prefix}size`]),
  };
}

async function startServer() {
  getDb();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin.replace(/\/$/, ''))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // 0. Health check
  app.get('/api/health', (_req, res) => {
    let dbOk = false;
    try {
      const row = getDb().prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      dbOk = row?.ok === 1;
    } catch {
      dbOk = false;
    }

    const payload = {
      status: dbOk ? 'ok' : 'degraded',
      service: 'soc-studio',
      database: dbOk ? 'ok' : 'error',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    };
    res.status(dbOk ? 200 : 503).json(payload);
  });

  // 1. System dependency check
  app.get('/api/system/check-deps', async (_req, res) => {
    try {
      const report = await runDependencyChecks();
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 2. Projects list & creation
  app.get('/api/projects', (_req, res) => {
    res.json({ projects: listProjects() });
  });

  app.post('/api/projects', (req, res) => {
    try {
      const rawName = String(req.body?.name ?? '').trim();
      const preset = isValidPresetId(req.body?.preset) ? req.body.preset : 'picorv32';
      const targetBoard = String(req.body?.targetBoard ?? 'Sipeed Tang Nano 9K');
      const targetFpga = String(req.body?.targetFpga ?? 'GW1NR-9C');

      const safeSlug = validateIdentifierStrict(rawName, 'project name');
      const dup = listProjects().find((p) => p.slug.toLowerCase() === safeSlug.toLowerCase());
      if (dup) {
        res.status(409).json({
          error: `A project named '${safeSlug}' already exists. Choose a different slug.`,
        });
        return;
      }
      const project = createProject(safeSlug, safeSlug, targetBoard, targetFpga, preset);
      console.info(`[${new Date().toISOString()}] [Project] Created '${project.slug}'`, {
        projectId: project.id,
        preset,
      });
      res.status(201).json({ project });
    } catch (err) {
      const msg = (err as Error).message;
      const isUnique = /UNIQUE constraint/i.test(msg);
      console.warn(`[${new Date().toISOString()}] [Project] Create failed`, { error: msg });
      res.status(isUnique ? 409 : 400).json({
        error: isUnique ? 'A project with this slug already exists.' : msg,
      });
    }
  });

  // Reset an existing project back to the latest verified preset (clears stale firmware & build cache)
  app.post('/api/projects/:id/reset', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project id' });
        return;
      }
      const existing = getProjectCanvas(id);
      if (!existing) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const inferredPreset = inferPresetFromBlocks(existing.blocks);
      const preset = isValidPresetId(req.body?.preset) ? req.body.preset : inferredPreset;

      const updated = resetProjectToPreset(id, preset);
      if (!updated) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      // Remove stale firmware/generated/build artifacts inside sandboxed project folder
      const safeSlug = sanitizeIdentifier(updated.project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
      for (const subdir of ['firmware', 'generated', 'build']) {
        const subPath = resolveSafeWorkspacePath(projectDir, subdir);
        if (fs.existsSync(subPath)) {
          fs.rmSync(subPath, { recursive: true, force: true });
        }
      }
      clearBuildCache(projectDir);
      if (IS_WINDOWS) {
        const homeDriveRoot = path.parse(os.homedir()).root;
        for (const shortDir of [
          path.join(homeDriveRoot, 'ecs_b', `p${id}`),
          path.join(os.homedir(), '.eb', `p${id}`),
        ]) {
          try {
            if (fs.existsSync(shortDir)) {
              fs.rmSync(shortDir, { recursive: true, force: true });
            }
          } catch {
            // ignore locked build cache cleanup error
          }
        }
      }

      const generatedFiles = generateSoCArtifacts(
        updated.project,
        updated.blocks,
        updated.nets,
        updated.pinMappings,
        null,
      );
      fs.mkdirSync(projectDir, { recursive: true });
      for (const file of generatedFiles) {
        const outPath = resolveSafeWorkspacePath(projectDir, file.path);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, file.content, 'utf8');
      }

      console.info(`[${new Date().toISOString()}] [Reset] Reset '${safeSlug}' to preset '${preset}' (versions/ preserved)`);
      res.json({
        ...updated,
        preset,
        generatedFiles,
      });
    } catch (err) {
      console.error(`[${new Date().toISOString()}] [Reset] Failed`, {
        projectId: req.params.id,
        error: (err as Error).message,
      });
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 3. Project schematic canvas load/save
  app.get('/api/projects/:id/canvas', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid project id' });
      return;
    }
    const payload = getProjectCanvas(id);
    if (!payload) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const realGenerated = findRealLitexGeneratedHeaders(id, payload.project.slug);
    const reconciled = reconcileBlocksAndPins(payload.blocks, payload.pinMappings, id);
    res.json({
      ...payload,
      blocks: overlayRealAddressesOnBlocks(reconciled.blocks, realGenerated?.parsedMap ?? null),
      pinMappings: reconciled.pinMappings,
    });
  });

  app.put('/api/projects/:id/canvas', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0 || !getProjectById(id)) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const blocks = Array.isArray(req.body?.blocks) ? (req.body.blocks as SchematicBlock[]) : [];
      const nets = Array.isArray(req.body?.nets) ? (req.body.nets as SchematicNet[]) : [];
      const pinMappings = Array.isArray(req.body?.pinMappings)
        ? (req.body.pinMappings as PinMapping[])
        : [];
      const targetBoard = typeof req.body?.targetBoard === 'string' ? req.body.targetBoard : undefined;

      for (const blk of blocks) {
        validateIdentifierStrict(blk.id, 'block id');
        blk.instanceName = sanitizeIdentifier(blk.instanceName, 'blk');
      }
      for (const pin of pinMappings) {
        pin.pinLabel = sanitizeIdentifier(pin.pinLabel, 'pin_io');
      }

      saveProjectCanvas(id, blocks, nets, pinMappings, targetBoard);
      res.json({ ok: true, savedAt: new Date().toISOString() });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  function inspectProjectBuildCache(projectId: number): BuildCacheStatus | null {
    try {
      const canvas = getProjectCanvas(projectId);
      if (!canvas) return null;
      const safeSlug = sanitizeIdentifier(canvas.project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
      const workspaceBuildDir = resolveSafeWorkspacePath(projectDir, 'build', 'sipeed_tang_nano_9k');

      let shortBuildDir: string | null = null;
      if (IS_WINDOWS) {
        const homeDriveRoot = path.parse(os.homedir()).root;
        for (const dir of [
          path.join(homeDriveRoot, 'ecs_b', `p${projectId}`),
          path.join(os.homedir(), '.eb', `p${projectId}`),
        ]) {
          if (fs.existsSync(dir)) {
            shortBuildDir = dir;
            break;
          }
        }
      }

      const activeBuildDir = shortBuildDir ?? workspaceBuildDir;
      const activeGatewareDir = path.join(activeBuildDir, 'gateware');
      const workspaceGatewareDir = path.join(workspaceBuildDir, 'gateware');
      const effectiveGatewareDir = fs.existsSync(activeGatewareDir)
        ? activeGatewareDir
        : workspaceGatewareDir;

      const activeFs = path.join(activeBuildDir, 'gateware', 'sipeed_tang_nano_9k.fs');
      const workspaceFs = path.join(workspaceBuildDir, 'gateware', 'sipeed_tang_nano_9k.fs');
      const effectiveFs = fileExistsNonEmpty(activeFs) ? activeFs : workspaceFs;

      const preRealGenerated = findRealLitexGeneratedHeaders(projectId, canvas.project.slug);
      const artifacts = generateSoCArtifacts(
        canvas.project,
        canvas.blocks,
        canvas.nets,
        canvas.pinMappings,
        preRealGenerated?.parsedMap ?? null,
      );
      const pyFile = artifacts.find((f) => f.path === 'target_tang_nano_9k.py')?.content ?? '';
      const cstFile = artifacts.find((f) => f.path === 'tang_nano_9k.cst')?.content ?? '';

      const targetHash = sha256Text(pyFile);
      const rtlHash = sha256Text(normalizeTargetForRtlHash(pyFile));
      const cstHash = sha256Text(cstFile);

      const manifest = readBuildCache(projectDir);
      const decision = decideBuildStage({
        forceRebuild: false,
        manifest,
        targetHash,
        rtlHash,
        cstHash,
        bitstreamPath: effectiveFs,
        gatewareDir: effectiveGatewareDir,
      });

      const parsedCmds = parseLitexApiculaScript(effectiveGatewareDir);
      const resolveGw = (p: string | null | undefined) =>
        p ? (path.isAbsolute(p) ? p : path.join(effectiveGatewareDir, p)) : null;

      const netlistExists = fileExistsNonEmpty(resolveGw(parsedCmds?.nextpnrInputJson));
      const routedExists = fileExistsNonEmpty(resolveGw(parsedCmds?.packInputJson));
      const fsExists = fileExistsNonEmpty(effectiveFs);
      let fsSize = 0;
      if (fsExists) {
        try {
          fsSize = fs.statSync(effectiveFs).size;
        } catch (statErr) {
          console.warn(`[${new Date().toISOString()}] [Cache] statSync race on bitstream`, {
            projectId,
            effectiveFs,
            error: (statErr as Error).message,
          });
          fsSize = 0;
        }
      }

      const hasCache = Boolean(manifest);
      const rtlMatches = hasCache && manifest!.rtlHash === rtlHash;
      const cstMatches = hasCache && manifest!.cstHash === cstHash;
      const targetMatches = hasCache && manifest!.targetHash === targetHash;

      return {
        hasCache,
        lastStage: manifest?.lastStage ?? null,
        lastDurationSec: manifest?.lastDurationSec ?? null,
        updatedAt: manifest?.updatedAt ?? null,
        nextStage: decision.stage,
        nextReason: decision.reason,
        stages: {
          rtl: !hasCache ? 'pending' : rtlMatches ? 'ready' : 'changed',
          synthesis: !hasCache
            ? 'pending'
            : !rtlMatches
            ? 'changed'
            : netlistExists
            ? 'ready'
            : 'missing',
          pnr: !hasCache
            ? 'pending'
            : !rtlMatches || !cstMatches
            ? 'changed'
            : routedExists
            ? 'ready'
            : 'missing',
          bitstream: !hasCache
            ? fsExists
              ? 'ready'
              : 'pending'
            : targetMatches && cstMatches
            ? fsExists
              ? 'ready'
              : 'missing'
            : 'changed',
        },
        bitstreamSize: fsSize,
      };
    } catch (err) {
      console.error(`[${new Date().toISOString()}] [Cache] Failed to inspect build cache`, {
        projectId,
        error: (err as Error).message,
      });
      return null;
    }
  }

  app.get('/api/projects/:id/build-cache', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project id' });
        return;
      }
      const cacheStatus = inspectProjectBuildCache(id);
      if (!cacheStatus) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      res.json({ cacheStatus });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 3b. Separated Version Snapshots (SoC Design vs Firmware inside .workspace/<slug>/versions/{soc,firmware}/)
  app.get('/api/projects/:id/versions', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project id' });
        return;
      }
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const scopeParam = req.query.scope;
      const scope = isValidVersionScope(scopeParam) ? scopeParam : undefined;
      if (scopeParam !== undefined && !scope) {
        res.status(400).json({ error: 'Invalid version scope (expected soc or firmware)' });
        return;
      }
      const safeSlug = sanitizeIdentifier(project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
      const versions = listProjectVersions(id, scope).map((v) => ({
        ...v,
        fileExists: versionSnapshotExists(projectDir, v.scope, v.fileName),
      }));
      res.json({
        versions,
        folders: {
          soc: `.workspace/${safeSlug}/versions/soc/`,
          firmware: `.workspace/${safeSlug}/versions/firmware/`,
        },
      });
    } catch (err) {
      logVersionEvent('error', 'Failed to list versions', {
        projectId: req.params.id,
        error: (err as Error).message,
      });
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:id/versions', (req, res) => {
    let writtenPath: string | null = null;
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project id' });
        return;
      }
      const scope = req.body?.scope;
      if (!isValidVersionScope(scope)) {
        res.status(400).json({ error: 'Invalid version scope (expected soc or firmware)' });
        return;
      }
      const label = sanitizeVersionText(req.body?.label, 80);
      if (!label) {
        res.status(400).json({ error: 'Version label is required' });
        return;
      }
      const note = sanitizeVersionText(req.body?.note, 300);

      const canvas = getProjectCanvas(id);
      if (!canvas) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const safeSlug = sanitizeIdentifier(canvas.project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
      const nextNum = getNextVersionNumber(id, scope);
      const versionTag = scope === 'soc' ? `soc-v${nextNum}` : `fw-v${nextNum}`;
      const fileName = buildVersionFileName(versionTag);

      let itemCount = 0;
      if (scope === 'soc') {
        const saved = writeSocVersionSnapshot(
          projectDir,
          versionTag,
          label,
          note,
          fileName,
          canvas,
        );
        writtenPath = saved.snapshotPath;
        itemCount = saved.itemCount;
      } else {
        ensureFirmwareSeeded(id);
        const fwFiles = listFirmwareFiles(id);
        const saved = writeFirmwareVersionSnapshot(
          projectDir,
          versionTag,
          label,
          note,
          fileName,
          canvas.project.slug,
          fwFiles,
        );
        writtenPath = saved.snapshotPath;
        itemCount = saved.itemCount;
      }

      let version;
      try {
        version = createProjectVersionRecord(
          id,
          scope,
          versionTag,
          label,
          note,
          fileName,
          itemCount,
        );
      } catch (dbErr) {
        // Roll back orphaned snapshot file if DB insert fails
        if (writtenPath && fs.existsSync(writtenPath)) {
          try {
            fs.unlinkSync(writtenPath);
          } catch {
            // ignore rollback unlink failure
          }
        }
        throw dbErr;
      }
      logVersionEvent('info', 'Created version record', {
        projectId: id,
        scope,
        versionTag,
        itemCount,
      });
      res.status(201).json({ version: { ...version, fileExists: true } });
    } catch (err) {
      const status = err instanceof VersionSnapshotError ? err.statusCode : 500;
      logVersionEvent('error', 'Failed to save version', {
        projectId: req.params.id,
        scope: req.body?.scope,
        error: (err as Error).message,
      });
      res.status(status).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:id/versions/:versionId/restore', (req, res) => {
    try {
      const id = Number(req.params.id);
      const versionId = Number(req.params.versionId);
      if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(versionId) || versionId <= 0) {
        res.status(400).json({ error: 'Invalid project or version id' });
        return;
      }
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const version = getProjectVersionById(id, versionId);
      if (!version) {
        res.status(404).json({ error: 'Version not found' });
        return;
      }

      const safeSlug = sanitizeIdentifier(project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);

      if (version.scope === 'soc') {
        const snapshot = readSocVersionSnapshot(projectDir, version.fileName);
        const safeBlocks = snapshot.blocks.map((blk) => ({
          ...blk,
          id: sanitizeIdentifier(blk.id, 'blk'),
          instanceName: sanitizeIdentifier(blk.instanceName, 'blk'),
        }));
        const safePins = snapshot.pinMappings.map((pin) => ({
          ...pin,
          pinLabel: sanitizeIdentifier(pin.pinLabel, 'pin_io'),
        }));
        const safeBoard =
          typeof snapshot.targetBoard === 'string' && snapshot.targetBoard.trim()
            ? snapshot.targetBoard.trim()
            : project.targetBoard;
        const safeClkHz =
          typeof snapshot.sysClkHz === 'number' && Number.isFinite(snapshot.sysClkHz) && snapshot.sysClkHz > 0
            ? snapshot.sysClkHz
            : project.sysClkHz;

        saveProjectCanvas(
          id,
          safeBlocks,
          snapshot.nets,
          safePins,
          safeBoard,
          safeClkHz,
        );
        const updatedCanvas = getProjectCanvas(id)!;
        const realGenerated = findRealLitexGeneratedHeaders(id, updatedCanvas.project.slug);
        const generatedFiles = generateSoCArtifacts(
          updatedCanvas.project,
          updatedCanvas.blocks,
          updatedCanvas.nets,
          updatedCanvas.pinMappings,
          realGenerated?.parsedMap ?? null,
        );
        fs.mkdirSync(projectDir, { recursive: true });
        for (const file of generatedFiles) {
          const outPath = resolveSafeWorkspacePath(projectDir, file.path);
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, file.content, 'utf8');
        }
        const cacheStatus = inspectProjectBuildCache(id);
        logVersionEvent('info', 'Restored SoC Design version', {
          projectId: id,
          versionTag: version.versionTag,
          blocks: updatedCanvas.blocks.length,
          pins: updatedCanvas.pinMappings.length,
        });
        res.json({
          scope: 'soc',
          version,
          canvas: updatedCanvas,
          generatedFiles,
          cacheStatus,
        });
        return;
      }

      // Restore Firmware snapshot without touching SoC Design
      const snapshot = readFirmwareVersionSnapshot(projectDir, version.fileName);
      const validFiles: FirmwareFile[] = [];
      for (const f of snapshot.files) {
        const safePath = validateFirmwarePath(String(f.path ?? ''));
        if (!safePath) {
          throw new VersionSnapshotError(
            `Invalid file path in firmware snapshot: ${String(f.path)}`,
            422,
          );
        }
        validFiles.push({
          path: safePath,
          language: detectFirmwareLanguage(safePath),
          content: String(f.content ?? ''),
          readonly: Boolean(f.readonly),
        });
      }
      replaceFirmwareFiles(id, validFiles);
      const fwDir = getFirmwareDir(project.slug);
      // Clear stale editable source & header files on disk while strictly preserving include/generated/
      const restoredSet = new Set(validFiles.map((f) => f.path));
      const cleanStaleDir = (relDir: string, preserveDirs: string[] = []) => {
        const absDir = resolveSafeWorkspacePath(fwDir, ...relDir.split('/'));
        if (!fs.existsSync(absDir)) return;
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
          const childRel = `${relDir}/${entry.name}`;
          if (preserveDirs.includes(childRel)) continue;
          if (entry.isDirectory()) {
            cleanStaleDir(childRel, preserveDirs);
            try {
              const childAbs = resolveSafeWorkspacePath(fwDir, ...childRel.split('/'));
              if (fs.readdirSync(childAbs).length === 0) {
                fs.rmdirSync(childAbs);
              }
            } catch {
              // ignore non-empty or locked dir cleanup failure
            }
          } else if (!restoredSet.has(childRel)) {
            try {
              fs.unlinkSync(resolveSafeWorkspacePath(fwDir, ...childRel.split('/')));
            } catch (unlinkErr) {
              logVersionEvent('warn', 'Could not remove stale firmware file during restore', {
                childRel,
                error: (unlinkErr as Error).message,
              });
            }
          }
        }
      };
      cleanStaleDir('src');
      cleanStaleDir('include', ['include/generated']);
      // Remove stale firmware binary outputs so the next flash matches restored code
      for (const staleBin of ['build/firmware.elf', 'build/firmware.bin']) {
        const binPath = resolveSafeWorkspacePath(fwDir, ...staleBin.split('/'));
        if (fs.existsSync(binPath)) {
          try {
            fs.unlinkSync(binPath);
          } catch (unlinkErr) {
            logVersionEvent('warn', 'Could not remove stale firmware binary during restore', {
              staleBin,
              error: (unlinkErr as Error).message,
            });
          }
        }
      }
      writeFirmwareFilesToDisk(project.slug, validFiles);
      logVersionEvent('info', 'Restored firmware version', {
        projectId: id,
        versionTag: version.versionTag,
        files: validFiles.length,
      });
      res.json({
        scope: 'firmware',
        version,
        files: listFirmwareFiles(id),
        binExists: false,
      });
    } catch (err) {
      const status = err instanceof VersionSnapshotError ? err.statusCode : 500;
      logVersionEvent('error', 'Failed to restore version', {
        projectId: req.params.id,
        versionId: req.params.versionId,
        error: (err as Error).message,
      });
      res.status(status).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/projects/:id/versions/:versionId', (req, res) => {
    try {
      const id = Number(req.params.id);
      const versionId = Number(req.params.versionId);
      if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(versionId) || versionId <= 0) {
        res.status(400).json({ error: 'Invalid project or version id' });
        return;
      }
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const version = getProjectVersionById(id, versionId);
      if (!version) {
        res.status(404).json({ error: 'Version not found' });
        return;
      }
      const safeSlug = sanitizeIdentifier(project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug);
      // Delete DB record first so users can always clean up corrupted/missing entries
      deleteProjectVersionRecord(id, versionId);
      try {
        const filePath = resolveVersionFilePath(projectDir, version.scope, version.fileName);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (fsErr) {
        logVersionEvent('warn', 'Deleted DB record but could not unlink snapshot file', {
          projectId: id,
          versionId,
          fileName: version.fileName,
          error: (fsErr as Error).message,
        });
      }
      logVersionEvent('info', 'Deleted version', {
        projectId: id,
        scope: version.scope,
        versionTag: version.versionTag,
      });
      res.json({ ok: true, id: versionId });
    } catch (err) {
      logVersionEvent('error', 'Failed to delete version', {
        projectId: req.params.id,
        versionId: req.params.versionId,
        error: (err as Error).message,
      });
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 4. Real Telemetry & Persisted Build History (no mocked UART replies)
  app.get('/api/projects/:id/telemetry', async (req, res) => {
    const id = Number(req.params.id);
    const canvas = getProjectCanvas(id);
    if (!canvas) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    const safeSlug = sanitizeIdentifier(canvas.project.slug, 'project');
    const csrJsonPath = resolveSafeWorkspacePath(getWorkspaceRoot(), safeSlug, 'generated', 'csr.json');
    let csrDescriptor: unknown = null;
    if (fs.existsSync(csrJsonPath)) {
      try {
        csrDescriptor = JSON.parse(fs.readFileSync(csrJsonPath, 'utf8'));
      } catch {
        csrDescriptor = null;
      }
    }
    const bitstreamPath = resolveSafeWorkspacePath(
      getWorkspaceRoot(),
      safeSlug,
      'build',
      'sipeed_tang_nano_9k',
      'gateware',
      'sipeed_tang_nano_9k.fs',
    );
    const serialPorts = await scanSerialPortsAsync();
    const buildCache = inspectProjectBuildCache(id);
    res.json({
      serialPorts,
      bitstreamExists: fs.existsSync(bitstreamPath),
      csrGenerated: Boolean(csrDescriptor),
      csrDescriptor,
      recentBuilds: listBuildJobs(id),
      buildCache,
    });
  });

  // 4b. Download compiled Gowin bitstream (.fs) for local openFPGALoader flashing
  app.get('/api/projects/:id/download/bitstream', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const workspaceRoot = getWorkspaceRoot();
      const safeSlug = sanitizeIdentifier(project.slug, 'project');
      const bitstreamPath = resolveSafeWorkspacePath(
        workspaceRoot,
        safeSlug,
        'build',
        'sipeed_tang_nano_9k',
        'gateware',
        'sipeed_tang_nano_9k.fs',
      );
      if (!fs.existsSync(bitstreamPath)) {
        res.status(404).json({
          error: "Bitstream (.fs) not found. Run 'Build SoC' first to synthesize the bitstream.",
        });
        return;
      }
      const realRoot = fs.realpathSync(workspaceRoot);
      const realBit = fs.realpathSync(bitstreamPath);
      if (!realBit.startsWith(realRoot + path.sep) || !fs.statSync(realBit).isFile()) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }
      const downloadName = `${safeSlug}_tang_nano_9k.fs`;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(realBit);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 4c. Download full build output archive (.tar.gz) including scripts, CSR, BIOS, and gateware
  app.get('/api/projects/:id/download/bundle', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const workspaceRoot = getWorkspaceRoot();
      const safeSlug = sanitizeIdentifier(project.slug, 'project');
      const projectDir = resolveSafeWorkspacePath(workspaceRoot, safeSlug);
      if (!fs.existsSync(projectDir)) {
        res.status(404).json({
          error: "Build workspace not found. Run 'Build SoC' or 'Generate Python Script' first.",
        });
        return;
      }
      const realRoot = fs.realpathSync(workspaceRoot);
      const realDir = fs.realpathSync(projectDir);
      if (realDir !== path.join(realRoot, safeSlug) || !fs.statSync(realDir).isDirectory()) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }

      const downloadName = `${safeSlug}_build.tar.gz`;
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const tarBin = resolveExecutable(['tar']);
      const tarProc = spawn(tarBin, ['-czf', '-', '-C', realRoot, safeSlug], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      res.on('close', () => {
        if (!res.writableEnded && !tarProc.killed) {
          try {
            tarProc.kill('SIGTERM');
          } catch {
            // ignore kill errors
          }
        }
      });

      tarProc.stdout.pipe(res);
      tarProc.on('error', (err) => {
        if (!res.headersSent) {
          res.status(500).json({ error: `Archive failed: ${err.message}` });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      tarProc.on('close', (code) => {
        if (code !== 0 && !res.writableEnded) {
          res.end();
        }
      });
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: (err as Error).message });
      }
    }
  });

  // 5. Generate LiteX Python + Gowin CST + CSR artifacts
  app.post('/api/projects/:id/generate', (req, res) => {
    try {
      const id = Number(req.params.id);
      const canvas = getProjectCanvas(id);
      if (!canvas) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const realGenerated = findRealLitexGeneratedHeaders(id, canvas.project.slug);
      const files = generateSoCArtifacts(
        canvas.project,
        canvas.blocks,
        canvas.nets,
        canvas.pinMappings,
        realGenerated?.parsedMap ?? null,
      );
      const workspaceDir = writeGeneratedArtifactsToSandbox(canvas.project.slug, files);
      res.json({ files, workspaceDir: path.basename(workspaceDir) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // 6. Real Build SoC / Flash via JTAG / Generate Script (Zero simulated/dummy fallbacks)
  app.post('/api/projects/:id/build', async (req, res) => {
    try {
      const id = Number(req.params.id);
      const canvas = getProjectCanvas(id);
      if (!canvas) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const modeRaw = String(req.body?.mode ?? 'build_soc');
      const mode =
        modeRaw === 'flash_jtag' ||
        modeRaw === 'generate_script' ||
        modeRaw === 'build_soc'
          ? modeRaw
          : 'build_soc';
      const forceRebuild = Boolean(req.body?.forceRebuild);

      const wantsStream =
        Boolean(req.body?.stream) ||
        String(req.headers.accept ?? '').includes('application/x-ndjson');

      const now = () => new Date().toLocaleTimeString('en-US', { hour12: false });
      const logs: BuildLogEntry[] = [];
      let logSeq = 0;

      if (wantsStream) {
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();
      }

      let clientClosed = false;
      let activeChild: ReturnType<typeof spawn> | null = null;
      res.on('close', () => {
        if (!res.writableEnded) {
          clientClosed = true;
          if (activeChild && !activeChild.killed) {
            try {
              activeChild.kill('SIGTERM');
            } catch {
              // ignore kill errors
            }
          }
        }
      });

      const writeEvent = (payload: Record<string, unknown>) => {
        if (!wantsStream || clientClosed || res.writableEnded) return;
        res.write(`${JSON.stringify(payload)}\n`);
      };

      const pushLog = (stream: BuildLogEntry['stream'], message: string) => {
        const entry: BuildLogEntry = {
          id: `${Date.now()}_${logSeq++}`,
          timestamp: now(),
          stream,
          message,
        };
        if (logs.length < 2000) {
          logs.push(entry);
        } else {
          logs.shift();
          logs.push(entry);
        }
        writeEvent({ type: 'log', entry });
      };

      const pushPhase = (label: string) => {
        writeEvent({ type: 'phase', label });
      };

      const finish = (
        statusCode: number,
        payload: {
          jobId: number;
          mode: typeof mode;
          simulated: false;
          status: 'succeeded' | 'failed';
          missingDependencies?: string[];
          cacheStage?: BuildStage;
          generatedFiles: GeneratedFile[];
        },
      ) => {
        if (wantsStream) {
          writeEvent({ type: 'done', ...payload });
          if (!res.writableEnded) res.end();
        } else {
          res.status(statusCode).json({ ...payload, logs });
        }
      };

      let lastPhase = '';
      const detectBuildPhase = (line: string) => {
        let next = '';
        if (/software\/libc\b|picolibc/i.test(line)) {
          next = 'Compiling picolibc runtime...';
        } else if (/libcompiler_rt|libbase|libfatfs|liblitespi/i.test(line)) {
          next = 'Compiling LiteX support libraries...';
        } else if (/software\/bios\b|bios\.elf|bios\.bin/i.test(line)) {
          next = 'Building LiteX BIOS firmware...';
        } else if (/Creating SoC\.\.\.|Finalized SoC:|Initializing ROM/i.test(line)) {
          next = 'Elaborating LiteX SoC & Wishbone bus...';
        } else if (/\byosys\b|Executing .* pass|Generating Verilog/i.test(line)) {
          next = 'Running Yosys RTL synthesis...';
        } else if (/nextpnr-himbaechel|nextpnr-gowin|Info: Packing|Info: Placing|Info: Routing/i.test(line)) {
          next = 'Running nextpnr place & route...';
        } else if (/gowin_pack|Generating bitstream/i.test(line)) {
          next = 'Packing Gowin bitstream (.fs)...';
        } else if (/openFPGALoader|JTAG|Erasing|Writing|Verifying/i.test(line)) {
          next = 'Flashing Tang Nano 9K via JTAG...';
        }
        if (next && next !== lastPhase) {
          lastPhase = next;
          pushPhase(next);
        }
      };

      const runStreamingCommand = (
        cmd: string,
        args: string[],
        cwd: string,
        timeoutMs: number,
      ): Promise<number> =>
        new Promise((resolve, reject) => {
          const child = spawn(cmd, args, {
            cwd,
            env: {
              ...env,
              PYTHONUNBUFFERED: '1',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          activeChild = child;

          const startedAt = Date.now();
          let timedOut = false;
          const timer = setTimeout(() => {
            timedOut = true;
            try {
              if (IS_WINDOWS && child.pid) {
                spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
                  stdio: 'ignore',
                  windowsHide: true,
                });
              } else {
                child.kill('SIGTERM');
              }
            } catch {
              // ignore kill errors
            }
          }, timeoutMs);

          const attachStream = (
            readable: NodeJS.ReadableStream | null,
            streamKind: 'stdout' | 'stderr',
          ) => {
            if (!readable) return;
            let remainder = '';
            readable.on('data', (chunk: Buffer) => {
              const text = remainder + chunk.toString('utf8');
              const lines = text.split(/\r?\n/);
              remainder = lines.pop() ?? '';
              for (const rawLine of lines) {
                const line = rawLine.trimEnd();
                if (!line) continue;
                detectBuildPhase(line);
                pushLog(streamKind, line);
              }
            });
            readable.on('end', () => {
              const tail = remainder.trimEnd();
              if (tail) {
                detectBuildPhase(tail);
                pushLog(streamKind, tail);
              }
            });
          };

          attachStream(child.stdout, 'stdout');
          attachStream(child.stderr, 'stderr');

          child.on('error', (err) => {
            clearTimeout(timer);
            activeChild = null;
            reject(err);
          });

          child.on('close', (code) => {
            clearTimeout(timer);
            activeChild = null;
            const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
            if (timedOut) {
              reject(
                new Error(
                  `Build timed out after ${Math.round(timeoutMs / 1000)}s (elapsed ${elapsedSec}s)`,
                ),
              );
              return;
            }
            resolve(code ?? 1);
          });
        });

      pushPhase('Generating LiteX artifacts...');
      const preRealGenerated = findRealLitexGeneratedHeaders(id, canvas.project.slug);
      const files = generateSoCArtifacts(
        canvas.project,
        canvas.blocks,
        canvas.nets,
        canvas.pinMappings,
        preRealGenerated?.parsedMap ?? null,
      );
      const projectDir = writeGeneratedArtifactsToSandbox(canvas.project.slug, files);
      writeEvent({ type: 'files', generatedFiles: files });
      pushLog('info', `[Workspace] Wrote ${files.length} artifacts to .workspace/${canvas.project.slug}/`);

      if (mode === 'generate_script') {
        pushLog('success', 'LiteX target_tang_nano_9k.py, tang_nano_9k.cst, and generated/csr.{h,json} written to disk.');
        const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
        finish(200, { jobId, mode, simulated: false, status: 'succeeded', generatedFiles: files });
        return;
      }

      pushPhase('Checking FPGA toolchain...');
      const deps = await runDependencyChecks();
      const depMap = Object.fromEntries(deps.items.map((d) => [d.id, d]));
      const env = buildToolchainEnv();
      const pythonBin = resolveExecutable(getPythonCandidates());

      if (mode === 'build_soc') {
        const missing = ['litex', 'yosys', 'nextpnr-gowin', 'riscv-gcc'].filter(
          (k) => !depMap[k]?.available,
        );
        if (missing.length > 0) {
          pushLog(
            'stderr',
            `[TOOLCHAIN MISSING] Cannot execute hardware synthesis: missing [${missing.join(', ')}].`,
          );
          pushLog(
            'warn',
            IS_WINDOWS
              ? 'Run scripts\\install_windows.ps1 (native Windows, no WSL) and verify in Settings -> Re-Check Toolchain.'
              : 'Run scripts/install_full_stack_colab.sh (or SoC_Studio_Colab_Runtime.ipynb) and verify in Settings -> Re-Check Toolchain.',
          );
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          finish(422, {
            jobId,
            mode,
            simulated: false,
            status: 'failed',
            missingDependencies: missing,
            generatedFiles: files,
          });
          return;
        }

        try {
          const scriptPath = resolveSafeWorkspacePath(projectDir, 'target_tang_nano_9k.py');
          const cstPath = resolveSafeWorkspacePath(projectDir, 'tang_nano_9k.cst');
          const baseBuildArgs = [scriptPath, '--toolchain', 'apicula'];
          let shortBuildDir: string | null = null;

          if (IS_WINDOWS) {
            // LiteX bios/Makefile invokes `python3 -m litex.soc.software.crcfbigen`,
            // while Windows venv only creates python.exe. Without venv python3.exe,
            // PATH falls through to OSS CAD Suite's lib\python3.exe (no litex module).
            const pyDir = path.dirname(pythonBin);
            const py3Path = path.join(pyDir, 'python3.exe');
            if (
              path.basename(pythonBin).toLowerCase() === 'python.exe' &&
              fs.existsSync(pythonBin) &&
              !fs.existsSync(py3Path)
            ) {
              try {
                fs.copyFileSync(pythonBin, py3Path);
                pushLog('info', `[Windows] Created venv alias ${py3Path} for LiteX Makefiles.`);
              } catch (aliasErr) {
                pushLog('warn', `[Windows] Could not create python3.exe alias: ${(aliasErr as Error).message}`);
              }
            }

            // Avoid Windows MAX_PATH (260 chars) in Meson + riscv-none-elf-gcc (cc1.exe)
            // when building pythondata_software_picolibc from a deep repo folder.
            const homeDriveRoot = path.parse(os.homedir()).root;
            const candidates = [
              path.join(homeDriveRoot, 'ecs_b', `p${id}`),
              path.join(os.homedir(), '.eb', `p${id}`),
            ];
            for (const dir of candidates) {
              try {
                fs.mkdirSync(dir, { recursive: true });
                shortBuildDir = dir;
                break;
              } catch {
                // try fallback
              }
            }
            if (shortBuildDir) {
              baseBuildArgs.push('--output-dir', shortBuildDir);
              pushLog('info', `[Windows] Using short LiteX build dir to avoid MAX_PATH (260): ${shortBuildDir}`);
            }
          }

          const workspaceBuildDir = resolveSafeWorkspacePath(projectDir, 'build', 'sipeed_tang_nano_9k');
          const activeBuildDir = shortBuildDir ?? workspaceBuildDir;
          const activeGatewareDir = path.join(activeBuildDir, 'gateware');
          const workspaceGatewareDir = path.join(workspaceBuildDir, 'gateware');
          const bitstreamRelPath = path.join('gateware', 'sipeed_tang_nano_9k.fs');
          const activeBitstreamPath = path.join(activeBuildDir, bitstreamRelPath);
          const workspaceBitstreamPath = path.join(workspaceBuildDir, bitstreamRelPath);

          let scriptContent = '';
          let cstContent = '';
          try {
            scriptContent = fs.readFileSync(scriptPath, 'utf8');
            cstContent = fs.existsSync(cstPath) ? fs.readFileSync(cstPath, 'utf8') : '';
            const fifoMatch = /uart_fifo_depth\s*=\s*(\d+)/.exec(scriptContent);
            const cpuMatch = /cpu_type\s*=\s*"([^"]+)"/.exec(scriptContent);
            const sramMatch = /integrated_sram_size\s*=\s*(0x[0-9a-fA-F]+)/.exec(scriptContent);
            pushLog(
              'info',
              `[SoC Config] CPU=${cpuMatch?.[1] ?? 'picorv32'} | uart_fifo_depth=${fifoMatch?.[1] ?? 'default'} | SRAM size=${sramMatch?.[1] ?? '0x4000'}`,
            );
          } catch {
            // ignore preview read error
          }

          const targetHash = sha256Text(scriptContent);
          const rtlHash = sha256Text(normalizeTargetForRtlHash(scriptContent));
          const cstHash = sha256Text(cstContent);

          if (forceRebuild) {
            clearBuildCache(projectDir);
          }

          const existingCache = forceRebuild ? null : readBuildCache(projectDir);
          const effectiveBitstreamPath = fileExistsNonEmpty(activeBitstreamPath)
            ? activeBitstreamPath
            : workspaceBitstreamPath;
          const effectiveGatewareDir = fs.existsSync(activeGatewareDir)
            ? activeGatewareDir
            : workspaceGatewareDir;

          const decision = decideBuildStage({
            forceRebuild,
            manifest: existingCache,
            targetHash,
            rtlHash,
            cstHash,
            bitstreamPath: effectiveBitstreamPath,
            gatewareDir: effectiveGatewareDir,
          });

          const syncOutputsToWorkspace = () => {
            if (!shortBuildDir) return;
            fs.mkdirSync(workspaceBuildDir, { recursive: true });
            const syncSubdirs = [
              'gateware',
              path.join('software', 'include'),
              path.join('software', 'bios'),
            ];
            for (const rel of syncSubdirs) {
              const srcSub = path.join(shortBuildDir, rel);
              const dstSub = path.join(workspaceBuildDir, rel);
              if (fs.existsSync(srcSub)) {
                fs.mkdirSync(path.dirname(dstSub), { recursive: true });
                fs.cpSync(srcSub, dstSub, { recursive: true, force: true });
              }
            }
            const srcCsrCsv = path.join(shortBuildDir, 'csr.csv');
            if (fs.existsSync(srcCsrCsv)) {
              fs.copyFileSync(srcCsrCsv, path.join(workspaceBuildDir, 'csr.csv'));
            }
            pushLog(
              'info',
              `[Workspace] Synced gateware, include, and BIOS outputs into .workspace/${canvas.project.slug}/build/sipeed_tang_nano_9k/`,
            );
          };

          const finalizeSuccess = (stage: BuildStage, elapsedSec: number, message: string) => {
            const finalBitstream = fileExistsNonEmpty(activeBitstreamPath)
              ? activeBitstreamPath
              : workspaceBitstreamPath;
            const finalGateware = fs.existsSync(activeGatewareDir)
              ? activeGatewareDir
              : workspaceGatewareDir;
            const finalSize = fileExistsNonEmpty(finalBitstream) ? fs.statSync(finalBitstream).size : 0;
            if (finalSize > 0) {
              writeBuildCache(projectDir, {
                version: 1,
                updatedAt: new Date().toISOString(),
                targetHash,
                rtlHash,
                cstHash,
                verilogHash: computeGatewareVerilogHash(finalGateware) ?? existingCache?.verilogHash ?? null,
                bitstreamPath: finalBitstream,
                bitstreamSize: finalSize,
                lastStage: stage,
                lastDurationSec: elapsedSec,
              });
            }
            pushLog('success', message);
            const postRealGenerated = findRealLitexGeneratedHeaders(id, canvas.project.slug);
            const syncedFiles = postRealGenerated
              ? generateSoCArtifacts(
                  canvas.project,
                  canvas.blocks,
                  canvas.nets,
                  canvas.pinMappings,
                  postRealGenerated.parsedMap,
                )
              : files;
            if (postRealGenerated) {
              writeGeneratedArtifactsToSandbox(canvas.project.slug, syncedFiles);
              writeEvent({ type: 'files', generatedFiles: syncedFiles });
              pushLog(
                'info',
                `[Memory Map] Synced from LiteX mem.h/csr.h: ROM ${postRealGenerated.parsedMap.romBaseHex ?? '0x00000000'} | SRAM ${postRealGenerated.parsedMap.sramBaseHex ?? '0x01000000'} | CSR ${postRealGenerated.parsedMap.csrBaseHex ?? '0x82000000'}`,
              );
            }
            const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
            finish(200, {
              jobId,
              mode,
              simulated: false,
              status: 'succeeded',
              cacheStage: stage,
              generatedFiles: syncedFiles,
            });
          };

          const resolveStageBinary = (rawBin: string): string => {
            const base = rawBin.replace(/^["']|["']$/g, '');
            if (path.isAbsolute(base) && fs.existsSync(base)) return base;
            const stem = base.replace(/\.exe$/i, '');
            return resolveExecutable(IS_WINDOWS ? [`${stem}.exe`, stem] : [stem, base]);
          };

          const runIncrementalCommand = async (rawArgs: string[], cwdDir: string, timeoutMs: number) => {
            const bin = resolveStageBinary(rawArgs[0]);
            const args = rawArgs.slice(1);
            pushLog('info', `$ ${path.basename(bin)} ${args.join(' ')}`);
            return runStreamingCommand(bin, args, cwdDir, timeoutMs);
          };

          pushLog('info', `[Cache] Strategy: ${decision.stage.toUpperCase()} — ${decision.reason}`);
          const buildStartedAt = Date.now();

          // Level 0: Exact cache hit — skip everything!
          if (decision.stage === 'cached') {
            if (shortBuildDir && !fileExistsNonEmpty(workspaceBitstreamPath) && fileExistsNonEmpty(activeBitstreamPath)) {
              syncOutputsToWorkspace();
            }
            const elapsedSec = Math.max(0, Math.round((Date.now() - buildStartedAt) / 1000));
            finalizeSuccess(
              'cached',
              elapsedSec,
              `[Cache HIT] Reusing existing bitstream (.fs) — skipped LiteX, Yosys, and nextpnr (${elapsedSec}s). Use Build -> Force Clean Rebuild to rebuild from scratch.`,
            );
            return;
          }

          // Level 1: Bitstream pack only (routed netlist already matches)
          if (decision.stage === 'pack') {
            const parsedCmds = parseLitexApiculaScript(effectiveGatewareDir);
            if (parsedCmds) {
              pushPhase('Packing cached routed netlist (gowin_pack)...');
              const packCode = await runIncrementalCommand(parsedCmds.packArgs, effectiveGatewareDir, 120_000);
              if (packCode === 0 && fileExistsNonEmpty(path.join(effectiveGatewareDir, 'sipeed_tang_nano_9k.fs'))) {
                if (effectiveGatewareDir === activeGatewareDir) syncOutputsToWorkspace();
                const elapsedSec = Math.round((Date.now() - buildStartedAt) / 1000);
                finalizeSuccess(
                  'pack',
                  elapsedSec,
                  `[Cache] Bitstream packed from cached routed netlist in ${elapsedSec}s (skipped Yosys & nextpnr).`,
                );
                return;
              }
              pushLog('warn', `[Cache] gowin_pack failed (exit ${packCode}) — falling back to full build.`);
            }
          }

          // Level 2: Pinout / IO constraint change only -> regenerate .cst (run=False), verify Verilog unchanged, run nextpnr + gowin_pack (skip Yosys!)
          let runFullBuild = decision.stage === 'full';
          if (decision.stage === 'pnr_pack' && existingCache?.verilogHash) {
            pushPhase('Refreshing LiteX constraints (.cst) without synthesis...');
            pushLog('info', `[Cache] Running LiteX elaboration only (no --build) to regenerate exact .cst...`);
            const regenCode = await runStreamingCommand(pythonBin, baseBuildArgs, projectDir, 120_000);
            const newVerilogHash = regenCode === 0 ? computeGatewareVerilogHash(activeGatewareDir) : null;
            const parsedCmds = regenCode === 0 ? parseLitexApiculaScript(activeGatewareDir) : null;
            const netlistPath = parsedCmds?.nextpnrInputJson
              ? path.isAbsolute(parsedCmds.nextpnrInputJson)
                ? parsedCmds.nextpnrInputJson
                : path.join(activeGatewareDir, parsedCmds.nextpnrInputJson)
              : null;

            if (regenCode !== 0) {
              pushLog('warn', `[Cache] Constraint refresh failed (exit ${regenCode}) — falling back to full build.`);
              runFullBuild = true;
            } else if (!newVerilogHash || newVerilogHash !== existingCache.verilogHash) {
              pushLog('warn', '[Cache] Generated Verilog changed after elaboration — falling back to full build.');
              runFullBuild = true;
            } else if (!parsedCmds || !fileExistsNonEmpty(netlistPath)) {
              pushLog('warn', '[Cache] Cached Yosys JSON netlist missing — falling back to full build.');
              runFullBuild = true;
            } else {
              pushPhase('Skipping Yosys — running nextpnr place & route...');
              pushLog('info', '[Cache] Verilog matches last synthesis byte-for-byte — skipping Yosys.');
              const pnrCode = await runIncrementalCommand(parsedCmds.nextpnrArgs, activeGatewareDir, 900_000);
              if (pnrCode !== 0) {
                pushLog('stderr', `Place & route failed with exit code ${pnrCode}.`);
                const jobId = recordBuildJob(id, mode, 'failed', false, logs);
                finish(500, { jobId, mode, simulated: false, status: 'failed', cacheStage: 'pnr_pack', generatedFiles: files });
                return;
              }
              pushPhase('Packing bitstream (gowin_pack)...');
              const packCode = await runIncrementalCommand(parsedCmds.packArgs, activeGatewareDir, 120_000);
              if (packCode !== 0 || !fileExistsNonEmpty(activeBitstreamPath)) {
                pushLog('stderr', `Bitstream packing failed with exit code ${packCode}.`);
                const jobId = recordBuildJob(id, mode, 'failed', false, logs);
                finish(500, { jobId, mode, simulated: false, status: 'failed', cacheStage: 'pnr_pack', generatedFiles: files });
                return;
              }
              syncOutputsToWorkspace();
              const elapsedSec = Math.round((Date.now() - buildStartedAt) / 1000);
              finalizeSuccess(
                'pnr_pack',
                elapsedSec,
                `[Cache] Incremental PnR + pack succeeded in ${elapsedSec}s (skipped Yosys synthesis).`,
              );
              return;
            }
          } else if (decision.stage === 'pack') {
            runFullBuild = true;
          }

          if (runFullBuild) {
            const fullBuildArgs = [...baseBuildArgs, '--build'];
            pushPhase('Starting full LiteX + Apicula synthesis...');
            pushLog('info', `$ ${pythonBin} ${fullBuildArgs.map((a) => (a === scriptPath ? path.basename(a) : a)).join(' ')}`);
            const exitCode = await runStreamingCommand(
              pythonBin,
              fullBuildArgs,
              projectDir,
              1_800_000,
            );
            const buildElapsedSec = Math.round((Date.now() - buildStartedAt) / 1000);
            if (exitCode === 0) {
              syncOutputsToWorkspace();
              finalizeSuccess(
                'full',
                buildElapsedSec,
                `Real LiteX + Yosys + nextpnr bitstream synthesis succeeded in ${buildElapsedSec}s.`,
              );
            } else {
              pushLog('stderr', `Hardware synthesis failed with exit code ${exitCode}.`);
              const jobId = recordBuildJob(id, mode, 'failed', false, logs);
              finish(500, { jobId, mode, simulated: false, status: 'failed', cacheStage: 'full', generatedFiles: files });
            }
            return;
          }
        } catch (err) {
          pushLog('stderr', `Hardware synthesis failed: ${(err as Error).message}`);
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          finish(500, { jobId, mode, simulated: false, status: 'failed', generatedFiles: files });
          return;
        }
      }

      if (mode === 'flash_jtag') {
        if (!depMap['openfpgaloader']?.available) {
          pushLog('stderr', '[TOOLCHAIN MISSING] openFPGALoader binary not found in PATH.');
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          finish(422, {
            jobId,
            mode,
            simulated: false,
            status: 'failed',
            missingDependencies: ['openfpgaloader'],
            generatedFiles: files,
          });
          return;
        }

        const bitPath = resolveSafeWorkspacePath(
          projectDir,
          'build',
          'sipeed_tang_nano_9k',
          'gateware',
          'sipeed_tang_nano_9k.fs',
        );
        if (!fs.existsSync(bitPath)) {
          pushLog('stderr', `Bitstream file not found at ${bitPath}. Run 'Build SoC' first.`);
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          finish(422, { jobId, mode, simulated: false, status: 'failed', generatedFiles: files });
          return;
        }

        try {
          const loaderBin = resolveExecutable(['openFPGALoader']);
          pushPhase('Flashing Tang Nano 9K via JTAG...');
          pushLog('info', `$ ${loaderBin} -b tangnano9k ${bitPath}`);
          const exitCode = await runStreamingCommand(
            loaderBin,
            ['-b', 'tangnano9k', bitPath],
            projectDir,
            60_000,
          );
          if (exitCode === 0) {
            pushLog('success', 'Bitstream loaded onto Tang Nano 9K via openFPGALoader.');
            const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
            finish(200, { jobId, mode, simulated: false, status: 'succeeded', generatedFiles: files });
          } else {
            pushLog('stderr', `openFPGALoader exited with code ${exitCode}.`);
            const jobId = recordBuildJob(id, mode, 'failed', false, logs);
            finish(500, { jobId, mode, simulated: false, status: 'failed', generatedFiles: files });
          }
          return;
        } catch (err) {
          pushLog('stderr', `openFPGALoader JTAG error: ${(err as Error).message}`);
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          finish(500, { jobId, mode, simulated: false, status: 'failed', generatedFiles: files });
          return;
        }
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: (err as Error).message });
      } else if (!res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'done', status: 'failed', error: (err as Error).message })}\n`);
        res.end();
      }
    }
  });

  // 7. Firmware SDK workspace endpoints (Vivado -> Xilinx SDK style sub-implementation)
  app.get('/api/projects/:id/firmware/ports', async (_req, res) => {
    const portDetails = await scanSerialPortDetailsAsync();
    const ports = portDetails.map((d) => d.port);
    res.json({ ports, portDetails, checkedAt: new Date().toISOString() });
  });

  app.get('/api/projects/:id/firmware/files', (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const seeded = ensureFirmwareSeeded(id);
      if (!seeded) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const elfPath = path.join(seeded.fwDir, 'build', 'firmware.elf');
      const binPath = path.join(seeded.fwDir, 'build', 'firmware.bin');
      res.json({
        files: seeded.files,
        usingRealCsr: seeded.usingRealCsr,
        elfExists: fs.existsSync(elfPath),
        binExists: fs.existsSync(binPath),
        binSize: fs.existsSync(binPath) ? fs.statSync(binPath).size : 0,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/projects/:id/firmware/files', (req, res) => {
    try {
      const id = Number(req.params.id);
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const body = req.body as { path?: string; content?: string; files?: Array<{ path: string; content: string }> };
      const incoming = Array.isArray(body.files)
        ? body.files
        : typeof body.path === 'string' && typeof body.content === 'string'
        ? [{ path: body.path, content: body.content }]
        : [];
      if (incoming.length === 0) {
        res.status(400).json({ error: 'No firmware files provided' });
        return;
      }

      const existingMap = new Map(listFirmwareFiles(id).map((f) => [f.path, f]));
      const saved: FirmwareFile[] = [];
      for (const item of incoming) {
        const safePath = validateFirmwarePath(item.path);
        if (!safePath) {
          res.status(400).json({ error: `Invalid firmware file path: ${item.path}` });
          return;
        }
        const existing = existingMap.get(safePath);
        if (existing?.readonly) {
          continue;
        }
        const fwFile: FirmwareFile = {
          path: safePath,
          language: detectFirmwareLanguage(safePath),
          content: String(item.content ?? ''),
          readonly: false,
        };
        upsertFirmwareFile(id, fwFile);
        saved.push(fwFile);
      }

      writeFirmwareFilesToDisk(project.slug, saved);
      res.json({ files: listFirmwareFiles(id), savedCount: saved.length });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/projects/:id/firmware/files', (req, res) => {
    try {
      const id = Number(req.params.id);
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const rawPath = String(req.body?.path ?? req.query?.path ?? '');
      const safePath = validateFirmwarePath(rawPath);
      if (!safePath) {
        res.status(400).json({ error: 'Invalid firmware file path' });
        return;
      }
      const deleted = deleteFirmwareFile(id, safePath);
      if (!deleted) {
        res.status(404).json({ error: 'File not found or is read-only' });
        return;
      }
      const fwDir = getFirmwareDir(project.slug);
      const diskPath = resolveSafeWorkspacePath(fwDir, ...safePath.split('/'));
      if (fs.existsSync(diskPath)) {
        try {
          fs.unlinkSync(diskPath);
        } catch {
          // ignore unlink error
        }
      }
      res.json({ files: listFirmwareFiles(id) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:id/firmware/sync', (req, res) => {
    try {
      const id = Number(req.params.id);
      const canvas = getProjectCanvas(id);
      if (!canvas) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      ensureFirmwareSeeded(id);
      const realGenerated = findRealLitexGeneratedHeaders(id, canvas.project.slug);
      const biosSramEnd = findBiosSramEnd(id, canvas.project.slug, realGenerated?.parsedMap ?? null);
      const params = extractSoCParams(
        canvas.project,
        canvas.blocks,
        canvas.pinMappings,
        realGenerated?.parsedMap ?? null,
        biosSramEnd,
      );

      const syncedFiles = buildSyncedSupportHeaders(params, realGenerated);
      const existingLinker = listFirmwareFiles(id).find((f) => f.path === 'linker.ld');
      const patchedLinker = req.body?.updateLinker
        ? {
            path: 'linker.ld',
            language: 'ld' as const,
            content: generateLinkerScript(params),
            readonly: false,
          }
        : patchStaleLinkerIfNeeded(existingLinker, params);
      if (patchedLinker) {
        syncedFiles.push(patchedLinker);
      }
      for (const f of syncedFiles) {
        upsertFirmwareFile(id, f);
      }
      writeFirmwareFilesToDisk(canvas.project.slug, syncedFiles);
      const syncedNames = realGenerated ? Object.keys(realGenerated.headers).join(', ') : 'fallback csr.h, soc.h, mem.h';
      res.json({
        files: listFirmwareFiles(id),
        usingRealCsr: Boolean(realGenerated),
        sramBaseHex: params.fwLoadAddrHex,
        csrBaseHex: params.csrBaseHex,
        sramSizeBytes: params.fwMaxSizeBytes,
        sourcePath: realGenerated
          ? `LiteX build output (generated/{${syncedNames}}) | Load ${params.fwLoadAddrHex}`
          : `Tang Nano 9K defaults (Load ${params.fwLoadAddrHex}, CSR ${params.csrBaseHex})`,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/projects/:id/firmware/build', async (req, res) => {
    try {
      const id = Number(req.params.id);
      const canvas = getProjectCanvas(id);
      if (!canvas) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const seeded = ensureFirmwareSeeded(id);
      if (!seeded) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      const now = () => new Date().toLocaleTimeString('en-US', { hour12: false });
      let seq = 0;
      const logs: BuildLogEntry[] = [];
      const writeEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(payload)}\n`);
      };
      const pushLog = (stream: BuildLogEntry['stream'], message: string) => {
        const entry: BuildLogEntry = { id: `fw_${Date.now()}_${seq++}`, timestamp: now(), stream, message };
        if (logs.length < 1000) logs.push(entry);
        writeEvent({ type: 'log', entry });
      };

      const realGenerated = findRealLitexGeneratedHeaders(id, canvas.project.slug);
      const biosSramEnd = findBiosSramEnd(id, canvas.project.slug, realGenerated?.parsedMap ?? null);
      const params = extractSoCParams(
        canvas.project,
        canvas.blocks,
        canvas.pinMappings,
        realGenerated?.parsedMap ?? null,
        biosSramEnd,
      );
      // Always sync latest soc_config.h, system.h, hw/common.h, generated/*.h, and stale/overlapping linker.ld before compiling
      const syncSet = buildSyncedSupportHeaders(params, realGenerated);
      const existingLinker = listFirmwareFiles(id).find((f) => f.path === 'linker.ld');
      const patchedLinker = patchStaleLinkerIfNeeded(existingLinker, params);
      if (patchedLinker) {
        syncSet.push(patchedLinker);
        pushLog(
          'info',
          `[SDK] Updated linker.ld load address to ${params.fwLoadAddrHex} (avoids overwriting live LiteX BIOS .data/.bss in SRAM${params.biosSramEndHex ? `; BIOS ends ${params.biosSramEndHex}` : ''}).`,
        );
      }
      for (const f of syncSet) upsertFirmwareFile(id, f);
      writeFirmwareFilesToDisk(canvas.project.slug, listFirmwareFiles(id));

      const fwDir = seeded.fwDir;
      const buildDir = path.join(fwDir, 'build');
      fs.mkdirSync(buildDir, { recursive: true });
      const elfPath = path.join(buildDir, 'firmware.elf');
      const binPath = path.join(buildDir, 'firmware.bin');

      const allFiles = listFirmwareFiles(id);
      const sourceFiles = allFiles
        .filter((f) => f.language === 'c' || f.language === 'asm')
        .map((f) => f.path);

      if (sourceFiles.length === 0) {
        pushLog('stderr', 'No .c or .S source files found in firmware/ directory.');
        writeEvent({ type: 'done', status: 'failed', diagnostics: [], elfExists: false, binExists: false, usingRealCsr: Boolean(realGenerated) });
        res.end();
        return;
      }

      const env = buildToolchainEnv();
      const tools = resolveRiscvToolPair();
      pushLog('info', `[SDK] Compiling ${sourceFiles.join(', ')} (${params.march} / ilp32)`);
      pushLog(
        'info',
        `[SDK] Memory map: ROM ${params.romBaseHex} | SRAM ${params.sramBaseHex} (${Math.round(params.sramSizeBytes / 1024)} KiB) | CSR ${params.csrBaseHex}`,
      );
      pushLog(
        'info',
        `[SDK] Safe serialboot load: ${params.fwLoadAddrHex} (window ${params.fwMaxSizeBytes} B)${params.biosSramEndHex ? ` [BIOS SRAM ends ${params.biosSramEndHex}]` : ' [reserving lower SRAM for BIOS]'}`,
      );
      pushLog(
        'info',
        `[SDK] CSR headers: ${
          realGenerated
            ? `Real LiteX generated/{${Object.keys(realGenerated.headers).join(', ')}}`
            : 'Schematic fallback headers'
        }`,
      );

      const runStep = (cmd: string, args: string[]): Promise<{ code: number; combined: string }> =>
        new Promise((resolve) => {
          let combined = '';
          let child: ReturnType<typeof spawn>;
          try {
            child = spawn(cmd, args, { cwd: fwDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
          } catch (err) {
            resolve({ code: 127, combined: (err as Error).message });
            return;
          }
          const pipeLines = (stream: NodeJS.ReadableStream | null, kind: 'stdout' | 'stderr') => {
            if (!stream) return;
            let rem = '';
            stream.on('data', (chunk: Buffer) => {
              const txt = chunk.toString('utf8');
              combined += txt;
              const lines = (rem + txt).split(/\r?\n/);
              rem = lines.pop() ?? '';
              for (const l of lines) {
                if (l.trim()) pushLog(kind, l.trimEnd());
              }
            });
            stream.on('end', () => {
              if (rem.trim()) pushLog(kind, rem.trimEnd());
            });
          };
          pipeLines(child.stdout, 'stdout');
          pipeLines(child.stderr, 'stderr');
          child.on('error', (err) => {
            pushLog('stderr', `Failed to execute ${cmd}: ${err.message}`);
            resolve({ code: 127, combined: err.message });
          });
          child.on('close', (code) => resolve({ code: code ?? 1, combined }));
        });

      const gccArgs = [
        `-march=${params.march}`,
        '-mabi=ilp32',
        '-Os',
        '-Wall',
        '-Wextra',
        '-ffreestanding',
        '-nostdlib',
        '-nostartfiles',
        '-Iinclude',
        '-Iinclude/generated',
        ...sourceFiles,
        '-o',
        'build/firmware.elf',
        '-T',
        'linker.ld',
        '-nostdlib',
        '-nostartfiles',
        '-lgcc',
      ];
      writeEvent({ type: 'phase', label: 'Compiling bare-metal firmware...' });
      pushLog('info', `$ ${path.basename(tools.gcc)} ${gccArgs.join(' ')}`);
      const gccRes = await runStep(tools.gcc, gccArgs);
      const diagnostics: FirmwareDiagnostic[] = parseGccDiagnostics(gccRes.combined);

      if (gccRes.code !== 0) {
        pushLog('stderr', `Firmware compilation failed (exit code ${gccRes.code}).`);
        recordBuildJob(id, 'firmware_build', 'failed', false, logs);
        writeEvent({
          type: 'done',
          status: 'failed',
          diagnostics,
          elfExists: fs.existsSync(elfPath),
          binExists: fs.existsSync(binPath),
          usingRealCsr: Boolean(realGenerated),
          files: allFiles,
        });
        res.end();
        return;
      }

      writeEvent({ type: 'phase', label: 'Generating firmware.bin...' });
      const objArgs = ['-O', 'binary', 'build/firmware.elf', 'build/firmware.bin'];
      pushLog('info', `$ ${path.basename(tools.objcopy)} ${objArgs.join(' ')}`);
      const objRes = await runStep(tools.objcopy, objArgs);
      if (objRes.code !== 0) {
        pushLog('stderr', `objcopy failed (exit code ${objRes.code}).`);
        recordBuildJob(id, 'firmware_build', 'failed', false, logs);
        writeEvent({
          type: 'done',
          status: 'failed',
          diagnostics,
          elfExists: fs.existsSync(elfPath),
          binExists: false,
          usingRealCsr: Boolean(realGenerated),
          files: allFiles,
        });
        res.end();
        return;
      }

      const binSize = fs.existsSync(binPath) ? fs.statSync(binPath).size : 0;
      const sizeRes = await runStep(tools.size, ['build/firmware.elf']);
      const memory: FirmwareMemoryUsage | undefined = parseSizeOutput(sizeRes.combined, params.fwMaxSizeBytes, binSize);
      if (memory) {
        const pct = ((memory.totalUsed / Math.max(1, memory.sramSize)) * 100).toFixed(1);
        pushLog(
          memory.totalUsed > memory.sramSize ? 'warn' : 'success',
          `[SDK] firmware.bin ready (${binSize} B) @ ${params.fwLoadAddrHex} | Window used: ${memory.totalUsed} / ${memory.sramSize} B (${pct}%)`,
        );
      } else {
        pushLog('success', `[SDK] firmware.bin ready (${binSize} B) @ ${params.fwLoadAddrHex}.`);
      }

      recordBuildJob(id, 'firmware_build', 'succeeded', false, logs);
      writeEvent({
        type: 'done',
        status: 'succeeded',
        memory,
        diagnostics,
        elfExists: fs.existsSync(elfPath),
        binExists: fs.existsSync(binPath),
        usingRealCsr: Boolean(realGenerated),
        files: allFiles,
      });
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: (err as Error).message });
      } else if (!res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'done', status: 'failed', diagnostics: [] })}\n`);
        res.end();
      }
    }
  });

  app.post('/api/projects/:id/firmware/upload', async (req, res) => {
    try {
      const id = Number(req.params.id);
      const canvas = getProjectCanvas(id);
      if (!canvas) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const requestedPort = normalizeSerialPortName(String(req.body?.port ?? ''));
      const baud = Math.max(1200, Math.min(2000000, Number(req.body?.baud ?? 115200) || 115200));
      if (!/^(COM\d+|\/dev\/[a-zA-Z0-9._-]+)$/i.test(requestedPort)) {
        res.status(400).json({ error: 'Invalid serial port. Example: COM3 or /dev/ttyUSB0' });
        return;
      }

      const connectedDetails = await scanSerialPortDetailsAsync();
      const connectedPorts = connectedDetails.map((d) => d.port);
      const matchedDetail = connectedDetails.find((d) =>
        /^COM\d+$/i.test(requestedPort)
          ? d.port.toUpperCase() === requestedPort.toUpperCase()
          : d.port === requestedPort,
      );
      if (!matchedDetail) {
        const hint =
          connectedPorts.length > 0
            ? `Connected port(s): ${connectedPorts.join(', ')}.`
            : 'No connected serial ports detected. Check USB cable/driver and click Scan.';
        res.status(422).json({
          error: `Serial port ${requestedPort} is not currently connected. ${hint}`,
          ports: connectedPorts,
          portDetails: connectedDetails,
        });
        return;
      }
      const port = matchedDetail.port;

      const fwDir = getFirmwareDir(canvas.project.slug);
      const binPath = path.join(fwDir, 'build', 'firmware.bin');
      if (!fs.existsSync(binPath)) {
        res.status(422).json({ error: 'build/firmware.bin not found. Build Firmware first.' });
        return;
      }

      const realGenerated = findRealLitexGeneratedHeaders(id, canvas.project.slug);
      const biosSramEnd = findBiosSramEnd(id, canvas.project.slug, realGenerated?.parsedMap ?? null);
      const params = extractSoCParams(
        canvas.project,
        canvas.blocks,
        canvas.pinMappings,
        realGenerated?.parsedMap ?? null,
        biosSramEnd,
      );

      // Verify firmware.elf entry address does NOT overlap live LiteX BIOS .data/.bss in SRAM
      // BEFORE flushing streaming headers so we can return a clean HTTP 422 JSON error.
      const elfPath = path.join(fwDir, 'build', 'firmware.elf');
      let elfEntry: number | null = null;
      if (fs.existsSync(elfPath)) {
        try {
          elfEntry = readElf32Entry(fs.readFileSync(elfPath));
        } catch {
          elfEntry = null;
        }
      }
      const elfOverlapsBios =
        elfEntry !== null &&
        elfEntry >= params.sramBaseNum &&
        elfEntry < params.sramBaseNum + params.sramSizeBytes &&
        ((elfEntry === params.sramBaseNum && params.fwLoadAddrNum > params.sramBaseNum) ||
          (params.biosSramEndNum !== null && elfEntry < params.biosSramEndNum));
      if (elfOverlapsBios && elfEntry !== null) {
        const badHex = `0x${(elfEntry >>> 0).toString(16).padStart(8, '0')}`;
        const biosNote = params.biosSramEndHex ? ` (BIOS .data/.bss ends at ${params.biosSramEndHex})` : '';
        res.status(422).json({
          error: `firmware.bin was linked at ${badHex}, which overlaps live LiteX BIOS memory in SRAM${biosNote} and crashes serialboot around byte 256 (40–46%). Click "Build Firmware" to re-link at safe address ${params.fwLoadAddrHex}, then upload again.`,
        });
        return;
      }
      const kernelAddrHex =
        elfEntry !== null ? `0x${(elfEntry >>> 0).toString(16).padStart(8, '0')}` : params.fwLoadAddrHex;

      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      const now = () => new Date().toLocaleTimeString('en-US', { hour12: false });
      let seq = 0;
      const writeEvent = (payload: Record<string, unknown>) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(payload)}\n`);
      };
      const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
      const isProgressBarLine = (s: string) =>
        /^\|[=>\- #.]+\|\s*\d+%/.test(s) || /^\[[=>\- #.]+\]\s*\d+(?:\.\d+)?%/.test(s);

      const pushLog = (stream: BuildLogEntry['stream'], message: string, customId?: string) => {
        writeEvent({
          type: 'log',
          entry: { id: customId ?? `up_${Date.now()}_${seq++}`, timestamp: now(), stream, message },
        });
      };

      const env = buildToolchainEnv();
      const litexTermCandidate = resolveExecutable(['litex_term']);
      const useDirectTerm = path.isAbsolute(litexTermCandidate) && fs.existsSync(litexTermCandidate);
      const siblingPython = useDirectTerm
        ? path.join(path.dirname(litexTermCandidate), IS_WINDOWS ? 'python.exe' : 'python3')
        : '';
      const pythonBin =
        siblingPython && fs.existsSync(siblingPython)
          ? siblingPython
          : resolveExecutable(getPythonCandidates());

      const moduleDir = path.dirname(fileURLToPath(import.meta.url));
      const pacedUploaderCandidates = [
        path.resolve(moduleDir, 'server', 'sfl_upload.py'),
        path.resolve(moduleDir, '..', 'server', 'sfl_upload.py'),
        path.resolve(process.cwd(), 'server', 'sfl_upload.py'),
      ];
      const pacedUploaderPath =
        pacedUploaderCandidates.find((candidate) => fs.existsSync(candidate)) ??
        pacedUploaderCandidates[0];
      const usePacedUploader = fs.existsSync(pacedUploaderPath);

      const cmd = usePacedUploader ? pythonBin : useDirectTerm ? litexTermCandidate : pythonBin;
      const baseArgs = [
        '--serial-boot',
        '--kernel',
        binPath,
        '--kernel-adr',
        kernelAddrHex,
        '--speed',
        String(baud),
        '--safe',
        port,
      ];
      const args = usePacedUploader
        ? [
            '-u',
            pacedUploaderPath,
            '--port',
            port,
            '--baud',
            String(baud),
            '--kernel',
            binPath,
            '--kernel-adr',
            kernelAddrHex,
            '--chunk-size',
            '32',
            '--sub-chunk',
            '8',
            '--byte-delay-ms',
            '1',
            '--frame-delay-ms',
            '4',
            '--wait-timeout',
            '45',
            '--post-boot-s',
            '5',
          ]
        : useDirectTerm
          ? baseArgs
          : ['-u', '-m', 'litex.tools.litex_term', ...baseArgs];

      writeEvent({ type: 'phase', label: `Uploading firmware via ${port} @ ${baud}...` });
      pushLog(
        'info',
        `[UART Upload] Close MobaXterm/PuTTY on ${port}, then press reset button S2 (Pin 3) on Tang Nano 9K to start transfer.`,
      );
      if (usePacedUploader) {
        pushLog(
          'info',
          `[UART Upload] Using paced SFL mode (chunk=32B, sub=8B, outstanding=1, --kernel-adr ${kernelAddrHex}, BIOS-safe SRAM window${params.biosSramEndHex ? `; BIOS ends ${params.biosSramEndHex}` : ''}).`,
        );
      } else {
        pushLog(
          'warn',
          `[UART Upload] server/sfl_upload.py not found (checked ${pacedUploaderCandidates.join(', ')}). Falling back to unpaced litex_term --safe.`,
        );
      }
      pushLog('info', `$ ${path.basename(cmd)} ${args.join(' ')}`);

      const binSizeBytes = fs.existsSync(binPath) ? fs.statSync(binPath).size : 0;
      let activeProc: ReturnType<typeof spawn> | null = null;
      let uploadCompleted = false;
      let finishedByBoot = false;
      let timedOut = false;
      let lastProgressLine = '';
      let lastUploadPercent = 0;
      const uploadRunId = Date.now();
      let postBootTimer: ReturnType<typeof setTimeout> | null = null;
      res.on('close', () => {
        if (postBootTimer) clearTimeout(postBootTimer);
        if (!res.writableEnded && activeProc && !activeProc.killed) {
          try {
            activeProc.kill('SIGTERM');
          } catch {
            // ignore kill error
          }
        }
      });

      const code = await new Promise<number>((resolve) => {
        const child = spawn(cmd, args, {
          cwd: fwDir,
          env: { ...env, PYTHONUNBUFFERED: '1' },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        activeProc = child;
        const timer = setTimeout(() => {
          timedOut = true;
          if (!uploadCompleted) {
            if (lastUploadPercent > 0 && lastUploadPercent < 100 && binSizeBytes > 0) {
              const estBytes = Math.round((binSizeBytes * lastUploadPercent) / 100);
              pushLog(
                'warn',
                `Serial upload stalled at ${lastUploadPercent}% (~${estBytes}/${binSizeBytes} B). Try replugging USB cable (BL702) and verify no other app is reading ${port}.`,
              );
            } else {
              pushLog(
                'warn',
                'Serial upload timed out after 75s. Close other serial terminals and press S2 AFTER starting upload.',
              );
            }
          }
          try {
            child.kill('SIGTERM');
          } catch {
            // ignore
          }
        }, 75_000);
        const handleLine = (kind: 'stdout' | 'stderr', line: string) => {
          const cleaned = stripAnsi(line).trimEnd();
          const trimmed = cleaned.trim();
          if (!trimmed) return;
          if (isProgressBarLine(trimmed)) {
            const pctMatch = /(\d{1,3})%/.exec(trimmed);
            if (pctMatch) {
              const pct = Math.min(100, parseInt(pctMatch[1], 10));
              if (Number.isFinite(pct) && pct > lastUploadPercent) lastUploadPercent = pct;
            }
            if (trimmed === lastProgressLine) return;
            lastProgressLine = trimmed;
            pushLog(kind, cleaned, `up_progress_${uploadRunId}_${uploadCompleted ? 'done' : 'active'}`);
            return;
          }
          pushLog(kind, cleaned);
          if (
            !uploadCompleted &&
            /executing booted program|upload complete|uploaded \d+ bytes|bare-metal firmware boot/i.test(trimmed)
          ) {
            uploadCompleted = true;
            // Allow ~5s of live UART output (7s safety cap so sfl_upload.py exits cleanly first).
            postBootTimer = setTimeout(() => {
              finishedByBoot = true;
              try {
                child.kill('SIGTERM');
              } catch {
                // ignore
              }
            }, 7_000);
          }
        };
        const attach = (stream: NodeJS.ReadableStream | null, kind: 'stdout' | 'stderr') => {
          if (!stream) return;
          let rem = '';
          stream.on('data', (chunk: Buffer) => {
            const parts = (rem + chunk.toString('utf8')).split(/\r\n|\n|\r/);
            rem = parts.pop() ?? '';
            for (const p of parts) handleLine(kind, p);
          });
          stream.on('end', () => handleLine(kind, rem));
        };
        attach(child.stdout, 'stdout');
        attach(child.stderr, 'stderr');
        child.on('error', (err) => {
          clearTimeout(timer);
          if (postBootTimer) clearTimeout(postBootTimer);
          pushLog('stderr', `Failed to start litex_term: ${err.message}`);
          resolve(127);
        });
        child.on('close', (exitCode) => {
          clearTimeout(timer);
          if (postBootTimer) clearTimeout(postBootTimer);
          resolve(exitCode ?? 1);
        });
      });

      if (code === 0 || finishedByBoot || (uploadCompleted && timedOut)) {
        pushLog('success', `Firmware uploaded to ${kernelAddrHex} over ${port}. Serial port released.`);
        writeEvent({ type: 'done', status: 'succeeded' });
      } else {
        pushLog('stderr', `litex_term exited with code ${code}.`);
        writeEvent({ type: 'done', status: 'failed' });
      }
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({ error: (err as Error).message });
      } else if (!res.writableEnded) {
        res.write(`${JSON.stringify({ type: 'done', status: 'failed' })}\n`);
        res.end();
      }
    }
  });

  app.get('/api/projects/:id/firmware/download/:kind', (req, res) => {
    try {
      const id = Number(req.params.id);
      const kind = req.params.kind === 'elf' ? 'elf' : 'bin';
      const project = getProjectById(id);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const fwDir = getFirmwareDir(project.slug);
      const target = resolveSafeWorkspacePath(fwDir, 'build', `firmware.${kind}`);
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: `firmware.${kind} not found. Run Build Firmware first.` });
        return;
      }
      const safeSlug = sanitizeIdentifier(project.slug, 'project');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}_firmware.${kind}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(target);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrConfig =
      process.env.DISABLE_HMR === 'true'
        ? false
        : { server: httpServer };
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrConfig,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SoC Studio listening on http://127.0.0.1:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
