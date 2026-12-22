import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createPresetCanvas, getPresetInfo } from '../src/lib/presets.ts';
import type {
  BuildLogEntry,
  FirmwareFile,
  PinMapping,
  Project,
  ProjectCanvasPayload,
  ProjectPresetId,
  ProjectVersion,
  SchematicBlock,
  SchematicNet,
  VersionScope,
} from '../src/types/soc.ts';

const WORKSPACE_ROOT = path.resolve(process.cwd(), '.workspace');
const DB_PATH = path.join(WORKSPACE_ROOT, 'embedded_creator.db');

let dbInstance: DatabaseSync | null = null;

export function getWorkspaceRoot(): string {
  fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  return WORKSPACE_ROOT;
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  getWorkspaceRoot();
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      target_board TEXT NOT NULL,
      target_fpga TEXT NOT NULL,
      sys_clk_hz INTEGER NOT NULL DEFAULT 27000000,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS schematic_blocks (
      id TEXT NOT NULL,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      block_type TEXT NOT NULL,
      category TEXT NOT NULL,
      header_color TEXT NOT NULL,
      title TEXT NOT NULL,
      instance_name TEXT NOT NULL,
      subtitle TEXT,
      badge_text TEXT,
      body_lines_json TEXT,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      width INTEGER NOT NULL,
      height INTEGER NOT NULL,
      properties_json TEXT NOT NULL,
      ports_json TEXT NOT NULL,
      PRIMARY KEY (project_id, id)
    );

    CREATE TABLE IF NOT EXISTS schematic_nets (
      id TEXT NOT NULL,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      net_type TEXT NOT NULL,
      from_block_id TEXT NOT NULL,
      from_port_id TEXT NOT NULL,
      to_block_id TEXT NOT NULL,
      to_port_id TEXT NOT NULL,
      PRIMARY KEY (project_id, id)
    );

    CREATE TABLE IF NOT EXISTS pin_mappings (
      id TEXT NOT NULL,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      block_id TEXT NOT NULL,
      signal_name TEXT NOT NULL,
      pin_label TEXT NOT NULL,
      gpio_name TEXT NOT NULL,
      package_pin TEXT NOT NULL,
      io_standard TEXT NOT NULL,
      direction TEXT NOT NULL,
      side TEXT NOT NULL,
      board_y INTEGER NOT NULL,
      icon_kind TEXT NOT NULL,
      PRIMARY KEY (project_id, id)
    );

    CREATE TABLE IF NOT EXISTS build_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      status TEXT NOT NULL,
      simulated INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS build_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES build_jobs(id) ON DELETE CASCADE,
      stream TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS firmware_files (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      language TEXT NOT NULL,
      content TEXT NOT NULL,
      readonly INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (project_id, path)
    );

    CREATE TABLE IF NOT EXISTS project_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scope TEXT NOT NULL CHECK(scope IN ('soc', 'firmware')),
      version_tag TEXT NOT NULL,
      label TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL,
      item_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_project_versions_lookup
      ON project_versions (project_id, scope, id DESC);
  `);

  seedInitialProjects(db);
  migrateLegacyDefaults(db);
  dbInstance = db;
  return db;
}

const LEGACY_ADDR_MAP: Record<string, string> = {
  '0x10000000': '0x01000000',
  '0xF0001000': '0x82003000',
  '0xF0002000': '0x82002000',
  '0xF0003000': '0x82002800',
  '0xF0004000': '0x82001800',
  '0xF0004800': '0x82001000',
  '0xF0005000': '0x82000800',
  '0xF0005800': '0x82000C00',
  '0xF0006000': '0x82004000',
  '0xF0006400': '0x82004400',
};

function migrateLegacyDefaults(db: DatabaseSync): void {
  const rows = db
    .prepare('SELECT project_id, id, block_type, body_lines_json, properties_json FROM schematic_blocks')
    .all() as Array<{
    project_id: number;
    id: string;
    block_type: string;
    body_lines_json: string | null;
    properties_json: string;
  }>;

  const updateStmt = db.prepare(
    'UPDATE schematic_blocks SET properties_json = ?, body_lines_json = ? WHERE project_id = ? AND id = ?',
  );

  for (const row of rows) {
    let changed = false;
    let props: Record<string, string | number | boolean> = {};
    try {
      props = JSON.parse(row.properties_json) as Record<string, string | number | boolean>;
    } catch {
      continue;
    }

    const baseVal = props['Base Address'];
    if (typeof baseVal === 'string' && LEGACY_ADDR_MAP[baseVal]) {
      props['Base Address'] = LEGACY_ADDR_MAP[baseVal];
      changed = true;
    }

    if (row.block_type === 'uart' && String(props['FIFO Depth'] ?? '') === '16 bytes') {
      props['FIFO Depth'] = '64 bytes';
      changed = true;
    }

    let nextBodyJson = row.body_lines_json;
    if (row.body_lines_json && row.body_lines_json.includes('0x10000000')) {
      nextBodyJson = row.body_lines_json.replace(/0x10000000/g, '0x01000000');
      changed = true;
    }

    if (changed) {
      updateStmt.run(JSON.stringify(props), nextBodyJson, row.project_id, row.id);
    }
  }
}

function seedInitialProjects(db: DatabaseSync): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM projects').get() as { cnt: number };
  if (row && row.cnt > 0) return;

  const insertProj = db.prepare(
    `INSERT INTO projects (name, slug, target_board, target_fpga, sys_clk_hz)
     VALUES (?, ?, ?, ?, ?)`,
  );

  const res1 = insertProj.run(
    'litex_tang_nano9k_picorv',
    'litex_tang_nano9k_picorv',
    'Sipeed Tang Nano 9K',
    'GW1NR-9C',
    27000000,
  );
  const id1 = Number(res1.lastInsertRowid);
  const preset1 = createPresetCanvas(id1, 'picorv32');
  saveCanvasInDb(db, id1, preset1.blocks, preset1.nets, preset1.pinMappings);

  const res2 = insertProj.run(
    'litex_tang_nano9k_vexriscv_iot',
    'litex_tang_nano9k_vexriscv_iot',
    'Sipeed Tang Nano 9K',
    'GW1NR-9C',
    40000000,
  );
  const id2 = Number(res2.lastInsertRowid);
  const preset2 = createPresetCanvas(id2, 'vexriscv');
  saveCanvasInDb(db, id2, preset2.blocks, preset2.nets, preset2.pinMappings);
}

export function listProjects(): Project[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, slug, target_board, target_fpga, sys_clk_hz, created_at, updated_at
       FROM projects ORDER BY id ASC`,
    )
    .all() as Array<{
    id: number;
    name: string;
    slug: string;
    target_board: string;
    target_fpga: string;
    sys_clk_hz: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    targetBoard: r.target_board,
    targetFpga: r.target_fpga,
    sysClkHz: r.sys_clk_hz,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function getProjectById(projectId: number): Project | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT id, name, slug, target_board, target_fpga, sys_clk_hz, created_at, updated_at
       FROM projects WHERE id = ?`,
    )
    .get(projectId) as
    | {
        id: number;
        name: string;
        slug: string;
        target_board: string;
        target_fpga: string;
        sys_clk_hz: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!r) return null;
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    targetBoard: r.target_board,
    targetFpga: r.target_fpga,
    sysClkHz: r.sys_clk_hz,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createProject(
  name: string,
  slug: string,
  targetBoard: string,
  targetFpga: string,
  preset: ProjectPresetId = 'picorv32',
): Project {
  const db = getDb();
  const presetInfo = getPresetInfo(preset);
  const res = db
    .prepare(
      `INSERT INTO projects (name, slug, target_board, target_fpga, sys_clk_hz)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(name, slug, targetBoard, targetFpga, presetInfo.sysClkHz);

  const id = Number(res.lastInsertRowid);
  const initial = createPresetCanvas(id, presetInfo.id);
  saveCanvasInDb(db, id, initial.blocks, initial.nets, initial.pinMappings);
  return getProjectById(id)!;
}

