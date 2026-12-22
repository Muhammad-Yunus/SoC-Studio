import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { BlockLibrarySidebar } from './components/BlockLibrarySidebar.tsx';
import {
  BottomPanelAndStatusBar,
  type BottomTab,
} from './components/BottomPanelAndStatusBar.tsx';
import { CodeView } from './components/CodeView.tsx';
import { FirmwareEditor } from './components/FirmwareEditor.tsx';
import { FirmwareExplorerSidebar } from './components/FirmwareExplorerSidebar.tsx';
import { FirmwareOutlineSidebar } from './components/FirmwareOutlineSidebar.tsx';
import { NewProjectModal } from './components/NewProjectModal.tsx';
import {
  RightBoardAndPropsSidebar,
  type RightSidebarTab,
} from './components/RightBoardAndPropsSidebar.tsx';
import {
  SchematicCanvas,
  type CanvasToolMode,
} from './components/SchematicCanvas.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { TopHeaderBar } from './components/TopHeaderBar.tsx';
import { VersionHistoryModal } from './components/VersionHistoryModal.tsx';
import { lintFirmwareFile } from './lib/cAnalyzer.ts';
import {
  TARGET_BOARDS,
  TANG_NANO_9K_BTN_POOL,
  TANG_NANO_9K_LED_POOL,
  createDefaultPresetCanvas,
  formatBytesShort,
  parseSizeBytes,
} from './lib/defaultProject.ts';
import { allocatePinsForBlock, reconcileBlocksAndPins } from './lib/pinAllocation.ts';
import { TANG_NANO_9K_LVCMOS18_PINS } from './lib/propertyOptions.ts';
import {
  DEFAULT_WISHBONE_BUS_CONFIG,
  computeWishboneBusMetrics,
} from './lib/wishboneBus.ts';
import type {
  BuildCacheStatus,
  BuildLogEntry,
  BuildResult,
  FirmwareDiagnostic,
  FirmwareFile,
  FirmwareMemoryUsage,
  GeneratedFile,
  LibraryCatalogItem,
  PinMapping,
  Project,
  ProjectCanvasPayload,
  ProjectPresetId,
  ProjectVersion,
  SchematicBlock,
  SchematicNet,
  SerialPortInfo,
  VersionScope,
  WishboneBusConfig,
  WorkspaceMode,
} from './types/soc.ts';

const BUS_CONFIG_STORAGE_PREFIX = 'soc_studio_bus_cfg_v1_';

