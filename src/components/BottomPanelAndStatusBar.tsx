import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  BuildCacheStage,
  BuildCacheStatus,
  BuildLogEntry,
  FirmwareDiagnostic,
  FirmwareMemoryUsage,
  PinMapping,
  SchematicBlock,
  StageReadiness,
  WorkspaceMode,
} from '../types/soc.ts';
import { estimateResources } from '../lib/defaultProject.ts';

function formatCacheStageShort(stage: BuildCacheStage): string {
  switch (stage) {
    case 'cached':
      return 'Up to date';
    case 'pack':
      return 'Next Pack';
    case 'pnr_pack':
      return 'Next PnR+Pack';
    default:
      return 'Full build';
  }
}

function formatCacheLastLabel(stage: BuildCacheStage): string {
  switch (stage) {
    case 'cached':
      return 'Cached (up to date)';
    case 'pack':
      return 'Pack (.fs)';
    case 'pnr_pack':
      return 'PnR + Pack';
    default:
      return 'Full build';
  }
}

function getStageIndicator(state: StageReadiness): {
  label: string;
  className: string;
  Icon: typeof CheckCircle2;
} {
  if (state === 'ready') {
    return { label: 'Ready', className: 'text-emerald-700', Icon: CheckCircle2 };
  }
  if (state === 'changed') {
    return { label: 'Changed', className: 'text-amber-700', Icon: RefreshCw };
  }
  if (state === 'missing') {
    return { label: 'Missing', className: 'text-amber-700', Icon: RefreshCw };
  }
  return { label: 'Pending', className: 'text-slate-400', Icon: Clock };
}

export type BottomTab = 'output' | 'terminal' | 'problems' | 'telemetry';