export function getProjectCanvas(projectId: number): ProjectCanvasPayload | null {
  const project = getProjectById(projectId);
  if (!project) return null;

  const db = getDb();
  const blockRows = db
    .prepare(
      `SELECT id, project_id, block_type, category, header_color, title, instance_name,
              subtitle, badge_text, body_lines_json, x, y, width, height, properties_json, ports_json
       FROM schematic_blocks WHERE project_id = ?`,
    )
    .all(projectId) as Array<Record<string, unknown>>;

  const netRows = db
    .prepare(
      `SELECT id, project_id, name, net_type, from_block_id, from_port_id, to_block_id, to_port_id
       FROM schematic_nets WHERE project_id = ?`,
    )
    .all(projectId) as Array<Record<string, unknown>>;

  const pinRows = db
    .prepare(
      `SELECT id, project_id, block_id, signal_name, pin_label, gpio_name, package_pin,
              io_standard, direction, side, board_y, icon_kind
       FROM pin_mappings WHERE project_id = ?`,
    )
    .all(projectId) as Array<Record<string, unknown>>;

  const blocks: SchematicBlock[] = blockRows.map((r) => ({
    id: String(r.id),
    projectId: Number(r.project_id),
    blockType: String(r.block_type) as SchematicBlock['blockType'],
    category: String(r.category) as SchematicBlock['category'],
    headerColor: String(r.header_color) as SchematicBlock['headerColor'],
    title: String(r.title),
    instanceName: String(r.instance_name),
    subtitle: r.subtitle ? String(r.subtitle) : undefined,
    badgeText: r.badge_text ? String(r.badge_text) : undefined,
    bodyLines: r.body_lines_json ? (JSON.parse(String(r.body_lines_json)) as string[]) : undefined,
    x: Number(r.x),
    y: Number(r.y),
    width: Number(r.width),
    height: Number(r.height),
    properties: JSON.parse(String(r.properties_json)) as Record<string, string | number | boolean>,
    ports: JSON.parse(String(r.ports_json)) as SchematicBlock['ports'],
  }));

  const nets: SchematicNet[] = netRows.map((r) => ({
    id: String(r.id),
    projectId: Number(r.project_id),
    name: String(r.name),
    netType: String(r.net_type) as SchematicNet['netType'],
    fromBlockId: String(r.from_block_id),
    fromPortId: String(r.from_port_id),
    toBlockId: String(r.to_block_id),
    toPortId: String(r.to_port_id),
  }));

  const PIN_SORT_ORDER: Record<string, number> = {
    pin_uart_tx: 1,
    pin_uart_rx: 2,
    pin_pwm_0: 3,
    pin_led_0: 4,
    pin_led_1: 5,
    pin_led_2: 6,
  };

  const pinMappings: PinMapping[] = pinRows
    .map((r) => ({
      id: String(r.id),
      projectId: Number(r.project_id),
      blockId: String(r.block_id),
      signalName: String(r.signal_name),
      pinLabel: String(r.pin_label),
      gpioName: String(r.gpio_name),
      packagePin: String(r.package_pin),
      ioStandard: String(r.io_standard),
      direction: String(r.direction) as PinMapping['direction'],
      side: String(r.side) as PinMapping['side'],
      boardY: Number(r.board_y),
      iconKind: String(r.icon_kind) as PinMapping['iconKind'],
    }))
    .sort((a, b) => (PIN_SORT_ORDER[a.id] ?? 99) - (PIN_SORT_ORDER[b.id] ?? 99));

  return { project, blocks, nets, pinMappings };
}

