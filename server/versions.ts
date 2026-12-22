import fs from 'node:fs';
import path from 'node:path';
import type {
  FirmwareFile,
  PinMapping,
  ProjectCanvasPayload,
  SchematicBlock,
  SchematicNet,
  VersionScope,
} from '../src/types/soc.ts';

export interface SocVersionSnapshot {
  schemaVersion: 1;
  scope: 'soc';
  versionTag: string;
  label: string;
  note: string;
  savedAt: string;
  projectSlug: string;
  targetBoard: string;
  targetFpga: string;
  sysClkHz: number;
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
}

export interface FirmwareVersionSnapshot {
  schemaVersion: 1;
  scope: 'firmware';
  versionTag: string;
  label: string;
  note: string;
  savedAt: string;
  projectSlug: string;
  files: FirmwareFile[];
}

export class VersionSnapshotError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'VersionSnapshotError';
    this.statusCode = statusCode;
  }
}

export function logVersionEvent(
  level: 'info' | 'warn' | 'error',
  message: string,
  meta?: Record<string, unknown>,
): void {
  const ts = new Date().toISOString();
  const suffix = meta ? ` ${JSON.stringify(meta)}` : '';
  const line = `[${ts}] [Version] ${message}${suffix}`;
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function isValidVersionScope(value: unknown): value is VersionScope {
  return value === 'soc' || value === 'firmware';
}

export function sanitizeVersionText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function buildVersionFileName(versionTag: string): string {
  const safeTag = versionTag.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'v1';
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${safeTag}_${stamp}_${rand}.json`;
}

export function resolveVersionFilePath(
  projectDir: string,
  scope: VersionScope,
  fileName: string,
): string {
  if (!isValidVersionScope(scope)) {
    throw new VersionSnapshotError('Invalid version scope', 400);
  }
  const cleanFileName = path.basename(fileName);
  if (!cleanFileName || cleanFileName !== fileName || !/^[a-zA-Z0-9._-]+\.json$/.test(cleanFileName)) {
    throw new VersionSnapshotError('Invalid version snapshot filename', 400);
  }
  const scopeDir = path.resolve(projectDir, 'versions', scope);
  const resolved = path.resolve(scopeDir, cleanFileName);
  if (!resolved.startsWith(scopeDir + path.sep)) {
    throw new VersionSnapshotError('Version snapshot path escapes project folder', 400);
  }
  return resolved;
}

export function versionSnapshotExists(
  projectDir: string,
  scope: VersionScope,
  fileName: string,
): boolean {
  try {
    const fullPath = resolveVersionFilePath(projectDir, scope, fileName);
    return fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0;
  } catch {
    return false;
  }
}

/**
 * Atomic file write with Windows EPERM/EBUSY lock tolerance (e.g., AV/indexer briefly touching files).
 */
export function atomicWriteFileSync(dest: string, content: string): void {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmpPath = `${dest}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    try {
      fs.renameSync(tmpPath, dest);
      return;
    } catch (renameErr) {
      const code = (renameErr as NodeJS.ErrnoException)?.code;
      if (code === 'EPERM' || code === 'EBUSY' || code === 'EEXIST') {
        logVersionEvent('warn', 'Atomic rename hit file lock; retrying via direct replace', {
          dest,
          code,
        });
        try {
          if (fs.existsSync(dest)) fs.unlinkSync(dest);
        } catch {
          // ignore unlink failure and try direct write below
        }
        try {
          fs.renameSync(tmpPath, dest);
          return;
        } catch {
          fs.writeFileSync(dest, content, 'utf8');
          return;
        }
      }
      throw renameErr;
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

export function writeSocVersionSnapshot(
  projectDir: string,
  versionTag: string,
  label: string,
  note: string,
  fileName: string,
  canvas: ProjectCanvasPayload,
): { snapshotPath: string; itemCount: number } {
  const snapshot: SocVersionSnapshot = {
    schemaVersion: 1,
    scope: 'soc',
    versionTag,
    label,
    note,
    savedAt: new Date().toISOString(),
    projectSlug: canvas.project.slug,
    targetBoard: canvas.project.targetBoard,
    targetFpga: canvas.project.targetFpga,
    sysClkHz: canvas.project.sysClkHz,
    blocks: canvas.blocks,
    nets: canvas.nets,
    pinMappings: canvas.pinMappings,
  };
  const dest = resolveVersionFilePath(projectDir, 'soc', fileName);
  atomicWriteFileSync(dest, JSON.stringify(snapshot, null, 2));
  logVersionEvent('info', 'Wrote SoC snapshot', {
    versionTag,
    blocks: canvas.blocks.length,
    nets: canvas.nets.length,
    pins: canvas.pinMappings.length,
    fileName,
  });
  return { snapshotPath: dest, itemCount: canvas.blocks.length };
}

export function writeFirmwareVersionSnapshot(
  projectDir: string,
  versionTag: string,
  label: string,
  note: string,
  fileName: string,
  projectSlug: string,
  files: FirmwareFile[],
): { snapshotPath: string; itemCount: number } {
  const snapshot: FirmwareVersionSnapshot = {
    schemaVersion: 1,
    scope: 'firmware',
    versionTag,
    label,
    note,
    savedAt: new Date().toISOString(),
    projectSlug,
    files: files.map((f) => ({
      path: f.path,
      language: f.language,
      content: f.content,
      readonly: Boolean(f.readonly),
    })),
  };
  const dest = resolveVersionFilePath(projectDir, 'firmware', fileName);
  atomicWriteFileSync(dest, JSON.stringify(snapshot, null, 2));
  logVersionEvent('info', 'Wrote firmware snapshot', {
    versionTag,
    files: files.length,
    fileName,
  });
  return { snapshotPath: dest, itemCount: files.length };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validateSocBlock(raw: unknown, idx: number): SchematicBlock {
  if (!isPlainObject(raw)) {
    throw new VersionSnapshotError(`Corrupted SoC snapshot: block[${idx}] is not an object`, 422);
  }
  if (
    typeof raw.id !== 'string' || !raw.id.trim() ||
    typeof raw.blockType !== 'string' || !raw.blockType.trim() ||
    typeof raw.category !== 'string' ||
    typeof raw.title !== 'string' ||
    typeof raw.instanceName !== 'string' ||
    !Number.isFinite(Number(raw.x)) ||
    !Number.isFinite(Number(raw.y)) ||
    !Number.isFinite(Number(raw.width)) ||
    !Number.isFinite(Number(raw.height)) ||
    !isPlainObject(raw.properties) ||
    !Array.isArray(raw.ports)
  ) {
    throw new VersionSnapshotError(
      `Corrupted SoC snapshot: block[${idx}] is missing required fields`,
      422,
    );
  }
  return raw as unknown as SchematicBlock;
}

function validateSocNet(raw: unknown, idx: number): SchematicNet {
  if (!isPlainObject(raw)) {
    throw new VersionSnapshotError(`Corrupted SoC snapshot: net[${idx}] is not an object`, 422);
  }
  if (
    typeof raw.id !== 'string' || !raw.id.trim() ||
    typeof raw.fromBlockId !== 'string' ||
    typeof raw.fromPortId !== 'string' ||
    typeof raw.toBlockId !== 'string' ||
    typeof raw.toPortId !== 'string'
  ) {
    throw new VersionSnapshotError(
      `Corrupted SoC snapshot: net[${idx}] is missing required endpoint fields`,
      422,
    );
  }
  return raw as unknown as SchematicNet;
}

function validatePinMapping(raw: unknown, idx: number): PinMapping {
  if (!isPlainObject(raw)) {
    throw new VersionSnapshotError(`Corrupted SoC snapshot: pinMappings[${idx}] is not an object`, 422);
  }
  if (
    typeof raw.id !== 'string' || !raw.id.trim() ||
    typeof raw.blockId !== 'string' ||
    typeof raw.signalName !== 'string' ||
    typeof raw.pinLabel !== 'string' ||
    typeof raw.packagePin !== 'string'
  ) {
    throw new VersionSnapshotError(
      `Corrupted SoC snapshot: pinMappings[${idx}] is missing required fields`,
      422,
    );
  }
  return raw as unknown as PinMapping;
}

export function readSocVersionSnapshot(
  projectDir: string,
  fileName: string,
): SocVersionSnapshot {
  const fullPath = resolveVersionFilePath(projectDir, 'soc', fileName);
  if (!fs.existsSync(fullPath)) {
    logVersionEvent('warn', 'SoC snapshot file missing on disk', { fileName });
    throw new VersionSnapshotError(`SoC version snapshot file '${fileName}' is missing on disk`, 404);
  }
  let parsed: Partial<SocVersionSnapshot>;
  try {
    parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Partial<SocVersionSnapshot>;
  } catch (err) {
    logVersionEvent('error', 'Failed to parse SoC snapshot JSON', {
      fileName,
      error: (err as Error).message,
    });
    throw new VersionSnapshotError(`SoC snapshot '${fileName}' contains invalid JSON`, 422);
  }
  if (
    parsed.schemaVersion !== 1 ||
    parsed.scope !== 'soc' ||
    !Array.isArray(parsed.blocks) ||
    !Array.isArray(parsed.nets) ||
    !Array.isArray(parsed.pinMappings)
  ) {
    logVersionEvent('error', 'Incompatible SoC snapshot schema', {
      fileName,
      schemaVersion: parsed.schemaVersion,
      scope: parsed.scope,
    });
    throw new VersionSnapshotError('Corrupted or incompatible SoC version snapshot', 422);
  }
  const blocks = parsed.blocks.map((b, i) => validateSocBlock(b, i));
  const nets = parsed.nets.map((n, i) => validateSocNet(n, i));
  const pinMappings = parsed.pinMappings.map((p, i) => validatePinMapping(p, i));
  return {
    ...(parsed as SocVersionSnapshot),
    blocks,
    nets,
    pinMappings,
  };
}

export function readFirmwareVersionSnapshot(
  projectDir: string,
  fileName: string,
): FirmwareVersionSnapshot {
  const fullPath = resolveVersionFilePath(projectDir, 'firmware', fileName);
  if (!fs.existsSync(fullPath)) {
    logVersionEvent('warn', 'Firmware snapshot file missing on disk', { fileName });
    throw new VersionSnapshotError(
      `Firmware version snapshot file '${fileName}' is missing on disk`,
      404,
    );
  }
  let parsed: Partial<FirmwareVersionSnapshot>;
  try {
    parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Partial<FirmwareVersionSnapshot>;
  } catch (err) {
    logVersionEvent('error', 'Failed to parse firmware snapshot JSON', {
      fileName,
      error: (err as Error).message,
    });
    throw new VersionSnapshotError(`Firmware snapshot '${fileName}' contains invalid JSON`, 422);
  }
  if (
    parsed.schemaVersion !== 1 ||
    parsed.scope !== 'firmware' ||
    !Array.isArray(parsed.files)
  ) {
    logVersionEvent('error', 'Incompatible firmware snapshot schema', {
      fileName,
      schemaVersion: parsed.schemaVersion,
      scope: parsed.scope,
    });
    throw new VersionSnapshotError('Corrupted or incompatible firmware version snapshot', 422);
  }
  const files: FirmwareFile[] = parsed.files.map((f, idx) => {
    if (!isPlainObject(f) || typeof f.path !== 'string' || typeof f.content !== 'string') {
      throw new VersionSnapshotError(
        `Corrupted firmware snapshot: files[${idx}] is missing path or content`,
        422,
      );
    }
    return f as unknown as FirmwareFile;
  });
  return {
    ...(parsed as FirmwareVersionSnapshot),
    files,
  };
}