const ANSI_ESCAPE_RE = /\u001b\[[0-9;]*m/g;

function getTerminalLogClass(entry: BuildLogEntry): string {
  const msg = entry.message.replace(ANSI_ESCAPE_RE, '').trim();

  if (entry.stream === 'success') return 'text-emerald-600 font-medium';
  if (entry.stream === 'warn') return 'text-orange-600';

  const hasZeroErrors = /\b0\s+errors?\b/i.test(msg);
  const isError =
    !hasZeroErrors &&
    (/^(?:error|fatal|traceback|exception|segmentation fault)\b/i.test(msg) ||
      /:\s*(?:error|fatal error):/i.test(msg) ||
      /\b(?:failed|failure|timed out|exited with code [1-9]|toolchain missing|undefined reference|permission denied|no such file)\b/i.test(
        msg,
      ) ||
      /\[(?:error|fatal|toolchain missing)\]/i.test(msg));
  if (isError) return 'text-red-600';

  const isWarning =
    /^(?:warning|warn)\b/i.test(msg) ||
    /:\s*warning:/i.test(msg) ||
    /\bwarning:/i.test(msg) ||
    /\[(?:warn|warning)\]/i.test(msg);
  if (isWarning) return 'text-orange-600';

  const isSuccess =
    /\b(?:succeeded|success|complete|completed|finished normally|liftoff!|passed|verified)\b/i.test(
      msg,
    ) ||
    /\(pass\s+at\s+/i.test(msg) ||
    /\[litex-term\]\s*done\.?$/i.test(msg);
  if (isSuccess) return 'text-emerald-600 font-medium';

  if (entry.stream === 'info') return 'text-blue-600';

  if (
    /^info\s*:/i.test(msg) ||
    /^\[(?:info|sdk|bus|probe|wire|workspace|windows|litex-term|cache|version)\]/i.test(msg)
  ) {
    return 'text-blue-600';
  }

  if (entry.stream === 'stderr') return 'text-red-600';

  return 'text-slate-700';
}

interface TelemetryData {
  serialPorts: string[];
  bitstreamExists: boolean;
  csrGenerated: boolean;
  buildCache?: BuildCacheStatus | null;
  recentBuilds: Array<{
    id: number;
    mode: string;
    status: string;
    createdAt: string;
    logCount: number;
  }>;
}

interface BottomPanelAndStatusBarProps {
  projectId: number;
  workspaceMode?: WorkspaceMode;
  activeTab: BottomTab;
  onTabChange: (tab: BottomTab) => void;
  logs: BuildLogEntry[];
  blocks: SchematicBlock[];
  pinMappings: PinMapping[];
  firmwareDiagnostics?: FirmwareDiagnostic[];
  firmwareMemory?: FirmwareMemoryUsage | null;
  sramBaseHex?: string;
  cursorInfo?: { line: number; col: number };
  statusMessage: string;
  targetShortLabel: string;
  isBuilding?: boolean;
  onClearLogs: () => void;
  onRunTerminalCommand: (cmd: string) => void;
  onJumpToDiagnostic?: (file: string, line: number) => void;
  buildCacheStatus?: BuildCacheStatus | null;
}

export const BottomPanelAndStatusBar: React.FC<BottomPanelAndStatusBarProps> = ({
  projectId,
  workspaceMode = 'soc',
  activeTab,
  onTabChange,
  logs,
  blocks,
  pinMappings,
  firmwareDiagnostics = [],
  firmwareMemory = null,
  sramBaseHex = '0x01000000',
  cursorInfo,
  statusMessage,
  targetShortLabel,
  isBuilding = false,
  onClearLogs,
  onRunTerminalCommand,
  onJumpToDiagnostic,
  buildCacheStatus = null,
}) => {
  const [cmdInput, setCmdInput] = useState('');
  const [telemetry, setTelemetry] = useState<TelemetryData | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [panelHeight, setPanelHeight] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('soc_studio_bottom_height'));
      if (Number.isFinite(saved) && saved >= 64 && saved <= 600) return saved;
    } catch {
      // ignore storage errors
    }
    return 96;
  });
  const [isResizing, setIsResizing] = useState(false);
  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const lastExpandedHeightRef = useRef<number>(260);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef<boolean>(true);

  const termEndRef = useRef<HTMLDivElement>(null);

  const handleLogScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < 80;
  };

  useEffect(() => {
    if (activeTab !== 'terminal') return;
    const el = scrollContainerRef.current;
    if (!el) return;
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs, activeTab]);

  useEffect(() => {
    if (isBuilding && activeTab === 'terminal') {
      stickToBottomRef.current = true;
      const el = scrollContainerRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [isBuilding, activeTab]);

  useEffect(() => {
    try {
      window.localStorage.setItem('soc_studio_bottom_height', String(panelHeight));
    } catch {
      // ignore storage errors
    }
    if (panelHeight >= 180) {
      lastExpandedHeightRef.current = panelHeight;
    }
  }, [panelHeight]);

  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragStateRef.current) return;
      const deltaY = dragStateRef.current.startY - e.clientY;
      const maxHeight = Math.max(240, Math.floor(window.innerHeight * 0.65));
      const next = Math.min(maxHeight, Math.max(64, Math.round(dragStateRef.current.startHeight + deltaY)));
      setPanelHeight(next);
    };

    const handlePointerUp = () => {
      dragStateRef.current = null;
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isResizing]);

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragStateRef.current = { startY: e.clientY, startHeight: panelHeight };
    setIsResizing(true);
  };

  const handleToggleExpand = () => {
    const maxHeight = Math.max(240, Math.floor(window.innerHeight * 0.65));
    if (panelHeight > 160) {
      setPanelHeight(96);
    } else {
      setPanelHeight(Math.min(maxHeight, Math.max(220, lastExpandedHeightRef.current)));
    }
  };

  const fetchTelemetry = useCallback(async () => {
    setLoadingTelemetry(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/telemetry`);
      if (res.ok) {
        setTelemetry((await res.json()) as TelemetryData);
      }
    } finally {
      setLoadingTelemetry(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (activeTab === 'telemetry') {
      void fetchTelemetry();
    }
  }, [activeTab, fetchTelemetry]);

  const res = estimateResources(blocks);

  // Real-time Design Rule Check (DRC)
  const drcIssues: { severity: 'warn' | 'error'; code: string; message: string }[] = [];
  const hasCpu = blocks.some(
    (b) =>
      b.blockType === 'picorv32' ||
      b.blockType === 'vexriscv' ||
      b.blockType === 'serv' ||
      b.blockType === 'femtorv',
  );
  const hasCrg = blocks.some((b) => b.blockType === 'crg_pll');
  if (!hasCpu) {
    drcIssues.push({
      severity: 'error',
      code: 'DRC-CPU-01',
      message: 'No RISC-V CPU block found. Add PicoRV32 CPU or VexRiscv CPU from Core / SoC.',
    });
  }
  if (!hasCrg) {
    drcIssues.push({
      severity: 'error',
      code: 'DRC-CLK-01',
      message: 'No CRG / GowinPLL clocking block present on schematic.',
    });
  }

  const seenPkgPins = new Map<string, string>();
  for (const pin of pinMappings) {
    const existing = seenPkgPins.get(pin.packagePin);
    if (existing) {
      drcIssues.push({
        severity: 'warn',
        code: 'DRC-PIN-02',
        message: `Package pin ${pin.packagePin} shared by ${existing} and ${pin.pinLabel}; verify multiplexing.`,
      });
    } else {
      seenPkgPins.set(pin.packagePin, pin.pinLabel);
    }
  }

  const seenBases = new Map<string, string>();
  for (const blk of blocks) {
    const base = String(blk.properties['Base Address'] ?? '');
    if (base.startsWith('0x') && base !== '0x00000000') {
      const prev = seenBases.get(base);
      if (prev) {
        drcIssues.push({
          severity: 'error',
          code: 'DRC-CSR-03',
          message: `Wishbone address collision at ${base} between ${prev} and ${blk.instanceName}.`,
        });
      } else {
        seenBases.set(base, blk.instanceName);
      }
    }
  }

  const handleCmdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim()) return;
    onRunTerminalCommand(cmdInput.trim());
    setCmdInput('');
  };

  return (
    <div className="shrink-0 relative flex flex-col bg-white border-t border-[#E2E4E8] select-none">
      {/* Top Drag Handle for Vertical Resize */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize bottom panel"
        title="Drag up or down to resize panel"
        onPointerDown={handleResizeStart}
        onDoubleClick={handleToggleExpand}
        className={`group absolute -top-[4px] left-0 right-0 h-[8px] z-20 cursor-ns-resize flex items-center justify-center touch-none ${
          isResizing ? 'bg-[#CE3B34]/20' : 'hover:bg-[#CE3B34]/15'
        } transition-colors`}
      >
        <div
          className={`h-[2px] w-10 rounded-full transition-colors ${
            isResizing ? 'bg-[#CE3B34]' : 'bg-slate-300/80 group-hover:bg-[#CE3B34]'
          }`}
        />
      </div>

      {/* Docked Panel Tabs */}
      <div className="h-[32px] px-3 border-b border-[#ECEEF2] flex items-center justify-between bg-[#FAFAFC]">
        <div className="flex items-center gap-4 h-full">
          {(
            [
              { id: 'output', label: 'Output', icon: FileText },
              { id: 'terminal', label: 'Terminal', icon: Terminal },
              {
                id: 'problems',
                label: `Problems (${workspaceMode === 'firmware' ? firmwareDiagnostics.length : drcIssues.length})`,
                icon: AlertTriangle,
              },
              { id: 'telemetry', label: 'Live Telemetry', icon: Activity },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`h-full flex items-center gap-1.5 text-[12px] border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#CE3B34] text-slate-900 font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'telemetry' && (
            <button
              type="button"
              onClick={() => void fetchTelemetry()}
              className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${loadingTelemetry ? 'animate-spin' : ''}`} />
              <span>Scan Hardware</span>
            </button>
          )}
          {activeTab === 'terminal' && (
            <button
              type="button"
              onClick={onClearLogs}
              className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleToggleExpand}
            title={panelHeight > 160 ? 'Restore panel height' : 'Expand panel height'}
            aria-label={panelHeight > 160 ? 'Restore panel height' : 'Expand panel height'}
            className="p-0.5 rounded-[3px] text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 transition-colors"
          >
            {panelHeight > 160 ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Panel Body */}
      <div
        ref={scrollContainerRef}
        onScroll={handleLogScroll}
        style={{ height: `${panelHeight}px` }}
        className="overflow-y-auto px-3 py-1.5 bg-white select-text"
      >
        {activeTab === 'terminal' && (
          <div className="font-mono-tech text-[11.5px] leading-[1.6] space-y-0.5">
            {logs.map((entry) => (
              <div key={entry.id} className={getTerminalLogClass(entry)}>
                {entry.message}
              </div>
            ))}
            <form onSubmit={handleCmdSubmit} className="flex items-center gap-1.5 pt-1">
              <span className="text-[#CE3B34] font-semibold">&gt;</span>
              <input
                type="text"
                value={cmdInput}
                onChange={(e) => setCmdInput(e.target.value)}
                placeholder="Type command (build, flash, codegen, check-deps, clear)..."
                className="flex-1 bg-transparent text-slate-800 placeholder:text-slate-400 focus:outline-none text-[11.5px]"
              />
            </form>
            <div ref={termEndRef} />
          </div>
        )}

        {activeTab === 'output' && (
          workspaceMode === 'firmware' ? (
            <div className="grid grid-cols-3 gap-4 text-[12px] text-slate-700 py-1">
              <div>
                <div className="font-semibold text-slate-800 mb-1">Firmware ELF Footprint (RV32I)</div>
                <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                  {firmwareMemory ? (
                    <>
                      <div>.text: {firmwareMemory.text.toLocaleString()} B · .data: {firmwareMemory.data.toLocaleString()} B</div>
                      <div>.bss: {firmwareMemory.bss.toLocaleString()} B · bin: {firmwareMemory.binSize.toLocaleString()} B</div>
                      <div>SRAM: {firmwareMemory.totalUsed.toLocaleString()} / {firmwareMemory.sramSize.toLocaleString()} B ({((firmwareMemory.totalUsed / Math.max(1, firmwareMemory.sramSize)) * 100).toFixed(1)}%)</div>
                    </>
                  ) : (
                    <div>Not compiled yet. Click Build Firmware to generate ELF &amp; BIN.</div>
                  )}
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-800 mb-1">SDK Output Artifacts</div>
                <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                  <div>firmware/build/firmware.elf</div>
                  <div>firmware/build/firmware.bin</div>
                  <div>firmware/include/generated/csr.h</div>
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-800 mb-1">Toolchain &amp; Boot</div>
                <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                  <div>Compiler: riscv-none-elf-gcc (-Os)</div>
                  <div>Loader: litex_term (UART 115200)</div>
                  <div>Origin: {sramBaseHex} (SRAM boot)</div>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-4 text-[12px] text-slate-700 py-1">
              <div>
                <div className="font-semibold text-slate-800 mb-1">FPGA Resource Estimate (GW1NR-9C)</div>
                <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                  <div>LUT4 Utilization: {res.luts} / {res.lutLimit} ({((res.luts / res.lutLimit) * 100).toFixed(1)}%)</div>
                  <div>Flash / Bitstream: {res.flashBytes.toLocaleString()} B ({res.flashPct}%)</div>
                  <div>BSRAM / SRAM: {res.sramBytes.toLocaleString()} B ({res.sramPct}%)</div>
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-800 mb-1">LiteX Target Outputs</div>
                <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                  <div>target_tang_nano_9k.py (SoCCore)</div>
                  <div>tang_nano_9k.cst ({pinMappings.length} I/O constraints)</div>
                  <div>generated/csr.h &amp; generated/csr.json</div>
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-800 mb-1">Bare-Metal Firmware &amp; Flash</div>
                <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                  <div>LiteX BIOS / C Firmware (RV32IMC)</div>
                  <div>Toolchain: Yosys + nextpnr-himbaechel</div>
                  <div>Programmer: openFPGALoader (JTAG)</div>
                </div>
              </div>
            </div>
          )
        )}

        {activeTab === 'problems' && (
          workspaceMode === 'firmware' ? (
            <div className="space-y-1 text-[11.5px]">
              {firmwareDiagnostics.length === 0 ? (
                <div className="flex items-center gap-2 text-emerald-700 py-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>No C lint or compiler issues detected.</span>
                </div>
              ) : (
                firmwareDiagnostics.map((d, i) => (
                  <button
                    key={`${d.file}_${d.line}_${i}`}
                    type="button"
                    onClick={() => onJumpToDiagnostic?.(d.file, d.line)}
                    className={`w-full text-left flex items-center gap-2 px-2 py-1 rounded-[3px] border transition-colors ${
                      d.severity === 'error'
                        ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100/70'
                        : d.severity === 'warning'
                        ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100/70'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-mono-tech font-semibold shrink-0">{d.code}</span>
                    <span className="truncate">{d.message}</span>
                    <span className="ml-auto font-mono-tech text-[10.5px] opacity-75 shrink-0">
                      {d.file}:{d.line}{d.column ? `:${d.column}` : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-1.5 text-[12px]">
              {drcIssues.length === 0 ? (
                <div className="flex items-center gap-2 text-emerald-700 py-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Design Rule Check passed: 0 address conflicts, all clocks &amp; Wishbone slaves verified.</span>
                </div>
              ) : (
                drcIssues.map((issue, i) => (
                  <div
                    key={i}
                    className={`flex items-center gap-2 px-2 py-1 rounded-[3px] border ${
                      issue.severity === 'error'
                        ? 'bg-red-50 border-red-200 text-red-700'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-mono-tech font-semibold">{issue.code}</span>
                    <span>{issue.message}</span>
                  </div>
                ))
              )}
            </div>
          )
        )}

        {activeTab === 'telemetry' && (() => {
          const activeCache = telemetry?.buildCache ?? buildCacheStatus;
          return (
            <div className="grid grid-cols-[240px_280px_1fr] gap-4 text-[11.5px]">
              <div className="space-y-1.5 border-r border-slate-100 pr-3 font-mono-tech">
                <div style={{ fontFamily: 'var(--font-sans)' }} className="font-semibold text-slate-800">
                  Host Hardware &amp; Workspace Status
                </div>
                <div className="text-slate-600">
                  USB/UART Ports:{' '}
                  {telemetry?.serialPorts.length
                    ? telemetry.serialPorts.join(', ')
                    : 'None detected (/dev/ttyUSB*)'}
                </div>
                <div className="text-slate-600">
                  CSR Map (csr.json): {telemetry?.csrGenerated ? 'Generated on disk' : 'Not yet generated'}
                </div>
                <div className="text-slate-600">
                  Bitstream (.fs): {telemetry?.bitstreamExists ? 'Ready for JTAG flash' : 'Not built yet'}
                </div>
              </div>
              <div className="space-y-1 border-r border-slate-100 pr-3 font-mono-tech">
                <div style={{ fontFamily: 'var(--font-sans)' }} className="font-semibold text-slate-800">
                  Incremental Build Pipeline
                </div>
                {activeCache ? (
                  <>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px]">
                      {(
                        [
                          ['RTL', activeCache.stages.rtl],
                          ['Yosys Synth', activeCache.stages.synthesis],
                          ['nextpnr PnR', activeCache.stages.pnr],
                          ['Bitstream .fs', activeCache.stages.bitstream],
                        ] as const
                      ).map(([label, state]) => {
                        const info = getStageIndicator(state);
                        const StageIcon = info.Icon;
                        return (
                          <div key={label} className={`flex items-center gap-1 ${info.className}`}>
                            <StageIcon className="w-3 h-3 shrink-0" />
                            <span className="truncate">{label}</span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="text-[11px] text-slate-600 pt-0.5 truncate">
                      <span className="text-slate-400">Last:</span>{' '}
                      {activeCache.lastStage
                        ? `${formatCacheLastLabel(activeCache.lastStage)}${
                            activeCache.lastDurationSec !== null
                              ? ` (${Math.round(activeCache.lastDurationSec)}s)`
                              : ''
                          }`
                        : 'None yet'}
                    </div>
                    <div
                      className={`text-[11px] truncate ${
                        activeCache.nextStage === 'cached'
                          ? 'text-emerald-700'
                          : activeCache.nextStage === 'full'
                          ? 'text-slate-700'
                          : 'text-amber-700'
                      }`}
                    >
                      <span className="text-slate-400">Next:</span>{' '}
                      {formatCacheStageShort(activeCache.nextStage)}
                    </div>
                    {activeCache.nextReason && (
                      <div
                        style={{ fontFamily: 'var(--font-sans)' }}
                        className="text-[10.5px] text-slate-500 leading-snug line-clamp-2"
                      >
                        {activeCache.nextReason}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-slate-400">No cache status available yet.</div>
                )}
              </div>
              <div className="flex flex-col font-mono-tech">
                <div style={{ fontFamily: 'var(--font-sans)' }} className="font-semibold text-slate-800 mb-1">
                  Persisted SQLite Build Jobs
                </div>
                {telemetry && telemetry.recentBuilds.length > 0 ? (
                  <div className="space-y-0.5 text-slate-600">
                    {telemetry.recentBuilds.slice(0, 4).map((job) => (
                      <div key={job.id} className="flex items-center justify-between">
                        <span>
                          #{job.id} {job.mode}
                        </span>
                        <span
                          className={
                            job.status === 'succeeded' ? 'text-emerald-700' : 'text-red-600'
                          }
                        >
                          {job.status} ({job.logCount} lines) · {job.createdAt}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-slate-400">
                    No build jobs recorded in SQLite yet. Run Build SoC or Generate Python Script.
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </div>

      {/* Bottom Status Bar */}
      <footer className="h-[26px] bg-[#F4F5F7] border-t border-[#E2E4E8] px-3 flex items-center justify-between text-[11px] text-slate-600 font-mono-tech">
        <div className="flex items-center gap-2.5 truncate">
          <span>
            Est. Flash: {res.flashBytes.toLocaleString()} B ({res.flashPct}%), SRAM:{' '}
            {res.sramBytes.toLocaleString()} B ({res.sramPct}%)
          </span>
          <span className="text-slate-300">|</span>
          <span style={{ fontFamily: 'var(--font-sans)' }} className="text-slate-700 flex items-center gap-1.5 truncate">
            {isBuilding && <RefreshCw className="w-3 h-3 animate-spin text-[#CE3B34] shrink-0" />}
            <span className="truncate">{statusMessage}</span>
          </span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {workspaceMode === 'soc' && buildCacheStatus && (
            <>
              <button
                type="button"
                onClick={() => onTabChange('telemetry')}
                title={buildCacheStatus.nextReason || 'View incremental build pipeline status'}
                className={`hover:underline cursor-pointer ${
                  buildCacheStatus.nextStage === 'cached'
                    ? 'text-emerald-700 font-medium'
                    : buildCacheStatus.nextStage === 'full'
                    ? 'text-slate-600'
                    : 'text-amber-700 font-medium'
                }`}
              >
                Cache: {formatCacheStageShort(buildCacheStatus.nextStage)}
              </button>
              <span className="text-slate-300">|</span>
            </>
          )}
          {workspaceMode === 'firmware' && cursorInfo && (
            <>
              <span>Ln {cursorInfo.line}, Col {cursorInfo.col}</span>
              <span className="text-slate-300">|</span>
            </>
          )}
          <span>Target: {targetShortLabel}</span>
          <span className="text-slate-300">|</span>
          <span>{workspaceMode === 'firmware' ? 'C (RV32I Bare-Metal)' : '16px Orthogonal Grid'}</span>
        </div>
      </footer>
    </div>
  );
};
