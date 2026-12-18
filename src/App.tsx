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
  createDefaultPresetCanvas,
} from './lib/defaultProject.ts';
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
        setStatusMessage(`Generated ${data.files.length} LiteX & Yocto artifacts`);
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
    mode: 'build_soc' | 'flash_jtag' | 'generate_script' | 'yocto_bsp',
  ) => {
    setIsBuilding(true);
    setBottomTab('terminal');
    setStatusMessage(
      mode === 'flash_jtag'
        ? 'Flashing bitstream via openFPGALoader...'
        : mode === 'generate_script'
        ? 'Generating LiteX Python & Yocto scripts...'
        : mode === 'yocto_bsp'
        ? 'Building Yocto meta-tangnano9k BSP...'
        : 'Building LiteX SoC bitstream...',
    );

    try {
      await handleSaveCanvas(true);
      const res = await fetch(`/api/projects/${activeProject.id}/build`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      const data = (await res.json()) as BuildResult;
      setLogs((prev) => [...prev, ...data.logs]);
      if (data.generatedFiles) {
        setGeneratedFiles(data.generatedFiles);
      }
      if (res.ok && data.status === 'succeeded') {
        setStatusMessage('Build succeeded — Ready');
      } else {
        setStatusMessage('Toolchain missing or build failed — see Terminal');
      }
    } finally {
      setIsBuilding(false);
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
    setBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== blockId) return b;
        const nextProps = { ...b.properties, [key]: value };
        return {
          ...b,
          instanceName: key === 'Instance Name' ? String(value) : b.instanceName,
          properties: nextProps,
        };
      }),
    );
  };

  const handleUpdatePinPackage = (pinId: string, packagePin: string) => {
    const clean = packagePin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    if (!clean) return;
    setPinMappings((prev) =>
      prev.map((p) => (p.id === pinId ? { ...p, packagePin: clean } : p)),
    );
    appendLog('info', `Updated physical constraint ${pinId} -> [${clean}]`);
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
          onSave={() => void handleSaveCanvas(false)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        {/* Middle Workbench (Left Block Library + Center Canvas/Code + Right Board & Properties) */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {activeTab === 'design' ? (
            <>
              <BlockLibrarySidebar
                collapsed={libraryCollapsed}
                onToggleCollapse={() => setLibraryCollapsed((v) => !v)}
                onAddBlock={(item) => handleAddBlock(item)}
              />

              <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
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

                <BottomPanelAndStatusBar
                  projectId={activeProject.id}
                  activeTab={bottomTab}
                  onTabChange={setBottomTab}
                  logs={logs}
                  blocks={blocks}
                  pinMappings={pinMappings}
                  statusMessage={statusMessage}
                  targetShortLabel={currentBoard.shortLabel}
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
            </>
          ) : (
            <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
              <CodeView
                files={generatedFiles}
                isGenerating={isGenerating}
                onRegenerate={() => void handleGenerateCode()}
              />
              <BottomPanelAndStatusBar
                projectId={activeProject.id}
                activeTab={bottomTab}
                onTabChange={setBottomTab}
                logs={logs}
                blocks={blocks}
                pinMappings={pinMappings}
                statusMessage={statusMessage}
                targetShortLabel={currentBoard.shortLabel}
                onClearLogs={() => setLogs([])}
                onRunTerminalCommand={handleTerminalCommand}
              />
            </div>
          )}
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
