import React, { useCallback, useEffect, useState } from 'react';
import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { BlockLibrarySidebar } from './components/BlockLibrarySidebar.tsx';
import {
  BottomPanelAndStatusBar,
  type BottomTab,
} from './components/BottomPanelAndStatusBar.tsx';
import { CodeView } from './components/CodeView.tsx';
import { NewProjectModal } from './components/NewProjectModal.tsx';
import { RightBoardAndPropsSidebar } from './components/RightBoardAndPropsSidebar.tsx';
import {
  SchematicCanvas,
  type CanvasToolMode,
} from './components/SchematicCanvas.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { TopHeaderBar } from './components/TopHeaderBar.tsx';
import {
  TARGET_BOARDS,
  TANG_NANO_9K_BTN_POOL,
  TANG_NANO_9K_LED_POOL,
  createDefaultPresetCanvas,
  formatBytesShort,
  parseSizeBytes,
} from './lib/defaultProject.ts';
import { TANG_NANO_9K_LVCMOS18_PINS } from './lib/propertyOptions.ts';
import type {
  BuildLogEntry,
  BuildResult,
  GeneratedFile,
  LibraryCatalogItem,
  PinMapping,
  Project,
  ProjectCanvasPayload,
  SchematicBlock,
  SchematicNet,
} from './types/soc.ts';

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

  const [selectedBlockId, setSelectedBlockId] = useState<string | null>('blk_uart');
  const [highlightedPinId, setHighlightedPinId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'design' | 'code'>('design');
  const [selectedBoardId, setSelectedBoardId] = useState<string>('tang_nano_9k');
  const [toolMode, setToolMode] = useState<CanvasToolMode>('select');
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);

  const [bottomTab, setBottomTab] = useState<BottomTab>('terminal');
  const [logs, setLogs] = useState<BuildLogEntry[]>(INITIAL_LOGS);
  const [statusMessage, setStatusMessage] = useState('Ready — Click Build & Flash');

  const [generatedFiles, setGeneratedFiles] = useState<GeneratedFile[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);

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

  const loadProjectCanvas = useCallback(async (projectId: number) => {
    const res = await fetch(`/api/projects/${projectId}/canvas`);
    if (!res.ok) return;
    const data = (await res.json()) as ProjectCanvasPayload;
    setActiveProject(data.project);
    setBlocks(data.blocks);
    setNets(data.nets);
    setPinMappings(data.pinMappings);
    const uartOrFirst = data.blocks.find((b) => b.blockType === 'uart') ?? data.blocks[0];
    setSelectedBlockId(uartOrFirst?.id ?? null);
    setHighlightedPinId(null);
  }, []);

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
    async (silent = false) => {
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
        if (res.ok) {
          setJustSaved(true);
          setTimeout(() => setJustSaved(false), 1600);
          if (!silent) {
            setStatusMessage('Schematic saved to SQLite workspace');
            appendLog('success', `Saved schematic (${blocks.length} blocks, ${pinMappings.length} pins) to SQLite.`);
          }
        }
      } finally {
        setIsSaving(false);
      }
    },
    [activeProject, blocks, nets, pinMappings, selectedBoardId, appendLog],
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

  const handleBuildAction = async (
    mode: 'build_soc' | 'flash_jtag' | 'generate_script',
  ) => {
    setIsBuilding(true);
    setBottomTab('terminal');
    setStatusMessage(
      mode === 'flash_jtag'
        ? 'Flashing bitstream via openFPGALoader...'
        : mode === 'generate_script'
        ? 'Generating LiteX Python & constraint scripts...'
        : 'Starting LiteX SoC build...',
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
        body: JSON.stringify({ mode, stream: true }),
      });

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalStatus: 'succeeded' | 'failed' = 'failed';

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
            };
            if (evt.type === 'log' && evt.entry) appendEntries([evt.entry]);
            if (evt.type === 'done') {
              if (evt.generatedFiles) setGeneratedFiles(evt.generatedFiles);
              finalStatus = evt.status ?? finalStatus;
            }
          } catch {
            // ignore trailing fragment
          }
        }

        if (finalStatus === 'succeeded') {
          setStatusMessage('Build succeeded — Ready');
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
    if (typeof newProps['Base Address'] === 'string' && newProps['Base Address'].startsWith('0xF000')) {
      const nextOffset = 0xF0001000 + blocks.length * 0x800;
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

    appendLog('info', `Added ${item.label} (${instName}) to schematic.`);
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
      (targetBlock.blockType === 'uart' || targetBlock.blockType === 'timer') &&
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

  const handleSelectPin = (pin: PinMapping) => {
    setHighlightedPinId(pin.id);
    setSelectedBlockId(pin.blockId);
  };

  const handleCreateProject = async (name: string, preset: 'picorv32' | 'vexriscv') => {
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
  const currentBoard =
    TARGET_BOARDS.find((b) => b.id === selectedBoardId) ?? TARGET_BOARDS[0];

  return (
    <FluentProvider theme={webLightTheme} className="h-screen w-screen flex flex-col overflow-hidden">
      <div className="h-screen w-screen flex flex-col overflow-hidden bg-white text-slate-900">
        {/* Top Soft Red Fluent Header Bar */}
        <TopHeaderBar
          projects={projects}
          activeProject={activeProject}
          activeTab={activeTab}
          selectedBoardId={selectedBoardId}
          isSaving={isSaving}
          justSaved={justSaved}
          isBuilding={isBuilding}
          onSelectProject={(id) => void loadProjectCanvas(id)}
          onOpenNewProject={() => setNewProjectOpen(true)}
          onSelectBoard={(id) => {
            setSelectedBoardId(id);
            const found = TARGET_BOARDS.find((b) => b.id === id);
            if (found) appendLog('info', `Target platform switched to ${found.label}`);
          }}
          onTabChange={handleTabChange}
          onBuildAction={(mode) => void handleBuildAction(mode)}
          onDownloadBitstream={() => void handleDownloadArtifact('bitstream')}
          onDownloadBundle={() => void handleDownloadArtifact('bundle')}
          onSave={() => void handleSaveCanvas(false)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        {/* Middle Workbench (Left Block Library + Center Canvas/Code + Right Board & Properties) */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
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
                highlightedPinId={highlightedPinId}
                toolMode={toolMode}
                onToolModeChange={setToolMode}
                onSelectBlock={setSelectedBlockId}
                onMoveBlock={handleMoveBlock}
                onDeleteBlock={handleDeleteBlock}
                onDropLibraryBlock={(item, x, y) => handleAddBlock(item, x, y)}
                onAddNet={handleAddNet}
                onProbeInspect={(msg) => {
                  setBottomTab('terminal');
                  appendLog('info', msg);
                }}
                onSelectPin={handleSelectPin}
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
            />
          </main>

          <RightBoardAndPropsSidebar
            selectedBlock={selectedBlock}
            pinMappings={pinMappings}
            highlightedPinId={highlightedPinId}
            onSelectPin={handleSelectPin}
            onUpdateBlockProperty={handleUpdateBlockProperty}
            onUpdatePinPackage={handleUpdatePinPackage}
          />
        </div>

        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <NewProjectModal
          open={newProjectOpen}
          onClose={() => setNewProjectOpen(false)}
          onCreate={handleCreateProject}
        />
      </div>
    </FluentProvider>
  );
}
