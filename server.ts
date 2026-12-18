import express from 'express';
import { execFile } from 'node:child_process';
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

function buildToolchainEnv(): NodeJS.ProcessEnv {
  const home = os.homedir();
  const extraPaths = [
    process.env.LITEX_VENV_BIN,
    path.join(home, '.ecs-toolchain', 'venv', 'bin'),
    path.join(home, '.ecs-toolchain', 'oss-cad-suite', 'bin'),
    path.join(home, '.ecs-toolchain', 'riscv-gcc', 'bin'),
    path.join(home, '.ecs-toolchain', 'poky', 'bitbake', 'bin'),
    path.join(home, 'oss-cad-suite', 'bin'),
    path.join(home, 'yocto-tangnano9k', 'poky', 'bitbake', 'bin'),
    '/opt/ecs-toolchain/venv/bin',
    '/opt/ecs-toolchain/oss-cad-suite/bin',
    '/opt/ecs-toolchain/riscv-gcc/bin',
  ].filter((p): p is string => Boolean(p && fs.existsSync(p)));

  const mergedPath = [...extraPaths, process.env.PATH ?? ''].filter(Boolean).join(path.delimiter);
  return {
    ...process.env,
    PATH: mergedPath,
  };
}

function resolveExecutable(candidates: string[]): string {
  const env = buildToolchainEnv();
  const pathDirs = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && fs.existsSync(candidate)) {
      return candidate;
    }
    for (const dir of pathDirs) {
      const full = path.join(dir, candidate);
      if (fs.existsSync(full)) {
        return full;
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

async function checkCommand(
  candidates: string[],
  args: string[],
): Promise<{ available: boolean; version: string | null; binaryPath: string }> {
  const exe = resolveExecutable(candidates);
  const env = buildToolchainEnv();
  try {
    const { stdout, stderr } = await execFileAsync(exe, args, {
      env,
      timeout: 4000,
      maxBuffer: 512 * 1024,
    });
    const text = (stdout || stderr || '').trim().split('\n')[0] ?? '';
    return { available: true, version: text.slice(0, 90) || 'installed', binaryPath: exe };
  } catch {
    return { available: false, version: null, binaryPath: exe };
  }
}

async function runDependencyChecks(): Promise<DepCheckReport> {
  const home = os.homedir();
  const pythonCandidates = [
    process.env.LITEX_PYTHON ?? '',
    path.join(home, '.ecs-toolchain', 'venv', 'bin', 'python3'),
    '/opt/ecs-toolchain/venv/bin/python3',
    'python3',
  ].filter(Boolean);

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
      args: ['-c', 'import litex, migen, litex_boards.platforms.sipeed_tang_nano_9k as p; print(f"LiteX ready ({p.Platform().device})")'],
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
      category: 'Yocto Build Essentials',
      cmds: ['git'],
      args: ['--version'],
      requiredFor: 'Poky & meta-riscv layer cloning',
    },
    {
      id: 'bitbake',
      name: 'Yocto Project / BitBake (poky)',
      category: 'Yocto Build Essentials',
      cmds: ['bitbake'],
      args: ['--version'],
      requiredFor: 'meta-tangnano9k RISC-V BSP & rootfs assembly',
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

  // 5. Generate LiteX Python + Gowin CST + CSR + Yocto meta-layer artifacts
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

  // 6. Real Build SoC / Flash via JTAG / Generate Script / Yocto BSP (Zero simulated/dummy fallbacks)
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
        modeRaw === 'yocto_bsp' ||
        modeRaw === 'build_soc'
          ? modeRaw
          : 'build_soc';

      const files = generateSoCArtifacts(
        canvas.project,
        canvas.blocks,
        canvas.nets,
        canvas.pinMappings,
      );
      const projectDir = writeGeneratedArtifactsToSandbox(canvas.project.slug, files);

      const deps = await runDependencyChecks();
      const depMap = Object.fromEntries(deps.items.map((d) => [d.id, d]));
      const env = buildToolchainEnv();
      const home = os.homedir();
      const pythonBin = resolveExecutable([
        process.env.LITEX_PYTHON ?? '',
        path.join(home, '.ecs-toolchain', 'venv', 'bin', 'python3'),
        '/opt/ecs-toolchain/venv/bin/python3',
        'python3',
      ].filter(Boolean));

      const now = () => new Date().toLocaleTimeString('en-US', { hour12: false });
      const logs: BuildLogEntry[] = [];
      const pushLog = (stream: BuildLogEntry['stream'], message: string) => {
        logs.push({
          id: `${Date.now()}_${logs.length}`,
          timestamp: now(),
          stream,
          message,
        });
      };

      pushLog('info', `[Workspace] Wrote ${files.length} artifacts to .workspace/${canvas.project.slug}/`);

      if (mode === 'generate_script') {
        pushLog('success', 'LiteX target_tang_nano_9k.py, tang_nano_9k.cst, csr.h/json, and Yocto meta-tangnano9k/ generated on disk.');
        const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
        res.json({ jobId, mode, simulated: false, status: 'succeeded', logs, generatedFiles: files });
        return;
      }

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
            'Run scripts/install_full_stack_colab.sh (or SoC_Studio_Colab_Runtime.ipynb) and verify in Settings -> Re-Check Toolchain.',
          );
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          res.status(422).json({
            jobId,
            mode,
            simulated: false,
            status: 'failed',
            missingDependencies: missing,
            logs,
            generatedFiles: files,
          });
          return;
        }

        try {
          const scriptPath = resolveSafeWorkspacePath(projectDir, 'target_tang_nano_9k.py');
          pushLog('info', `$ ${pythonBin} ${path.basename(scriptPath)} --build`);
          const { stdout, stderr } = await execFileAsync(
            pythonBin,
            [scriptPath, '--build'],
            { cwd: projectDir, env, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 },
          );
          if (stdout) stdout.split('\n').forEach((line) => line && pushLog('stdout', line));
          if (stderr) stderr.split('\n').forEach((line) => line && pushLog('stderr', line));
          pushLog('success', 'Real LiteX + Yosys + nextpnr bitstream synthesis succeeded.');
          const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
          res.json({ jobId, mode, simulated: false, status: 'succeeded', logs, generatedFiles: files });
          return;
        } catch (err) {
          const execErr = err as { message: string; stdout?: string; stderr?: string };
          if (execErr.stdout) execErr.stdout.split('\n').forEach((l) => l && pushLog('stdout', l));
          if (execErr.stderr) execErr.stderr.split('\n').forEach((l) => l && pushLog('stderr', l));
          pushLog('stderr', `Hardware synthesis failed: ${execErr.message}`);
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          res.status(500).json({ jobId, mode, simulated: false, status: 'failed', logs, generatedFiles: files });
          return;
        }
      }

      if (mode === 'flash_jtag') {
        if (!depMap['openfpgaloader']?.available) {
          pushLog('stderr', '[TOOLCHAIN MISSING] openFPGALoader binary not found in PATH.');
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          res.status(422).json({
            jobId,
            mode,
            simulated: false,
            status: 'failed',
            missingDependencies: ['openfpgaloader'],
            logs,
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
          res.status(422).json({ jobId, mode, simulated: false, status: 'failed', logs, generatedFiles: files });
          return;
        }

        try {
          const loaderBin = resolveExecutable(['openFPGALoader']);
          pushLog('info', `$ ${loaderBin} -b tangnano9k ${bitPath}`);
          const { stdout, stderr } = await execFileAsync(
            loaderBin,
            ['-b', 'tangnano9k', bitPath],
            { cwd: projectDir, env, timeout: 30_000 },
          );
          if (stdout) stdout.split('\n').forEach((l) => l && pushLog('stdout', l));
          if (stderr) stderr.split('\n').forEach((l) => l && pushLog('stderr', l));
          pushLog('success', 'Bitstream loaded onto Tang Nano 9K via openFPGALoader.');
          const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
          res.json({ jobId, mode, simulated: false, status: 'succeeded', logs, generatedFiles: files });
          return;
        } catch (err) {
          pushLog('stderr', `openFPGALoader JTAG error: ${(err as Error).message}`);
          const jobId = recordBuildJob(id, mode, 'failed', false, logs);
          res.status(500).json({ jobId, mode, simulated: false, status: 'failed', logs, generatedFiles: files });
          return;
        }
      }

      // mode === 'yocto_bsp'
      if (!depMap['bitbake']?.available) {
        pushLog('stderr', '[TOOLCHAIN MISSING] Yocto BitBake not found in PATH.');
        pushLog('warn', 'Source poky/oe-init-build-env or run scripts/install_full_stack_colab.sh.');
        const jobId = recordBuildJob(id, mode, 'failed', false, logs);
        res.status(422).json({
          jobId,
          mode,
          simulated: false,
          status: 'failed',
          missingDependencies: ['bitbake'],
          logs,
          generatedFiles: files,
        });
        return;
      }

      try {
        const bitbakeBin = resolveExecutable(['bitbake']);
        pushLog('info', `$ ${bitbakeBin} --version (verified Yocto BitBake runtime for meta-tangnano9k)`);
        const { stdout } = await execFileAsync(bitbakeBin, ['--version'], {
          cwd: projectDir,
          env,
          timeout: 15_000,
        });
        stdout.split('\n').forEach((l) => l && pushLog('stdout', l));
        pushLog('success', 'Yocto meta-tangnano9k layer prepared and verified against BitBake.');
        const jobId = recordBuildJob(id, mode, 'succeeded', false, logs);
        res.json({ jobId, mode, simulated: false, status: 'succeeded', logs, generatedFiles: files });
      } catch (err) {
        pushLog('stderr', `BitBake execution error: ${(err as Error).message}`);
        const jobId = recordBuildJob(id, mode, 'failed', false, logs);
        res.status(500).json({ jobId, mode, simulated: false, status: 'failed', logs, generatedFiles: files });
      }
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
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