function loadBusConfig(projectId: number): WishboneBusConfig {
  try {
    const raw = window.localStorage.getItem(`${BUS_CONFIG_STORAGE_PREFIX}${projectId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WishboneBusConfig>;
      if (parsed && typeof parsed === 'object') {
        return {
          autoFit: typeof parsed.autoFit === 'boolean' ? parsed.autoFit : DEFAULT_WISHBONE_BUS_CONFIG.autoFit,
          padding:
            typeof parsed.padding === 'number' && Number.isFinite(parsed.padding)
              ? Math.max(0, Math.min(240, Math.round(parsed.padding)))
              : DEFAULT_WISHBONE_BUS_CONFIG.padding,
          manualLength:
            typeof parsed.manualLength === 'number' && Number.isFinite(parsed.manualLength)
              ? Math.max(120, Math.round(parsed.manualLength))
              : null,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_WISHBONE_BUS_CONFIG };
}

const INITIAL_PROJECT: Project = {
  id: 1,
  name: 'litex_tang_nano9k_picorv',
  slug: 'litex_tang_nano9k_picorv',
  targetBoard: 'Sipeed Tang Nano 9K',
  targetFpga: 'GW1NR-9C',
  sysClkHz: 27_000_000,
  createdAt: '',
  updatedAt: '',
};

const INITIAL_PRESET = createDefaultPresetCanvas(1, 'picorv32');

const INITIAL_LOGS: BuildLogEntry[] = [
  {
    id: 'init_1',
    timestamp: '00:00:00',
    stream: 'info',
    message:
      'Loaded schematic preset: LiteX PicoRV32 on Sipeed Tang Nano 9K (8 blocks, 2 bus lines, 6 I/O pins)',
  },
  {
    id: 'init_2',
    timestamp: '00:00:00',
    stream: 'info',
    message:
      "Click 'Build & Flash' to generate LiteX Python target script, synthesize bitstream, and upload firmware.",
  },
];

export default function App() {
  const [projects, setProjects] = useState<Project[]>([INITIAL_PROJECT]);
  const [activeProject, setActiveProject] = useState<Project>(INITIAL_PROJECT);
  const [blocks, setBlocks] = useState<SchematicBlock[]>(INITIAL_PRESET.blocks);
  const [nets, setNets] = useState<SchematicNet[]>(INITIAL_PRESET.nets);
  const [pinMappings, setPinMappings] = useState<PinMapping[]>(INITIAL_PRESET.pinMappings);

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('soc');
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>('blk_uart');
  const [selectedNet, setSelectedNet] = useState<SchematicNet | null>(null);
  const [busSelected, setBusSelected] = useState(false);
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>('board');
  const [busConfig, setBusConfig] = useState<WishboneBusConfig>(() => loadBusConfig(INITIAL_PROJECT.id));
  const [highlightedPinId, setHighlightedPinId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'design' | 'code'>('design');
  const [selectedBoardId, setSelectedBoardId] = useState<string>('tang_nano_9k');
  const [toolMode, setToolMode] = useState<CanvasToolMode>('select');
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);

  // Firmware SDK workspace state (sub-implementation of the active SoC project)
  const [fwFiles, setFwFiles] = useState<FirmwareFile[]>([]);
  const [fwOpenPaths, setFwOpenPaths] = useState<string[]>([]);
  const [fwActivePath, setFwActivePath] = useState<string>('src/main.c');
  const [fwDirtyPaths, setFwDirtyPaths] = useState<Set<string>>(() => new Set());
  const [fwUsingRealCsr, setFwUsingRealCsr] = useState(false);
  const [fwBinExists, setFwBinExists] = useState(false);
  const [fwMemory, setFwMemory] = useState<FirmwareMemoryUsage | null>(null);
  const [fwGccDiagnostics, setFwGccDiagnostics] = useState<FirmwareDiagnostic[]>([]);
  const [fwSerialPorts, setFwSerialPorts] = useState<string[]>([]);
  const [fwPortDetails, setFwPortDetails] = useState<SerialPortInfo[]>([]);
  const [fwIsScanningPorts, setFwIsScanningPorts] = useState(false);
  const [fwPortsChecked, setFwPortsChecked] = useState(false);
  const [fwSelectedPort, setFwSelectedPort] = useState<string>('');
  const [fwSelectedBaud, setFwSelectedBaud] = useState<number>(115200);
  const [fwExplorerCollapsed, setFwExplorerCollapsed] = useState(false);
  const [fwCursor, setFwCursor] = useState<{ line: number; col: number }>({ line: 1, col: 1 });
  const [fwJumpRequest, setFwJumpRequest] = useState<{ path: string; line: number; seq: number } | null>(null);
  const [fwIsUploading, setFwIsUploading] = useState(false);

  const [bottomTab, setBottomTab] = useState<BottomTab>('terminal');
  const [logs, setLogs] = useState<BuildLogEntry[]>(INITIAL_LOGS);
  const [statusMessage, setStatusMessage] = useState('Ready — Click Build & Flash');

  const [generatedFiles, setGeneratedFiles] = useState<GeneratedFile[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);
  const [buildCacheStatus, setBuildCacheStatus] = useState<BuildCacheStatus | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);

  const appendLog = useCallback(
    (stream: BuildLogEntry['stream'], message: string) => {
      setLogs((prev) => [
        ...prev,
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          stream,
          message,
        },
      ]);
    },
    [],
  );

  const syncDetectedPorts = useCallback(
    (ports: string[], portDetails?: SerialPortInfo[]) => {
      const normalizedDetails: SerialPortInfo[] =
        Array.isArray(portDetails) && portDetails.length > 0
          ? portDetails
          : ports.map((port) => ({ port }));
      setFwSerialPorts(ports);
      setFwPortDetails(normalizedDetails);
      setFwPortsChecked(true);
      if (ports.length === 0) {
        setFwSelectedPort('');
        return;
      }
      setFwSelectedPort((prev) => {
        const stillConnected = ports.find((p) =>
          /^COM\d+$/i.test(p) ? p.toUpperCase() === prev.trim().toUpperCase() : p === prev.trim(),
        );
        if (stillConnected) return stillConnected;
        const preferred = normalizedDetails.find((d) => d.isFpgaLikely)?.port;
        return preferred ?? ports[0];
      });
    },
    [],
  );

  const loadFirmwarePorts = useCallback(
    async (projectId: number, logScan = false) => {
      setFwIsScanningPorts(true);
      try {
        const res = await fetch(`/api/projects/${projectId}/firmware/ports`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          ports?: string[];
          portDetails?: SerialPortInfo[];
        };
        const ports = Array.isArray(data.ports) ? data.ports : [];
        const details: SerialPortInfo[] = Array.isArray(data.portDetails)
          ? data.portDetails
          : ports.map((port) => ({ port }));
        syncDetectedPorts(ports, details);
        if (logScan) {
          if (ports.length === 0) {
            appendLog(
              'warn',
              '[UART Scan] No connected serial ports detected. Plug in Tang Nano 9K USB cable and click Scan.',
            );
          } else {
            const summary = details
              .map((d) => (d.description ? `${d.port} (${d.description})` : d.port))
              .join(', ');
            appendLog('info', `[UART Scan] Detected ${ports.length} connected port(s): ${summary}`);
          }
        }
      } catch {
        if (logScan) {
          appendLog('warn', '[UART Scan] Failed to scan connected serial ports.');
        }
      } finally {
        setFwIsScanningPorts(false);
      }
    },
    [appendLog, syncDetectedPorts],
  );

  const loadFirmwareWorkspace = useCallback(async (projectId: number) => {
    try {
      const res = await fetch(`/api/projects/${projectId}/firmware/files`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        files: FirmwareFile[];
        usingRealCsr: boolean;
        binExists: boolean;
      };
      setFwFiles(data.files);
      setFwUsingRealCsr(data.usingRealCsr);
      setFwBinExists(data.binExists);
      setFwDirtyPaths(new Set());
      setFwGccDiagnostics([]);
      const defaultFile =
        data.files.find((f) => f.path === 'src/main.c') ?? data.files[0];
      if (defaultFile) {
        setFwActivePath(defaultFile.path);
        setFwOpenPaths([defaultFile.path]);
      } else {
        setFwActivePath('');
        setFwOpenPaths([]);
      }
    } catch {
      // ignore offline error
    }
  }, []);

  const loadBuildCacheStatus = useCallback(async (projectId: number) => {
    try {
      const res = await fetch(`/api/projects/${projectId}/build-cache`);
      if (!res.ok) return;
      const data = (await res.json()) as { cacheStatus?: BuildCacheStatus | null };
      setBuildCacheStatus(data.cacheStatus ?? null);
    } catch {
      // ignore offline error
    }
  }, []);

  const loadProjectCanvas = useCallback(async (projectId: number) => {
    const res = await fetch(`/api/projects/${projectId}/canvas`);
    if (!res.ok) return;
    const data = (await res.json()) as ProjectCanvasPayload;
    setActiveProject(data.project);
    const reconciled = reconcileBlocksAndPins(data.blocks, data.pinMappings, data.project.id);
    setBlocks(reconciled.blocks);
    setNets(data.nets);
    setPinMappings(reconciled.pinMappings);
    const uartOrFirst = reconciled.blocks.find((b) => b.blockType === 'uart') ?? reconciled.blocks[0];
    setSelectedBlockId(uartOrFirst?.id ?? null);
    setSelectedNet(null);
    setBusSelected(false);
    setBusConfig(loadBusConfig(data.project.id));
    setHighlightedPinId(null);
    void loadBuildCacheStatus(projectId);
    if (workspaceMode === 'firmware') {
      void loadFirmwareWorkspace(projectId);
      void loadFirmwarePorts(projectId);
    }
  }, [workspaceMode, loadBuildCacheStatus, loadFirmwareWorkspace, loadFirmwarePorts]);

  // Load projects & initial backend state on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/projects');
        if (!res.ok || !active) return;
        const data = (await res.json()) as { projects: Project[] };
        if (data.projects.length > 0 && active) {
          setProjects(data.projects);
          await loadProjectCanvas(data.projects[0].id);
        }
      } catch {
        // Fallback to preloaded preset if offline
      }
    })();
    return () => {
      active = false;
    };
  }, [loadProjectCanvas]);

  const handleSaveCanvas = useCallback(
    async (silent = false): Promise<boolean> => {
      setIsSaving(true);
      try {
        const board = TARGET_BOARDS.find((b) => b.id === selectedBoardId);
        const res = await fetch(`/api/projects/${activeProject.id}/canvas`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            blocks,
            nets,
            pinMappings,
            targetBoard: board?.label ?? activeProject.targetBoard,
          }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as { error?: string } | null;
          appendLog('stderr', `[Save] Failed to save schematic: ${err?.error ?? `HTTP ${res.status}`}`);
          return false;
        }
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 1600);
        void loadBuildCacheStatus(activeProject.id);
        if (!silent) {
          setStatusMessage('Schematic saved to SQLite workspace');
          appendLog('success', `Saved schematic (${blocks.length} blocks, ${pinMappings.length} pins) to SQLite.`);
        }
        return true;
      } catch (err) {
        appendLog('stderr', `[Save] Schematic save error: ${(err as Error).message}`);
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [activeProject, blocks, nets, pinMappings, selectedBoardId, appendLog, loadBuildCacheStatus],
  );

  const handleGenerateCode = useCallback(async () => {
    setIsGenerating(true);
    try {
      await handleSaveCanvas(true);
      const res = await fetch(`/api/projects/${activeProject.id}/generate`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = (await res.json()) as { files: GeneratedFile[] };
        setGeneratedFiles(data.files);
        setStatusMessage(`Generated ${data.files.length} LiteX artifacts`);
      }
    } finally {
      setIsGenerating(false);
    }
  }, [activeProject.id, handleSaveCanvas]);

  const handleTabChange = (tab: 'design' | 'code') => {
    setActiveTab(tab);
    if (tab === 'code') {
      void handleGenerateCode();
    }
  };

  const handleToggleWorkspaceMode = () => {
    const next: WorkspaceMode = workspaceMode === 'soc' ? 'firmware' : 'soc';
    setWorkspaceMode(next);
    if (next === 'firmware') {
      void loadFirmwareWorkspace(activeProject.id);
      void loadFirmwarePorts(activeProject.id);
      setStatusMessage(`SDK loaded — ${activeProject.slug}/firmware`);
      appendLog('info', `[SDK] Opened firmware workspace for ${activeProject.slug}.`);
    } else {
      setStatusMessage('Ready — Click Build & Flash');
    }
  };

  const handleSelectFirmwareFile = (filePath: string) => {
    setFwActivePath(filePath);
    setFwOpenPaths((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
  };

  const handleCloseFirmwareTab = (filePath: string) => {
    setFwOpenPaths((prev) => {
      const next = prev.filter((p) => p !== filePath);
      if (fwActivePath === filePath) {
        setFwActivePath(next[next.length - 1] ?? '');
      }
      return next;
    });
  };

  const handleChangeFirmwareContent = (filePath: string, content: string) => {
    setFwFiles((prev) => prev.map((f) => (f.path === filePath ? { ...f, content } : f)));
    setFwDirtyPaths((prev) => {
      if (prev.has(filePath)) return prev;
      const next = new Set(prev);
      next.add(filePath);
      return next;
    });
  };

  const handleSaveFirmwareFiles = useCallback(async (silent = false): Promise<boolean> => {
    const toSave = fwFiles.filter((f) => !f.readonly && (fwDirtyPaths.size === 0 || fwDirtyPaths.has(f.path)));
    if (toSave.length === 0) return true;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/projects/${activeProject.id}/firmware/files`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: toSave.map((f) => ({ path: f.path, content: f.content })),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        appendLog('stderr', `[SDK] Failed to save firmware files: ${err?.error ?? `HTTP ${res.status}`}`);
        return false;
      }
      setFwDirtyPaths(new Set());
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1600);
      if (!silent) {
        setStatusMessage(`Saved ${toSave.length} firmware file(s)`);
        appendLog('success', `[SDK] Saved ${toSave.map((f) => f.path).join(', ')} to SQLite & disk.`);
      }
      return true;
    } catch (err) {
      appendLog('stderr', `[SDK] Firmware save error: ${(err as Error).message}`);
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [activeProject.id, fwFiles, fwDirtyPaths, appendLog]);

  const handleCreateFirmwareFile = async (filePath: string) => {
    const lower = filePath.toLowerCase();
    const guard = filePath.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase();
    const starter = lower.endsWith('.h')
      ? `#ifndef __${guard}\n#define __${guard}\n\n#include <stdint.h>\n\n#endif /* __${guard} */\n`
      : lower.endsWith('.c')
      ? `#include <stdint.h>\n#include "soc_config.h"\n\n`
      : '';
    const res = await fetch(`/api/projects/${activeProject.id}/firmware/files`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath, content: starter }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      appendLog('stderr', err?.error ?? `Failed to create ${filePath}`);
      return;
    }
    const data = (await res.json()) as { files: FirmwareFile[] };
    setFwFiles(data.files);
    handleSelectFirmwareFile(filePath);
    appendLog('success', `[SDK] Created firmware/${filePath}`);
  };

  const handleDeleteFirmwareFile = async (filePath: string) => {
    const res = await fetch(`/api/projects/${activeProject.id}/firmware/files`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: filePath }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as { files: FirmwareFile[] };
    setFwFiles(data.files);
    handleCloseFirmwareTab(filePath);
    setFwDirtyPaths((prev) => {
      const next = new Set(prev);
      next.delete(filePath);
      return next;
    });
    appendLog('info', `[SDK] Deleted firmware/${filePath}`);
  };

  const handleSyncFirmwareHeaders = async () => {
    setBottomTab('terminal');
    const res = await fetch(`/api/projects/${activeProject.id}/firmware/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updateLinker: false }),
    });
    if (!res.ok) {
      appendLog('stderr', '[SDK] Failed to sync SoC headers.');
      return;
    }
    const data = (await res.json()) as {
      files: FirmwareFile[];
      usingRealCsr: boolean;
      sourcePath: string;
    };
    setFwFiles(data.files);
    setFwUsingRealCsr(data.usingRealCsr);
    setStatusMessage(`Synced headers from ${data.sourcePath}`);
    appendLog('success', `[SDK] Synced soc_config.h & generated/csr.h (${data.sourcePath}).`);
  };

  const handleBuildFirmware = async () => {
    setIsBuilding(true);
    setBottomTab('terminal');
    setStatusMessage('Compiling bare-metal firmware...');
    try {
      await handleSaveFirmwareFiles(true);
      const res = await fetch(`/api/projects/${activeProject.id}/firmware/build`, {
        method: 'POST',
      });
      if (!res.body) {
        appendLog('stderr', '[SDK] Firmware build response stream missing.');
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finalStatus: 'succeeded' | 'failed' = 'failed';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const raw of lines) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          try {
            const evt = JSON.parse(trimmed) as {
              type: 'log' | 'phase' | 'done';
              entry?: BuildLogEntry;
              label?: string;
              status?: 'succeeded' | 'failed';
              memory?: FirmwareMemoryUsage;
              diagnostics?: FirmwareDiagnostic[];
              binExists?: boolean;
              usingRealCsr?: boolean;
              files?: FirmwareFile[];
            };
            if (evt.type === 'log' && evt.entry) {
              setLogs((prev) => [...prev.slice(-1499), evt.entry!]);
            } else if (evt.type === 'phase' && evt.label) {
              setStatusMessage(evt.label);
            } else if (evt.type === 'done') {
              finalStatus = evt.status ?? 'failed';
              if (evt.memory) setFwMemory(evt.memory);
              if (evt.diagnostics) setFwGccDiagnostics(evt.diagnostics);
              if (typeof evt.binExists === 'boolean') setFwBinExists(evt.binExists);
              if (typeof evt.usingRealCsr === 'boolean') setFwUsingRealCsr(evt.usingRealCsr);
              if (evt.files) setFwFiles(evt.files);
            }
          } catch {
            // ignore partial line
          }
        }
      }
      if (finalStatus === 'succeeded') {
        setStatusMessage('Firmware build succeeded — Ready to upload via UART');
      } else {
        setBottomTab('problems');
        setStatusMessage('Firmware build failed — see Problems / Terminal');
      }
    } catch (err) {
      appendLog('stderr', `[SDK] Build error: ${(err as Error).message}`);
      setStatusMessage('Firmware build error');
    } finally {
      setIsBuilding(false);
    }
  };

  const handleUploadFirmware = async () => {
    const requestedPort = fwSelectedPort.trim();
    const matchedPort = fwSerialPorts.find((p) =>
      /^COM\d+$/i.test(p)
        ? p.toUpperCase() === requestedPort.toUpperCase()
        : p === requestedPort,
    );
    if (!requestedPort || !matchedPort) {
      appendLog(
        'warn',
        '[SDK] No connected serial port selected. Scanning connected ports now...',
      );
      setBottomTab('terminal');
      await loadFirmwarePorts(activeProject.id, true);
      return;
    }
    const port = matchedPort;
    setFwIsUploading(true);
    setBottomTab('terminal');
    setStatusMessage(`Uploading firmware via ${port} @ ${fwSelectedBaud}...`);
    try {
      const res = await fetch(`/api/projects/${activeProject.id}/firmware/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ port, baud: fwSelectedBaud }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as {
          error?: string;
          ports?: string[];
          portDetails?: SerialPortInfo[];
        } | null;
        if (err && Array.isArray(err.ports)) {
          syncDetectedPorts(err.ports, err.portDetails);
        }
        appendLog('stderr', err?.error ?? `Upload failed (HTTP ${res.status})`);
        setStatusMessage('UART upload failed — see Terminal');
        return;
      }
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let finalStatus: 'succeeded' | 'failed' = 'failed';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const raw of lines) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          try {
            const evt = JSON.parse(trimmed) as {
              type: 'log' | 'phase' | 'done';
              entry?: BuildLogEntry;
              label?: string;
              status?: 'succeeded' | 'failed';
            };
            if (evt.type === 'log' && evt.entry) {
              const incoming = evt.entry;
              setLogs((prev) => {
                const idx = prev.findIndex((item) => item.id === incoming.id);
                if (idx >= 0) {
                  const next = prev.slice();
                  next[idx] = incoming;
                  return next;
                }
                return [...prev.slice(-1499), incoming];
              });
            }
            if (evt.type === 'phase' && evt.label) setStatusMessage(evt.label);
            if (evt.type === 'done') finalStatus = evt.status ?? 'failed';
          } catch {
            // ignore
          }
        }
      }
      setStatusMessage(
        finalStatus === 'succeeded'
          ? `Firmware uploaded over ${port}`
          : 'UART upload failed — see Terminal',
      );
    } catch (err) {
      appendLog('stderr', `[UART Upload] ${(err as Error).message}`);
      setStatusMessage('UART upload failed');
    } finally {
      setFwIsUploading(false);
    }
  };

  const handleDownloadFirmware = async (kind: 'bin' | 'elf') => {
    setBottomTab('terminal');
    try {
      const res = await fetch(`/api/projects/${activeProject.id}/firmware/download/${kind}`);
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        appendLog('stderr', err?.error ?? `Download failed (HTTP ${res.status})`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeProject.slug}_firmware.${kind}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      appendLog('success', `[SDK] Downloaded ${activeProject.slug}_firmware.${kind} (${blob.size} B).`);
    } catch (err) {
      appendLog('stderr', `[SDK] Download failed: ${(err as Error).message}`);
    }
  };

  const handleFirmwareAction = (
    mode: 'build' | 'upload' | 'sync' | 'download_bin' | 'download_elf',
  ) => {
    if (mode === 'build') void handleBuildFirmware();
    else if (mode === 'upload') void handleUploadFirmware();
    else if (mode === 'sync') void handleSyncFirmwareHeaders();
    else if (mode === 'download_bin') void handleDownloadFirmware('bin');
    else if (mode === 'download_elf') void handleDownloadFirmware('elf');
  };

  const handleJumpToFirmwareLine = (filePath: string, line: number) => {
    const matched =
      fwFiles.find((f) => f.path === filePath) ??
      fwFiles.find((f) => f.path.endsWith(`/${filePath}`) || filePath.endsWith(`/${f.path}`));
    const targetPath = matched?.path ?? filePath;
    handleSelectFirmwareFile(targetPath);
    setFwJumpRequest((prev) => ({ path: targetPath, line, seq: (prev?.seq ?? 0) + 1 }));
  };

  const handleBuildAction = async (
    mode: 'build_soc' | 'flash_jtag' | 'generate_script',
    options?: { forceRebuild?: boolean },
  ) => {
    const forceRebuild = Boolean(options?.forceRebuild);
    setIsBuilding(true);
    setBottomTab('terminal');
    setStatusMessage(
      mode === 'flash_jtag'
        ? 'Flashing bitstream via openFPGALoader...'
        : mode === 'generate_script'
        ? 'Generating LiteX Python & constraint scripts...'
        : forceRebuild
        ? 'Starting clean full LiteX SoC rebuild...'
        : 'Checking build cache & starting SoC build...',
    );

    const MAX_UI_LOGS = 1500;
    const appendEntries = (entries: BuildLogEntry[]) => {
      if (entries.length === 0) return;
      setLogs((prev) => {
        const merged = [...prev, ...entries];
        return merged.length > MAX_UI_LOGS ? merged.slice(merged.length - MAX_UI_LOGS) : merged;
      });
    };

    try {
      await handleSaveCanvas(true);
      const res = await fetch(`/api/projects/${activeProject.id}/build`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
        },
        body: JSON.stringify({ mode, stream: true, forceRebuild }),
      });

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalStatus: 'succeeded' | 'failed' = 'failed';
        let finalCacheStage: string | undefined;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          const batchLogs: BuildLogEntry[] = [];
          for (const rawLine of lines) {
            const trimmed = rawLine.trim();
            if (!trimmed) continue;
            try {
              const evt = JSON.parse(trimmed) as {
                type: 'log' | 'phase' | 'files' | 'done';
                entry?: BuildLogEntry;
                label?: string;
                generatedFiles?: GeneratedFile[];
                status?: 'succeeded' | 'failed';
                cacheStage?: string;
              };
              if (evt.type === 'log' && evt.entry) {
                batchLogs.push(evt.entry);
              } else if (evt.type === 'phase' && evt.label) {
                setStatusMessage(evt.label);
              } else if (evt.type === 'files' && evt.generatedFiles) {
                setGeneratedFiles(evt.generatedFiles);
              } else if (evt.type === 'done') {
                if (evt.generatedFiles) setGeneratedFiles(evt.generatedFiles);
                finalStatus = evt.status ?? 'failed';
                if (evt.cacheStage) finalCacheStage = evt.cacheStage;
              }
            } catch {
              // ignore malformed partial line
            }
          }
          if (batchLogs.length > 0) appendEntries(batchLogs);
        }

        const leftover = buffer.trim();
        if (leftover) {
          try {
            const evt = JSON.parse(leftover) as {
              type: 'log' | 'phase' | 'files' | 'done';
              entry?: BuildLogEntry;
              generatedFiles?: GeneratedFile[];
              status?: 'succeeded' | 'failed';
              cacheStage?: string;
            };
            if (evt.type === 'log' && evt.entry) appendEntries([evt.entry]);
            if (evt.type === 'done') {
              if (evt.generatedFiles) setGeneratedFiles(evt.generatedFiles);
              finalStatus = evt.status ?? finalStatus;
              if (evt.cacheStage) finalCacheStage = evt.cacheStage;
            }
          } catch {
            // ignore trailing fragment
          }
        }

        if (finalStatus === 'succeeded') {
          if (finalCacheStage === 'cached') {
            setStatusMessage('SoC up to date — reused cached bitstream');
          } else if (finalCacheStage === 'pack') {
            setStatusMessage('Bitstream repacked from cache — Ready');
          } else if (finalCacheStage === 'pnr_pack') {
            setStatusMessage('Incremental PnR + pack succeeded — Ready');
          } else {
            setStatusMessage('Build succeeded — Ready');
          }
        } else {
          setStatusMessage('Toolchain missing or build failed — see Terminal');
        }
        return;
      }

      const data = (await res.json()) as BuildResult;
      if (data.logs) appendEntries(data.logs);
      if (data.generatedFiles) {
        setGeneratedFiles(data.generatedFiles);
      }
      if (res.ok && data.status === 'succeeded') {
        setStatusMessage('Build succeeded — Ready');
      } else {
        setStatusMessage('Toolchain missing or build failed — see Terminal');
      }
    } catch (err) {
      appendLog('stderr', `Build stream error: ${(err as Error).message}`);
      setStatusMessage('Build stream interrupted — see Terminal');
    } finally {
      setIsBuilding(false);
      void loadBuildCacheStatus(activeProject.id);
    }
  };

  const handleDownloadArtifact = async (kind: 'bitstream' | 'bundle') => {
    const endpoint =
      kind === 'bitstream'
        ? `/api/projects/${activeProject.id}/download/bitstream`
        : `/api/projects/${activeProject.id}/download/bundle`;
    const fallbackName =
      kind === 'bitstream'
        ? `${activeProject.slug}_tang_nano_9k.fs`
        : `${activeProject.slug}_build.tar.gz`;

    setBottomTab('terminal');
    setStatusMessage(
      kind === 'bitstream' ? 'Preparing bitstream (.fs) download...' : 'Archiving build results (.tar.gz)...',
    );
    try {
      const res = await fetch(endpoint);
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as { error?: string } | null;
        const msg = errPayload?.error ?? `Download failed (HTTP ${res.status})`;
        appendLog('stderr', msg);
        setStatusMessage(
          kind === 'bitstream'
            ? 'Bitstream not found — run Build SoC first'
            : 'Build archive unavailable — see Terminal',
        );
        return;
      }
      const disp = res.headers.get('content-disposition') ?? '';
      const match = /filename="([^"]+)"/i.exec(disp);
      const filename = match?.[1] ?? fallbackName;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      appendLog('success', `Downloaded ${filename} (${blob.size.toLocaleString()} B).`);
      if (kind === 'bitstream') {
        appendLog('info', `Flash locally: openFPGALoader -b tangnano9k ${filename}`);
      }
      setStatusMessage(`Downloaded ${filename}`);
    } catch (err) {
      appendLog('stderr', `Download failed: ${(err as Error).message}`);
      setStatusMessage('Download failed — see Terminal');
    }
  };

  const handleAddBlock = (item: LibraryCatalogItem, dropX?: number, dropY?: number) => {
    const count = blocks.filter((b) => b.blockType === item.blockType).length + 1;
    const newId = `blk_${item.blockType}_${Date.now().toString(36).slice(-4)}`;
    const instName = `${item.defaultInstancePrefix}_${count}`;

    // Find clean non-overlapping grid placement below or above bus
    const isTopRow = item.category === 'core' || item.category === 'memory';
    const x = dropX ?? Math.min(880, 96 + ((blocks.length * 144) % 720));
    const y = dropY ?? (isTopRow ? 80 : 336);

    const newProps: Record<string, string | number | boolean> = {
      ...item.defaultProperties,
      'Instance Name': instName,
    };
    // Auto-increment CSR base address if peripheral/CSR
    if (
      typeof newProps['Base Address'] === 'string' &&
      /^0x(8200|F000)/i.test(newProps['Base Address'])
    ) {
      const nextOffset = 0x82000800 + blocks.length * 0x800;
      newProps['Base Address'] = `0x${nextOffset.toString(16).toUpperCase()}`;
    }

    const newBlock: SchematicBlock = {
      id: newId,
      projectId: activeProject.id,
      blockType: item.blockType,
      category: item.category,
      headerColor: item.headerColor,
      title: item.label,
      instanceName: instName,
      subtitle: item.subtitle,
      badgeText: item.badgeText,
      bodyLines: item.bodyLines,
      x,
      y,
      width: item.defaultWidth,
      height: item.defaultHeight,
      properties: newProps,
      ports: item.defaultPorts.map((p) => ({ ...p })),
    };

    setBlocks((prev) => [...prev, newBlock]);
    setSelectedBlockId(newId);
    setBusSelected(false);

    // Auto-allocate non-conflicting physical Tang Nano 9K pins for all I/O-capable blocks
    const autoPins = allocatePinsForBlock(newBlock, pinMappings, activeProject.id);
    if (autoPins.length > 0) {
      setPinMappings((prev) => {
        const reconciled = allocatePinsForBlock(newBlock, prev, activeProject.id);
        return reconciled.length > 0 ? [...prev, ...reconciled] : prev;
      });
    }

    // Auto-wire Wishbone slave/master to the central crossbar if present
    const wbPort = newBlock.ports.find(
      (p) => p.kind === 'wishbone_slave' || p.kind === 'wishbone_master',
    );
    if (wbPort) {
      const newNet: SchematicNet = {
        id: `net_wb_${newId}`,
        projectId: activeProject.id,
        name: `wb_${instName}`,
        netType: 'wishbone',
        fromBlockId: 'bus_wishbone',
        fromPortId: 'crossbar',
        toBlockId: newId,
        toPortId: wbPort.id,
      };
      setNets((prev) => [...prev, newNet]);
    }

    const pinNote =
      autoPins.length > 0
        ? ` (${autoPins.length} pins mapped: ${autoPins.map((p) => p.packagePin).join(', ')})`
        : '';
    appendLog('info', `Added ${item.label} (${instName}) to schematic${pinNote}.`);
  };

  const handleMoveBlock = (blockId: string, x: number, y: number) => {
    setBlocks((prev) => prev.map((b) => (b.id === blockId ? { ...b, x, y } : b)));
  };

  const handleDeleteBlock = (blockId: string) => {
    setBlocks((prev) => prev.filter((b) => b.id !== blockId));
    setNets((prev) =>
      prev.filter((n) => n.fromBlockId !== blockId && n.toBlockId !== blockId),
    );
    setPinMappings((prev) => prev.filter((p) => p.blockId !== blockId));
    if (selectedBlockId === blockId) setSelectedBlockId(null);
  };

  const handleAddNet = (
    fromBlockId: string,
    fromPortId: string,
    toBlockId: string,
    toPortId: string,
  ) => {
    const newNet: SchematicNet = {
      id: `net_${Date.now().toString(36)}`,
      projectId: activeProject.id,
      name: `sig_${fromPortId}_${toPortId}`,
      netType: 'signal',
      fromBlockId,
      fromPortId,
      toBlockId,
      toPortId,
    };
    setNets((prev) => [...prev, newNet]);
    appendLog('success', `Connected ${fromBlockId}.${fromPortId} -> ${toBlockId}.${toPortId}`);
  };

  const handleUpdateBlockProperty = (
    blockId: string,
    key: string,
    value: string | number | boolean,
  ) => {
    const targetBlock = blocks.find((b) => b.id === blockId);
    if (!targetBlock) return;
    const nextProps = { ...targetBlock.properties, [key]: value };

    // Dynamically update block visual fields (ports, subtitle, bodyLines, instanceName)
    let nextPorts = targetBlock.ports;
    let nextSubtitle = targetBlock.subtitle;
    let nextBodyLines = targetBlock.bodyLines;

    if (targetBlock.blockType === 'gpio_out' && key === 'Width (Bits)') {
      const width = Math.max(1, Math.min(8, Math.round(Number(value) || 1)));
      nextProps['Width (Bits)'] = width;
      nextPorts = targetBlock.ports.map((pt) =>
        pt.id === 'out'
          ? { ...pt, name: width === 1 ? 'out' : `out[${width - 1}:0]` }
          : pt,
      );

      // Sync real Tang Nano 9K LED pin mappings (Pin_LED_0 .. Pin_LED_{width-1})
      setPinMappings((prev) => {
        const otherPins = prev.filter((p) => p.blockId !== blockId);
        const existingForBlock = prev
          .filter((p) => p.blockId === blockId)
          .sort((a, b) => a.id.localeCompare(b.id));
        const nextForBlock: PinMapping[] = [];
        for (let i = 0; i < width; i++) {
          const prevPin = existingForBlock[i];
          if (prevPin) {
            nextForBlock.push({
              ...prevPin,
              signalName: `out[${i}]`,
              pinLabel: `Pin_LED_${i}`,
            });
          } else {
            const spec = TANG_NANO_9K_LED_POOL[i] ?? { pin: String(26 + i), ioStandard: 'LVCMOS33' as const };
            nextForBlock.push({
              id: `pin_led_${i}`,
              projectId: activeProject.id,
              blockId,
              signalName: `out[${i}]`,
              pinLabel: `Pin_LED_${i}`,
              gpioName: `GPIO${spec.pin}`,
              packagePin: `P${spec.pin}`,
              ioStandard: spec.ioStandard,
              direction: 'out',
              side: 'right',
              boardY: Math.min(86, 36 + i * 10),
              iconKind: 'led',
            });
          }
        }
        return [...otherPins, ...nextForBlock];
      });
    } else if (targetBlock.blockType === 'gpio_in' && key === 'Width (Bits)') {
      const width = Math.max(1, Math.min(6, Math.round(Number(value) || 1)));
      nextProps['Width (Bits)'] = width;
      nextPorts = targetBlock.ports.map((pt) =>
        pt.id === 'in'
          ? { ...pt, name: width === 1 ? 'in' : `in[${width - 1}:0]` }
          : pt,
      );
      setPinMappings((prev) => {
        const otherPins = prev.filter((p) => p.blockId !== blockId);
        const existingForBlock = prev
          .filter((p) => p.blockId === blockId)
          .sort((a, b) => a.id.localeCompare(b.id));
        const nextForBlock: PinMapping[] = [];
        for (let i = 0; i < width; i++) {
          const prevPin = existingForBlock[i];
          if (prevPin) {
            nextForBlock.push({
              ...prevPin,
              signalName: `in[${i}]`,
            });
          } else {
            const spec = TANG_NANO_9K_BTN_POOL[i] ?? { pin: String(28 + i), ioStandard: 'LVCMOS33' as const };
            nextForBlock.push({
              id: `pin_${blockId}_in_${i}`,
              projectId: activeProject.id,
              blockId,
              signalName: `in[${i}]`,
              pinLabel: `Pin_IN_${i}`,
              gpioName: `GPIO${spec.pin}`,
              packagePin: `P${spec.pin}`,
              ioStandard: spec.ioStandard,
              direction: 'in',
              side: 'left',
              boardY: Math.min(86, 52 + i * 10),
              iconKind: 'gpio',
            });
          }
        }
        return [...otherPins, ...nextForBlock];
      });
    } else if (
      (targetBlock.blockType === 'gpio_bidir' || targetBlock.blockType === 'pmod_8') &&
      key === 'Width (Bits)'
    ) {
      const width = Math.max(1, Math.min(8, Math.round(Number(value) || 1)));
      nextProps['Width (Bits)'] = width;
      const portId = targetBlock.blockType === 'pmod_8' ? 'pmod' : 'io';
      nextPorts = targetBlock.ports.map((pt) =>
        pt.id === portId
          ? { ...pt, name: width === 1 ? portId : `${portId}[${width - 1}:0]` }
          : pt,
      );
      setPinMappings((prev) => {
        const otherPins = prev.filter((p) => p.blockId !== blockId);
        const updatedBlk: SchematicBlock = { ...targetBlock, properties: nextProps, ports: nextPorts };
        const existingForBlock = prev.filter((p) => p.blockId === blockId);
        const allocated = allocatePinsForBlock(updatedBlk, otherPins, activeProject.id);
        const merged = allocated.map((pin, idx) => existingForBlock[idx] ? { ...existingForBlock[idx], signalName: pin.signalName } : pin);
        return [...otherPins, ...merged];
      });
    } else if (
      (targetBlock.blockType === 'uart' ||
        targetBlock.blockType === 'timer' ||
        targetBlock.blockType === 'csr_event') &&
      key === 'Interrupt Line'
    ) {
      const irqNum = String(value).replace(/[^0-9]/g, '') || '0';
      nextPorts = targetBlock.ports.map((pt) =>
        pt.id === 'irq' ? { ...pt, name: `irq[${irqNum}]` } : pt,
      );
    } else if (targetBlock.blockType === 'memory_map') {
      const romStr = String(nextProps['ROM Size'] ?? '32 KB (BRAM)');
      const sramStr = String(nextProps['SRAM Size'] ?? '16 KB (BRAM)');
      const rawFlash = String(nextProps['SPI Flash XIP'] ?? '4 MB @ 0x20000000');
      const flashLine = /disabled/i.test(rawFlash)
        ? 'SPI Flash: Disabled'
        : `SPI Flash: ${rawFlash.split('@')[0].trim()} (XIP)`;
      nextBodyLines = [
        `ROM: ${romStr}`,
        `SRAM: ${sramStr}`,
        flashLine,
      ];
    } else if (
      targetBlock.blockType === 'integrated_rom' ||
      targetBlock.blockType === 'integrated_sram'
    ) {
      const sizeBytes = parseSizeBytes(
        nextProps['Size (Bytes)'],
        targetBlock.blockType === 'integrated_rom' ? 32768 : 16384,
      );
      const label = targetBlock.blockType === 'integrated_rom' ? 'ROM' : 'SRAM';
      const memType = String(nextProps['Memory Type'] ?? 'BRAM');
      nextBodyLines = [
        `${label}: ${formatBytesShort(sizeBytes)} (${memType})`,
        `Base: ${String(nextProps['Base Address'] ?? '0x00000000')}`,
      ];
    } else if (
      targetBlock.blockType === 'spi_flash_xip' ||
      targetBlock.blockType === 'hyperram'
    ) {
      const sizeText = String(
        nextProps['Flash Size'] ?? nextProps['Capacity'] ?? '4 MB',
      );
      const label = targetBlock.blockType === 'spi_flash_xip' ? 'SPI Flash' : 'PSRAM';
      nextBodyLines = [
        `${label}: ${sizeText}`,
        `Base: ${String(nextProps['Base Address'] ?? '0x20000000')}`,
      ];
    } else if (
      targetBlock.blockType === 'picorv32' ||
      targetBlock.blockType === 'vexriscv'
    ) {
      const variant = String(nextProps['CPU Variant'] ?? 'standard');
      nextSubtitle = `cpu_type="${targetBlock.blockType}" (${variant})`;
    } else if (
      targetBlock.blockType === 'csr_storage' ||
      targetBlock.blockType === 'csr_status'
    ) {
      const ctrlOff = String(nextProps['Ctrl Offset'] ?? '0x00');
      const statusOff = String(nextProps['Status Offset'] ?? '0x04');
      const rawW = String(nextProps['Register Width'] ?? nextProps['Width'] ?? '32');
      const parsedW = parseInt(rawW.replace(/[^0-9]/g, ''), 10);
      const regWidth = Math.max(8, Math.min(64, Number.isFinite(parsedW) ? parsedW : 32));
      nextPorts = targetBlock.ports.map((pt) => {
        if (pt.id === 'ctrl_reg') return { ...pt, name: `ctrl_reg_0 [${ctrlOff}]` };
        if (pt.id === 'status_reg') return { ...pt, name: `status_reg_0 [${statusOff}]` };
        if (pt.id === 'status') return { ...pt, name: `status_in[${regWidth - 1}:0]` };
        return pt;
      });
    } else if (
      targetBlock.blockType === 'serv' ||
      targetBlock.blockType === 'femtorv'
    ) {
      const variant = String(nextProps['CPU Variant'] ?? (targetBlock.blockType === 'femtorv' ? 'quark' : 'standard'));
      nextSubtitle = `cpu_type="${targetBlock.blockType}" (${variant})`;
    } else if (
      (targetBlock.blockType === 'tang_nano_pin' ||
        targetBlock.blockType === 'led' ||
        targetBlock.blockType === 'button') &&
      (key === 'Package Pin' || key === 'IO Standard' || key === 'Instance Name')
    ) {
      const digits = String(nextProps['Package Pin'] ?? '14').replace(/[^0-9]/g, '') || '14';
      if (key === 'Package Pin') {
        nextProps['IO Standard'] = TANG_NANO_9K_LVCMOS18_PINS.has(digits)
          ? 'LVCMOS18'
          : 'LVCMOS33';
      }
      const ioStd = nextProps['IO Standard'] === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33';
      const inst = String(nextProps['Instance Name'] ?? targetBlock.instanceName);
      setPinMappings((prev) => {
        const exists = prev.some((p) => p.blockId === blockId);
        if (!exists) {
          return [
            ...prev,
            {
              id: `pin_${blockId}`,
              projectId: activeProject.id,
              blockId,
              signalName: targetBlock.blockType === 'button' ? 'btn_out' : 'pad',
              pinLabel: inst,
              gpioName: `GPIO${digits}`,
              packagePin: `P${digits}`,
              ioStandard: ioStd,
              direction: targetBlock.blockType === 'button' ? 'in' : 'out',
              side: targetBlock.blockType === 'button' ? 'left' : 'right',
              boardY: 80,
              iconKind: targetBlock.blockType === 'led' ? 'led' : 'gpio',
            },
          ];
        }
        return prev.map((p) =>
          p.blockId === blockId
            ? {
                ...p,
                pinLabel: inst,
                gpioName: `GPIO${digits}`,
                packagePin: `P${digits}`,
                ioStandard: ioStd,
              }
            : p,
        );
      });
    }

    setBlocks((prev) =>
      prev.map((b) =>
        b.id === blockId
          ? {
              ...b,
              instanceName: key === 'Instance Name' ? String(value) : b.instanceName,
              subtitle: nextSubtitle,
              bodyLines: nextBodyLines,
              ports: nextPorts,
              properties: nextProps,
            }
          : b,
      ),
    );
  };

  const handleUpdatePinPackage = (pinId: string, packagePin: string) => {
    const clean = packagePin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (!clean) return;
    const digits = clean.replace(/[^0-9]/g, '');
    const normalizedPkg = digits ? `P${digits}` : clean;
    const nextStd = digits
      ? TANG_NANO_9K_LVCMOS18_PINS.has(digits)
        ? 'LVCMOS18'
        : 'LVCMOS33'
      : undefined;
    setPinMappings((prev) =>
      prev.map((p) =>
        p.id === pinId
          ? {
              ...p,
              packagePin: normalizedPkg,
              gpioName: digits ? `GPIO${digits}` : p.gpioName,
              ioStandard: nextStd ?? p.ioStandard,
            }
          : p,
      ),
    );
    appendLog('info', `Updated physical constraint ${pinId} -> [${normalizedPkg}]`);
  };

  const handleSelectPin = (pin: PinMapping, openProperties = false) => {
    setHighlightedPinId(pin.id);
    setBusSelected(false);
    setSelectedNet(null);
    setSelectedBlockId(pin.blockId);
    if (openProperties) {
      setRightSidebarTab('properties');
    }
  };

  const handleSelectBlock = (blockId: string | null) => {
    setSelectedBlockId(blockId);
    setBusSelected(false);
    setSelectedNet(null);
    if (blockId) {
      setHighlightedPinId(null);
      setRightSidebarTab('properties');
    }
  };

  const handleSelectBus = () => {
    setSelectedBlockId(null);
    setSelectedNet(null);
    setHighlightedPinId(null);
    setBusSelected(true);
    setRightSidebarTab('properties');
  };

  const handleSelectNet = (net: SchematicNet) => {
    setSelectedBlockId(null);
    setBusSelected(false);
    setHighlightedPinId(null);
    setSelectedNet(net);
    setRightSidebarTab('properties');
  };

  const handleUpdateBusConfig = (patch: Partial<WishboneBusConfig>) => {
    setBusConfig((prev) => {
      const next: WishboneBusConfig = { ...prev, ...patch };
      try {
        window.localStorage.setItem(
          `${BUS_CONFIG_STORAGE_PREFIX}${activeProject.id}`,
          JSON.stringify(next),
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleCreateProject = async (name: string, preset: ProjectPresetId) => {
    const res = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        preset,
        targetBoard: 'Sipeed Tang Nano 9K',
        targetFpga: 'GW1NR-9C',
      }),
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: string };
      throw new Error(err.error ?? 'Failed to create project');
    }
    const data = (await res.json()) as { project: Project };
    setProjects((prev) => [...prev, data.project]);
    await loadProjectCanvas(data.project.id);
    appendLog('success', `Created new project '${data.project.slug}' (${preset}).`);
  };

  const handleResetProject = async (preset: ProjectPresetId) => {
    setStatusMessage(`Resetting ${activeProject.slug} to ${preset} preset...`);
    try {
      const res = await fetch(`/api/projects/${activeProject.id}/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        appendLog('stderr', err?.error ?? `Reset failed (HTTP ${res.status})`);
        setStatusMessage('Reset failed — see Terminal');
        return;
      }
      const data = (await res.json()) as ProjectCanvasPayload & {
        preset: ProjectPresetId;
        generatedFiles: GeneratedFile[];
      };
      setActiveProject(data.project);
      setProjects((prev) => prev.map((p) => (p.id === data.project.id ? data.project : p)));
      setBlocks(data.blocks);
      setNets(data.nets);
      setPinMappings(data.pinMappings);
      setGeneratedFiles(data.generatedFiles);
      const uartOrFirst = data.blocks.find((b) => b.blockType === 'uart') ?? data.blocks[0];
      setSelectedBlockId(uartOrFirst?.id ?? null);
      setBusSelected(false);
      handleUpdateBusConfig({ ...DEFAULT_WISHBONE_BUS_CONFIG });
      setHighlightedPinId(null);
      if (workspaceMode === 'firmware') {
        await loadFirmwareWorkspace(data.project.id);
      } else {
        setFwFiles([]);
        setFwBinExists(false);
        setFwDirtyPaths(new Set());
      }
      void loadBuildCacheStatus(data.project.id);
      appendLog(
        'success',
        `Reset '${data.project.slug}' to ${data.preset} preset (SRAM 0x01000000, CSR 0x82000000, UART FIFO 128). Saved version snapshots were preserved.`,
      );
      setStatusMessage(`Reset to ${data.preset} preset — Ready`);
    } catch (err) {
      appendLog('stderr', `Reset error: ${(err as Error).message}`);
      setStatusMessage('Reset failed — see Terminal');
    }
  };

  const handleSaveVersion = async (
    scope: VersionScope,
    label: string,
    note: string,
  ): Promise<ProjectVersion> => {
    // Flush current edits for the chosen scope first and abort if saving fails (never snapshot stale state)
    if (scope === 'soc') {
      const flushed = await handleSaveCanvas(true);
      if (!flushed) {
        throw new Error('Could not flush latest schematic changes before saving version. Check Terminal logs.');
      }
    } else if (fwFiles.length > 0 && fwDirtyPaths.size > 0) {
      const flushed = await handleSaveFirmwareFiles(true);
      if (!flushed) {
        throw new Error('Could not flush unsaved firmware edits before saving version. Check Terminal logs.');
      }
    }
    const res = await fetch(`/api/projects/${activeProject.id}/versions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, label, note }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(err?.error ?? `Failed to save version (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { version: ProjectVersion };
    appendLog(
      'success',
      `[Version] Saved ${data.version.versionTag} "${data.version.label}" → .workspace/${activeProject.slug}/versions/${scope}/${data.version.fileName}`,
    );
    setStatusMessage(`Saved ${data.version.versionTag} (${scope === 'soc' ? 'SoC' : 'Firmware'})`);
    return data.version;
  };

  const handleRestoreVersion = async (version: ProjectVersion): Promise<void> => {
    const res = await fetch(
      `/api/projects/${activeProject.id}/versions/${version.id}/restore`,
      { method: 'POST' },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      const msg = err?.error ?? `Failed to load version (HTTP ${res.status})`;
      appendLog('stderr', `[Version] Restore ${version.versionTag} failed: ${msg}`);
      throw new Error(msg);
    }
    if (version.scope === 'soc') {
      const data = (await res.json()) as {
        canvas: ProjectCanvasPayload;
        generatedFiles?: GeneratedFile[];
        cacheStatus?: BuildCacheStatus | null;
      };
      setActiveProject(data.canvas.project);
      setProjects((prev) =>
        prev.map((p) => (p.id === data.canvas.project.id ? data.canvas.project : p)),
      );
      const reconciled = reconcileBlocksAndPins(
        data.canvas.blocks,
        data.canvas.pinMappings,
        data.canvas.project.id,
      );
      setBlocks(reconciled.blocks);
      setNets(data.canvas.nets);
      setPinMappings(reconciled.pinMappings);
      const uartOrFirst =
        reconciled.blocks.find((b) => b.blockType === 'uart') ?? reconciled.blocks[0];
      setSelectedBlockId(uartOrFirst?.id ?? null);
      setBusSelected(false);
      setHighlightedPinId(null);
      if (data.generatedFiles) setGeneratedFiles(data.generatedFiles);
      if (data.cacheStatus !== undefined) {
        setBuildCacheStatus(data.cacheStatus);
      } else {
        void loadBuildCacheStatus(data.canvas.project.id);
      }
      appendLog(
        'success',
        `[Version] Loaded SoC Design ${version.versionTag} "${version.label}" (${reconciled.blocks.length} blocks). Firmware unchanged.`,
      );
      setStatusMessage(`Loaded SoC ${version.versionTag}`);
    } else {
      const data = (await res.json()) as {
        files: FirmwareFile[];
        binExists?: boolean;
      };
      const validPathSet = new Set(data.files.map((f) => f.path));
      setFwFiles(data.files);
      setFwDirtyPaths(new Set());
      setFwGccDiagnostics([]);
      setFwBinExists(Boolean(data.binExists));
      const nextActive =
        data.files.find((f) => f.path === fwActivePath) ??
        data.files.find((f) => f.path === 'src/main.c') ??
        data.files[0];
      setFwActivePath(nextActive?.path ?? '');
      setFwOpenPaths((prev) => {
        const surviving = prev.filter((p) => validPathSet.has(p));
        if (nextActive && !surviving.includes(nextActive.path)) {
          return [nextActive.path, ...surviving];
        }
        return surviving;
      });
      appendLog(
        'success',
        `[Version] Loaded Firmware ${version.versionTag} "${version.label}" (${data.files.length} files). SoC Design unchanged — rebuild firmware before flashing.`,
      );
      setStatusMessage(`Loaded Firmware ${version.versionTag}`);
    }
  };

  const handleDeleteVersion = async (version: ProjectVersion): Promise<void> => {
    const res = await fetch(`/api/projects/${activeProject.id}/versions/${version.id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(err?.error ?? `Failed to delete version (HTTP ${res.status})`);
    }
    appendLog('info', `[Version] Deleted ${version.versionTag} "${version.label}".`);
  };

  const handleTerminalCommand = (cmd: string) => {
    const lower = cmd.toLowerCase();
    appendLog('stdout', `> ${cmd}`);
    if (lower === 'clear') {
      setLogs([]);
    } else if (lower === 'build') {
      void handleBuildAction('build_soc');
    } else if (lower === 'flash') {
      void handleBuildAction('flash_jtag');
    } else if (lower === 'codegen') {
      void handleGenerateCode();
      setActiveTab('code');
    } else if (lower === 'check-deps') {
      setSettingsOpen(true);
    } else {
      appendLog(
        'info',
        'Available commands: build | flash | codegen | check-deps | clear',
      );
    }
  };

  const selectedBlock = blocks.find((b) => b.id === selectedBlockId) ?? null;
  const busMetrics = useMemo(
    () => computeWishboneBusMetrics(blocks, nets, busConfig),
    [blocks, nets, busConfig],
  );
  const currentBoard =
    TARGET_BOARDS.find((b) => b.id === selectedBoardId) ?? TARGET_BOARDS[0];

  const cpuBlock = blocks.find(
    (b) =>
      b.blockType === 'picorv32' ||
      b.blockType === 'vexriscv' ||
      b.blockType === 'serv' ||
      b.blockType === 'femtorv',
  );
  const crgBlock = blocks.find((b) => b.blockType === 'crg_pll');
  const sramBlock = blocks.find((b) => b.blockType === 'integrated_sram');
  const memMapBlock = blocks.find((b) => b.blockType === 'memory_map');
  const fwCpuLabel =
    cpuBlock?.blockType === 'vexriscv'
      ? 'VexRiscv (RV32I)'
      : cpuBlock?.blockType === 'serv'
      ? 'SERV (RV32I)'
      : cpuBlock?.blockType === 'femtorv'
      ? 'FemtoRV (RV32I)'
      : 'PicoRV32 (RV32I)';
  const fwSysClkMHz = Math.max(1, Number(crgBlock?.properties['Sys Clock (MHz)'] ?? 27) || 27);
  const fwSramBytes = sramBlock
    ? parseSizeBytes(sramBlock.properties['Size (Bytes)'], 16384)
    : parseSizeBytes(memMapBlock?.properties['SRAM Size'], 16384);
  const fwSramBaseHex = useMemo(() => {
    const memFile = fwFiles.find((f) => f.path === 'include/generated/mem.h');
    const mMem = memFile ? /#define\s+SRAM_BASE\s+(0x[0-9a-fA-F]+)/.exec(memFile.content) : null;
    if (mMem) return `0x${parseInt(mMem[1], 16).toString(16).toUpperCase().padStart(8, '0')}`;
    const ldFile = fwFiles.find((f) => f.path === 'linker.ld');
    const mLd = ldFile ? /sram\s*:\s*ORIGIN\s*=\s*(0x[0-9a-fA-F]+)/i.exec(ldFile.content) : null;
    if (mLd) return `0x${parseInt(mLd[1], 16).toString(16).toUpperCase().padStart(8, '0')}`;
    const blockBase = String(sramBlock?.properties['Base Address'] ?? '').trim();
    if (/^0x[0-9a-fA-F]+$/.test(blockBase)) return blockBase;
    return '0x01000000';
  }, [fwFiles, sramBlock]);

  const activeFwFile = fwFiles.find((f) => f.path === fwActivePath);

  const firmwareDiagnostics = useMemo(() => {
    if (workspaceMode !== 'firmware') return [];
    const paths = fwFiles.map((f) => f.path);
    const lintDiags: FirmwareDiagnostic[] = [];
    for (const f of fwFiles) {
      if (f.readonly) continue;
      lintDiags.push(...lintFirmwareFile(f.path, f.content, f.language, paths, fwSramBytes));
    }
    return [...fwGccDiagnostics, ...lintDiags];
  }, [workspaceMode, fwFiles, fwGccDiagnostics, fwSramBytes]);

  return (
    <FluentProvider theme={webLightTheme} className="h-screen w-screen flex flex-col overflow-hidden">
      <div className="h-screen w-screen flex flex-col overflow-hidden bg-white text-slate-900">
        {/* Top Soft Red Fluent Header Bar (shared by SoC Design & Firmware SDK modes) */}
        <TopHeaderBar
          projects={projects}
          activeProject={activeProject}
          workspaceMode={workspaceMode}
          activeTab={activeTab}
          selectedBoardId={selectedBoardId}
          isSaving={isSaving}
          justSaved={justSaved}
          isBuilding={isBuilding || fwIsUploading}
          onToggleWorkspaceMode={handleToggleWorkspaceMode}
          onSelectProject={(id) => void loadProjectCanvas(id)}
          onOpenNewProject={() => setNewProjectOpen(true)}
          onResetProject={(preset) => void handleResetProject(preset)}
          onSelectBoard={(id) => {
            setSelectedBoardId(id);
            const found = TARGET_BOARDS.find((b) => b.id === id);
            if (found) appendLog('info', `Target platform switched to ${found.label}`);
          }}
          onTabChange={handleTabChange}
          onBuildAction={(mode, options) => void handleBuildAction(mode, options)}
          onFirmwareAction={handleFirmwareAction}
          onDownloadBitstream={() => void handleDownloadArtifact('bitstream')}
          onDownloadBundle={() => void handleDownloadArtifact('bundle')}
          onSave={() =>
            workspaceMode === 'firmware'
              ? void handleSaveFirmwareFiles(false)
              : void handleSaveCanvas(false)
          }
          onOpenVersions={() => setVersionsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          buildCacheStatus={buildCacheStatus}
        />

        {/* Middle Workbench: switches cleanly between SoC Design and Firmware SDK */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {workspaceMode === 'soc' ? (
            <>
              <BlockLibrarySidebar
                collapsed={libraryCollapsed}
                onToggleCollapse={() => setLibraryCollapsed((v) => !v)}
                onAddBlock={(item) => handleAddBlock(item)}
              />

              <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
                {activeTab === 'design' ? (
                  <SchematicCanvas
                    blocks={blocks}
                    nets={nets}
                    pinMappings={pinMappings}
                    selectedBlockId={selectedBlockId}
                    busSelected={busSelected}
                    busMetrics={busMetrics}
                    highlightedPinId={highlightedPinId}
                    toolMode={toolMode}
                    onToolModeChange={setToolMode}
                    onSelectBlock={handleSelectBlock}
                    onSelectBus={handleSelectBus}
                    onSelectNet={handleSelectNet}
                    onMoveBlock={handleMoveBlock}
                    onDeleteBlock={handleDeleteBlock}
                    onDropLibraryBlock={(item, x, y) => handleAddBlock(item, x, y)}
                    onAddNet={handleAddNet}
                    onProbeInspect={(msg) => {
                      setBottomTab('terminal');
                      appendLog('info', msg);
                    }}
                    onSelectPin={(pin) => handleSelectPin(pin, true)}
                  />
                ) : (
                  <CodeView
                    files={generatedFiles}
                    isGenerating={isGenerating}
                    onRegenerate={() => void handleGenerateCode()}
                  />
                )}

                <BottomPanelAndStatusBar
                  projectId={activeProject.id}
                  workspaceMode="soc"
                  activeTab={bottomTab}
                  onTabChange={setBottomTab}
                  logs={logs}
                  blocks={blocks}
                  pinMappings={pinMappings}
                  statusMessage={statusMessage}
                  targetShortLabel={currentBoard.shortLabel}
                  isBuilding={isBuilding}
                  onClearLogs={() => setLogs([])}
                  onRunTerminalCommand={handleTerminalCommand}
                  buildCacheStatus={buildCacheStatus}
                />
              </main>

              <RightBoardAndPropsSidebar
                activeTab={rightSidebarTab}
                onTabChange={setRightSidebarTab}
                selectedBlock={selectedBlock}
                selectedNet={selectedNet}
                blocks={blocks}
                busSelected={busSelected}
                busConfig={busConfig}
                busMetrics={busMetrics}
                pinMappings={pinMappings}
                highlightedPinId={highlightedPinId}
                onSelectPin={(pin) => handleSelectPin(pin, false)}
                onUpdateBlockProperty={handleUpdateBlockProperty}
                onUpdateBusConfig={handleUpdateBusConfig}
                onUpdatePinPackage={handleUpdatePinPackage}
              />
            </>
          ) : (
            <>
              <FirmwareExplorerSidebar
                projectSlug={activeProject.slug}
                files={fwFiles}
                activePath={fwActivePath}
                dirtyPaths={fwDirtyPaths}
                usingRealCsr={fwUsingRealCsr}
                collapsed={fwExplorerCollapsed}
                onToggleCollapse={() => setFwExplorerCollapsed((v) => !v)}
                onSelectFile={handleSelectFirmwareFile}
                onCreateFile={handleCreateFirmwareFile}
                onDeleteFile={handleDeleteFirmwareFile}
                onSyncHeaders={handleSyncFirmwareHeaders}
              />

              <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
                <FirmwareEditor
                  openPaths={fwOpenPaths}
                  activeFile={activeFwFile}
                  dirtyPaths={fwDirtyPaths}
                  diagnostics={firmwareDiagnostics}
                  jumpRequest={fwJumpRequest}
                  onSelectTab={handleSelectFirmwareFile}
                  onCloseTab={handleCloseFirmwareTab}
                  onChangeContent={handleChangeFirmwareContent}
                  onSaveFile={() => void handleSaveFirmwareFiles(false)}
                  onCursorChange={(line, col) => setFwCursor({ line, col })}
                />

                <BottomPanelAndStatusBar
                  projectId={activeProject.id}
                  workspaceMode="firmware"
                  activeTab={bottomTab}
                  onTabChange={setBottomTab}
                  logs={logs}
                  blocks={blocks}
                  pinMappings={pinMappings}
                  firmwareDiagnostics={firmwareDiagnostics}
                  firmwareMemory={fwMemory}
                  sramBaseHex={fwSramBaseHex}
                  cursorInfo={fwCursor}
                  statusMessage={statusMessage}
                  targetShortLabel={currentBoard.shortLabel}
                  isBuilding={isBuilding || fwIsUploading}
                  onClearLogs={() => setLogs([])}
                  onRunTerminalCommand={handleTerminalCommand}
                  onJumpToDiagnostic={handleJumpToFirmwareLine}
                  buildCacheStatus={buildCacheStatus}
                />
              </main>

              <FirmwareOutlineSidebar
                activeFile={activeFwFile}
                cpuLabel={fwCpuLabel}
                sysClkMHz={fwSysClkMHz}
                sramSizeBytes={fwSramBytes}
                sramBaseHex={fwSramBaseHex}
                memoryUsage={fwMemory}
                serialPorts={fwSerialPorts}
                portDetails={fwPortDetails}
                isScanningPorts={fwIsScanningPorts}
                portsChecked={fwPortsChecked}
                selectedPort={fwSelectedPort}
                selectedBaud={fwSelectedBaud}
                binExists={fwBinExists}
                isUploading={fwIsUploading}
                onSelectPort={setFwSelectedPort}
                onSelectBaud={setFwSelectedBaud}
                onRefreshPorts={() => void loadFirmwarePorts(activeProject.id, true)}
                onUploadFirmware={() => void handleUploadFirmware()}
                onJumpToLine={handleJumpToFirmwareLine}
              />
            </>
          )}
        </div>

        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <NewProjectModal
          open={newProjectOpen}
          onClose={() => setNewProjectOpen(false)}
          onCreate={handleCreateProject}
        />
        <VersionHistoryModal
          open={versionsOpen}
          projectId={activeProject.id}
          projectSlug={activeProject.slug}
          initialScope={workspaceMode === 'firmware' ? 'firmware' : 'soc'}
          onClose={() => setVersionsOpen(false)}
          onSaveVersion={handleSaveVersion}
          onRestoreVersion={handleRestoreVersion}
          onDeleteVersion={handleDeleteVersion}
        />
      </div>
    </FluentProvider>
  );
}