export function saveProjectCanvas(
  projectId: number,
  blocks: SchematicBlock[],
  nets: SchematicNet[],
  pinMappings: PinMapping[],
  targetBoard?: string,
  sysClkHz?: number,
): void {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    if (targetBoard && typeof sysClkHz === 'number' && Number.isFinite(sysClkHz) && sysClkHz > 0) {
      db.prepare(
        `UPDATE projects SET target_board = ?, sys_clk_hz = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(targetBoard, Math.round(sysClkHz), projectId);
    } else if (targetBoard) {
      db.prepare(`UPDATE projects SET target_board = ?, updated_at = datetime('now') WHERE id = ?`).run(
        targetBoard,
        projectId,
      );
    } else if (typeof sysClkHz === 'number' && Number.isFinite(sysClkHz) && sysClkHz > 0) {
      db.prepare(`UPDATE projects SET sys_clk_hz = ?, updated_at = datetime('now') WHERE id = ?`).run(
        Math.round(sysClkHz),
        projectId,
      );
    } else {
      db.prepare(`UPDATE projects SET updated_at = datetime('now') WHERE id = ?`).run(projectId);
    }
    saveCanvasInDb(db, projectId, blocks, nets, pinMappings);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

function saveCanvasInDb(
  db: DatabaseSync,
  projectId: number,
  blocks: SchematicBlock[],
  nets: SchematicNet[],
  pinMappings: PinMapping[],
): void {
  db.prepare('DELETE FROM schematic_blocks WHERE project_id = ?').run(projectId);
  db.prepare('DELETE FROM schematic_nets WHERE project_id = ?').run(projectId);
  db.prepare('DELETE FROM pin_mappings WHERE project_id = ?').run(projectId);

  const insertBlk = db.prepare(
    `INSERT INTO schematic_blocks
     (id, project_id, block_type, category, header_color, title, instance_name, subtitle, badge_text, body_lines_json, x, y, width, height, properties_json, ports_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const b of blocks) {
    insertBlk.run(
      b.id,
      projectId,
      b.blockType,
      b.category,
      b.headerColor,
      b.title,
      b.instanceName,
      b.subtitle ?? null,
      b.badgeText ?? null,
      b.bodyLines ? JSON.stringify(b.bodyLines) : null,
      Math.round(b.x),
      Math.round(b.y),
      Math.round(b.width),
      Math.round(b.height),
      JSON.stringify(b.properties),
      JSON.stringify(b.ports),
    );
  }

  const insertNet = db.prepare(
    `INSERT INTO schematic_nets (id, project_id, name, net_type, from_block_id, from_port_id, to_block_id, to_port_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const n of nets) {
    insertNet.run(n.id, projectId, n.name, n.netType, n.fromBlockId, n.fromPortId, n.toBlockId, n.toPortId);
  }

  const insertPin = db.prepare(
    `INSERT INTO pin_mappings
     (id, project_id, block_id, signal_name, pin_label, gpio_name, package_pin, io_standard, direction, side, board_y, icon_kind)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const p of pinMappings) {
    insertPin.run(
      p.id,
      projectId,
      p.blockId,
      p.signalName,
      p.pinLabel,
      p.gpioName,
      p.packagePin,
      p.ioStandard,
      p.direction,
      p.side,
      p.boardY,
      p.iconKind,
    );
  }
}

export function recordBuildJob(
  projectId: number,
  mode: string,
  status: string,
  simulated: boolean,
  logs: BuildLogEntry[],
): number {
  const db = getDb();
  const res = db
    .prepare(`INSERT INTO build_jobs (project_id, mode, status, simulated) VALUES (?, ?, ?, ?)`)
    .run(projectId, mode, status, simulated ? 1 : 0);
  const jobId = Number(res.lastInsertRowid);

  const insertLog = db.prepare(`INSERT INTO build_logs (job_id, stream, message) VALUES (?, ?, ?)`);
  for (const l of logs) {
    insertLog.run(jobId, l.stream, l.message);
  }
  return jobId;
}

export function listBuildJobs(projectId: number): Array<{
  id: number;
  mode: string;
  status: string;
  createdAt: string;
  logCount: number;
}> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT bj.id, bj.mode, bj.status, bj.created_at,
              (SELECT COUNT(*) FROM build_logs bl WHERE bl.job_id = bj.id) as log_count
       FROM build_jobs bj
       WHERE bj.project_id = ?
       ORDER BY bj.id DESC
       LIMIT 20`,
    )
    .all(projectId) as Array<{
    id: number;
    mode: string;
    status: string;
    created_at: string;
    log_count: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    mode: r.mode,
    status: r.status,
    createdAt: r.created_at,
    logCount: r.log_count,
  }));
}

export function listFirmwareFiles(projectId: number): FirmwareFile[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT path, language, content, readonly, updated_at
       FROM firmware_files
       WHERE project_id = ?
       ORDER BY path ASC`,
    )
    .all(projectId) as Array<{
    path: string;
    language: string;
    content: string;
    readonly: number;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    path: r.path,
    language: r.language as FirmwareFile['language'],
    content: r.content,
    readonly: Boolean(r.readonly),
    updatedAt: r.updated_at,
  }));
}

