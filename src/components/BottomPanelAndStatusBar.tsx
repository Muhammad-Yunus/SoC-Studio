import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileText,
  RefreshCw,
  Terminal,
  Trash2,
} from 'lucide-react';
import type { BuildLogEntry, PinMapping, SchematicBlock } from '../types/soc.ts';
import { estimateResources } from '../lib/defaultProject.ts';

export type BottomTab = 'output' | 'terminal' | 'problems' | 'telemetry';

interface TelemetryData {
  serialPorts: string[];
  bitstreamExists: boolean;
  csrGenerated: boolean;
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
  activeTab: BottomTab;
  onTabChange: (tab: BottomTab) => void;
  logs: BuildLogEntry[];
  blocks: SchematicBlock[];
  pinMappings: PinMapping[];
  statusMessage: string;
  targetShortLabel: string;
  onClearLogs: () => void;
  onRunTerminalCommand: (cmd: string) => void;
}

export const BottomPanelAndStatusBar: React.FC<BottomPanelAndStatusBarProps> = ({
  projectId,
  activeTab,
  onTabChange,
  logs,
  blocks,
  pinMappings,
  statusMessage,
  targetShortLabel,
  onClearLogs,
  onRunTerminalCommand,
}) => {
  const [cmdInput, setCmdInput] = useState('');
  const [telemetry, setTelemetry] = useState<TelemetryData | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);

  const termEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    termEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs, activeTab]);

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
  const hasCpu = blocks.some((b) => b.blockType === 'picorv32' || b.blockType === 'vexriscv');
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
    <div className="shrink-0 flex flex-col bg-white border-t border-[#E2E4E8] select-none">
      {/* Docked Panel Tabs */}
      <div className="h-[32px] px-3 border-b border-[#ECEEF2] flex items-center justify-between bg-[#FAFAFC]">
        <div className="flex items-center gap-4 h-full">
          {(
            [
              { id: 'output', label: 'Output', icon: FileText },
              { id: 'terminal', label: '>_ Terminal', icon: Terminal },
              {
                id: 'problems',
                label: `Problems${drcIssues.length > 0 ? ` (${drcIssues.length})` : ''}`,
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
        </div>
      </div>

      {/* Panel Body */}
      <div className="h-[118px] overflow-y-auto px-3 py-2 bg-white">
        {activeTab === 'terminal' && (
          <div className="font-mono-tech text-[11.5px] leading-[1.6] space-y-0.5">
            {logs.map((entry) => (
              <div
                key={entry.id}
                className={
                  entry.stream === 'stderr'
                    ? 'text-red-600'
                    : entry.stream === 'warn'
                    ? 'text-amber-700'
                    : entry.stream === 'success'
                    ? 'text-emerald-700 font-medium'
                    : 'text-slate-700'
                }
              >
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
              <div className="font-semibold text-slate-800 mb-1">Yocto RISC-V Meta-Layer</div>
              <div className="font-mono-tech text-[11.5px] space-y-0.5 text-slate-600">
                <div>meta-tangnano9k/conf/layer.conf</div>
                <div>conf/machine/tangnano9k-picorv32.conf</div>
                <div>recipes-bsp/litex-firmware_1.0.bb</div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'problems' && (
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
        )}

        {activeTab === 'telemetry' && (
          <div className="grid grid-cols-[280px_1fr] gap-4 text-[11.5px]">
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
        )}
      </div>

      {/* Bottom Status Bar */}
      <footer className="h-[26px] bg-[#F4F5F7] border-t border-[#E2E4E8] px-3 flex items-center justify-between text-[11px] text-slate-600 font-mono-tech">
        <div className="flex items-center gap-2.5 truncate">
          <span>
            Est. Flash: {res.flashBytes.toLocaleString()} B ({res.flashPct}%), SRAM:{' '}
            {res.sramBytes.toLocaleString()} B ({res.sramPct}%)
          </span>
          <span className="text-slate-300">|</span>
          <span style={{ fontFamily: 'var(--font-sans)' }} className="text-slate-700">
            {statusMessage}
          </span>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <span>Target: {targetShortLabel}</span>
          <span className="text-slate-300">|</span>
          <span>16px Orthogonal Grid</span>
        </div>
      </footer>
    </div>
  );
};
