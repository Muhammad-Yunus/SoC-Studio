import express from 'express';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';
import {
  generateSoCArtifacts,
  sanitizeIdentifier,
  validateIdentifierStrict,
} from './server/codegen.ts';
import {
  createProject,
  getDb,
  getProjectById,
  getProjectCanvas,
  getWorkspaceRoot,
  listBuildJobs,
  listProjects,
  recordBuildJob,
  saveProjectCanvas,
} from './server/db.ts';
import type {
  BuildLogEntry,
  DepCheckItem,
  DepCheckReport,
  GeneratedFile,
  PinMapping,
  SchematicBlock,
  SchematicNet,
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

function scanSerialPorts(): string[] {
  try {
    const entries = fs.readdirSync('/dev');
    return entries
      .filter((name) => /^(ttyUSB|ttyACM|ttyS\d)/.test(name))
      .map((name) => `/dev/${name}`);
  } catch {
    return [];
  }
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
      const preset = req.body?.preset === 'vexriscv' ? 'vexriscv' : 'picorv32';
      const targetBoard = String(req.body?.targetBoard ?? 'Sipeed Tang Nano 9K');
      const targetFpga = String(req.body?.targetFpga ?? 'GW1NR-9C');

      const safeSlug = validateIdentifierStrict(rawName, 'project name');
      const project = createProject(safeSlug, safeSlug, targetBoard, targetFpga, preset);
      res.status(201).json({ project });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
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
    res.json(payload);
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

  // 4. Real Telemetry & Persisted Build History (no mocked UART replies)
  app.get('/api/projects/:id/telemetry', (req, res) => {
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
    res.json({
      serialPorts: scanSerialPorts(),
      bitstreamExists: fs.existsSync(bitstreamPath),
      csrGenerated: Boolean(csrDescriptor),
      csrDescriptor,
      recentBuilds: listBuildJobs(id),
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
      const files = generateSoCArtifacts(
        canvas.project,
        canvas.blocks,
        canvas.nets,
        canvas.pinMappings,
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

          let timedOut = false;
          const timer = setTimeout(() => {
            timedOut = true;
            try {
              child.kill('SIGTERM');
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
            if (timedOut) {
              reject(new Error(`Build timed out after ${Math.round(timeoutMs / 1000)}s`));
              return;
            }
            resolve(code ?? 1);
          });
        });

      pushPhase('Generating LiteX artifacts...');
      const files = generateSoCArtifacts(
        canvas.project,
        canvas.blocks,
        canvas.nets,
        canvas.pinMappings,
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
          const buildArgs = [scriptPath, '--toolchain', 'apicula', '--build'];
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
              buildArgs.push('--output-dir', shortBuildDir);
              pushLog('info', `[Windows] Using short LiteX build dir to avoid MAX_PATH (260): ${shortBuildDir}`);
            }
          }

          pushPhase('Starting LiteX + Apicula synthesis...');
          pushLog('info', `$ ${pythonBin} ${buildArgs.slice(0).map((a) => (a === scriptPath ? path.basename(a) : a)).join(' ')}`);
          const exitCode = await runStreamingCommand(
            pythonBin,
            buildArgs,
            projectDir,
            600_000,
          );
          if (exitCode === 0) {
            if (shortBuildDir) {
              const destBuildDir = resolveSafeWorkspacePath(projectDir, 'build', 'sipeed_tang_nano_9k');
              fs.mkdirSync(destBuildDir, { recursive: true });
              const syncSubdirs = [
                'gateware',
                path.join('software', 'include'),
                path.join('software', 'bios'),
              ];
              for (const rel of syncSubdirs) {
                const srcSub = path.join(shortBuildDir, rel);
                const dstSub = path.join(destBuildDir, rel);
                if (fs.existsSync(srcSub)) {
                  fs.mkdirSync(path.dirname(dstSub), { recursive: true });
                  fs.cpSync(srcSub, dstSub, { recursive: true, force: true });
                }
              }
              const srcCsrCsv = path.join(shortBuildDir, 'csr.csv');
              if (fs.existsSync(srcCsrCsv)) {
                fs.copyFileSync(srcCsrCsv, path.join(destBuildDir, 'csr.csv'));
              }
              pushLog('info', `[Workspace] Synced gateware, include, and BIOS outputs into .workspace/${canvas.project.slug}/build/sipeed_tang_nano_9k/`);
            }
            pushLog('success', 'Real LiteX + Yosys + nextpnr bitstream synthesis succeeded.');
            const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
            finish(200, { jobId, mode, simulated: false, status: 'succeeded', generatedFiles: files });
          } else {
            pushLog('stderr', `Hardware synthesis failed with exit code ${exitCode}.`);
            const jobId = recordBuildJob(id, mode, 'failed', false, logs);
            finish(500, { jobId, mode, simulated: false, status: 'failed', generatedFiles: files });
          }
          return;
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

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SoC Studio listening on http://127.0.0.1:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