export function upsertFirmwareFile(projectId: number, file: FirmwareFile): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO firmware_files (project_id, path, language, content, readonly, updated_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(project_id, path) DO UPDATE SET
       language = excluded.language,
       content = excluded.content,
       readonly = excluded.readonly,
       updated_at = datetime('now')`,
  ).run(projectId, file.path, file.language, file.content, file.readonly ? 1 : 0);
}

export function deleteFirmwareFile(projectId: number, filePath: string): boolean {
  const db = getDb();
  const info = db
    .prepare(`DELETE FROM firmware_files WHERE project_id = ? AND path = ? AND readonly = 0`)
    .run(projectId, filePath);
  return Number(info.changes) > 0;
}

export function replaceFirmwareFiles(projectId: number, files: FirmwareFile[]): void {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare(`DELETE FROM firmware_files WHERE project_id = ?`).run(projectId);
    const insertStmt = db.prepare(
      `INSERT INTO firmware_files (project_id, path, language, content, readonly, updated_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
    );
    for (const f of files) {
      insertStmt.run(projectId, f.path, f.language, f.content, f.readonly ? 1 : 0);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function getNextVersionNumber(projectId: number, scope: VersionScope): number {
  const db = getDb();
  const rows = db
    .prepare(`SELECT version_tag FROM project_versions WHERE project_id = ? AND scope = ?`)
    .all(projectId, scope) as Array<{ version_tag: string }>;
  let maxNum = 0;
  for (const r of rows) {
    const m = /-v(\d+)$/i.exec(r.version_tag);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

export function listProjectVersions(projectId: number, scope?: VersionScope): ProjectVersion[] {
  const db = getDb();
  const rows = scope
    ? (db
        .prepare(
          `SELECT id, project_id, scope, version_tag, label, note, file_name, item_count, created_at
           FROM project_versions
           WHERE project_id = ? AND scope = ?
           ORDER BY id DESC`,
        )
        .all(projectId, scope) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          `SELECT id, project_id, scope, version_tag, label, note, file_name, item_count, created_at
           FROM project_versions
           WHERE project_id = ?
           ORDER BY id DESC`,
        )
        .all(projectId) as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: Number(r.id),
    projectId: Number(r.project_id),
    scope: String(r.scope) as VersionScope,
    versionTag: String(r.version_tag),
    label: String(r.label),
    note: String(r.note ?? ''),
    fileName: String(r.file_name),
    itemCount: Number(r.item_count),
    createdAt: String(r.created_at),
  }));
}

export function createProjectVersionRecord(
  projectId: number,
  scope: VersionScope,
  versionTag: string,
  label: string,
  note: string,
  fileName: string,
  itemCount: number,
): ProjectVersion {
  const db = getDb();
  const res = db
    .prepare(
      `INSERT INTO project_versions (project_id, scope, version_tag, label, note, file_name, item_count)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(projectId, scope, versionTag, label, note, fileName, itemCount);
  const id = Number(res.lastInsertRowid);
  return getProjectVersionById(projectId, id)!;
}

export function getProjectVersionById(
  projectId: number,
  versionId: number,
): ProjectVersion | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT id, project_id, scope, version_tag, label, note, file_name, item_count, created_at
       FROM project_versions
       WHERE project_id = ? AND id = ?`,
    )
    .get(projectId, versionId) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: Number(r.id),
    projectId: Number(r.project_id),
    scope: String(r.scope) as VersionScope,
    versionTag: String(r.version_tag),
    label: String(r.label),
    note: String(r.note ?? ''),
    fileName: String(r.file_name),
    itemCount: Number(r.item_count),
    createdAt: String(r.created_at),
  };
}

export function deleteProjectVersionRecord(projectId: number, versionId: number): boolean {
  const db = getDb();
  const info = db
    .prepare(`DELETE FROM project_versions WHERE project_id = ? AND id = ?`)
    .run(projectId, versionId);
  return Number(info.changes) > 0;
}

export function resetProjectToPreset(
  projectId: number,
  preset: ProjectPresetId,
): ProjectCanvasPayload | null {
  const db = getDb();
  const project = getProjectById(projectId);
  if (!project) return null;

  const presetInfo = getPresetInfo(preset);
  const defaults = createPresetCanvas(projectId, presetInfo.id);
  saveCanvasInDb(db, projectId, defaults.blocks, defaults.nets, defaults.pinMappings);
  db.prepare(`DELETE FROM firmware_files WHERE project_id = ?`).run(projectId);
  db.prepare(`UPDATE projects SET sys_clk_hz = ?, updated_at = datetime('now') WHERE id = ?`).run(
    presetInfo.sysClkHz,
    projectId,
  );
  return getProjectCanvas(projectId);
}
