import React, { useState, useRef, useEffect } from 'react';
import {
  ChevronDown,
  Code2,
  Cpu,
  Download,
  FileCode2,
  Hammer,
  History,
  Layers,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  TerminalSquare,
  Upload,
  Zap,
  Check,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import type {
  BuildCacheStage,
  BuildCacheStatus,
  Project,
  ProjectPresetId,
  StageReadiness,
  WorkspaceMode,
} from '../types/soc.ts';
import { TARGET_BOARDS } from '../lib/defaultProject.ts';
import { PROJECT_PRESETS } from '../lib/presets.ts';

function formatNextHint(stage: BuildCacheStage): string {
  switch (stage) {
    case 'cached':
      return 'Skip all';
    case 'pack':
      return 'Pack only';
    case 'pnr_pack':
      return 'PnR + Pack';
    default:
      return 'Full build';
  }
}

function formatLastStage(stage: BuildCacheStage): string {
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

function stageTone(state: StageReadiness): { text: string; Icon: typeof CheckCircle2 } {
  if (state === 'ready') return { text: 'text-emerald-700', Icon: CheckCircle2 };
  if (state === 'changed' || state === 'missing') {
    return { text: 'text-amber-700', Icon: RefreshCw };
  }
  return { text: 'text-slate-400', Icon: Clock };
}

interface TopHeaderBarProps {
  projects: Project[];
  activeProject: Project;
  workspaceMode: WorkspaceMode;
  activeTab: 'design' | 'code';
  selectedBoardId: string;
  isSaving: boolean;
  justSaved: boolean;
  isBuilding: boolean;
  onToggleWorkspaceMode: () => void;
  onSelectProject: (projectId: number) => void;
  onOpenNewProject: () => void;
  onResetProject: (preset: ProjectPresetId) => void;
  onSelectBoard: (boardId: string) => void;
  onTabChange: (tab: 'design' | 'code') => void;
  onBuildAction: (
    mode: 'build_soc' | 'flash_jtag' | 'generate_script',
    options?: { forceRebuild?: boolean },
  ) => void;
  onFirmwareAction: (mode: 'build' | 'upload' | 'sync' | 'download_bin' | 'download_elf') => void;
  onDownloadBitstream: () => void;
  onDownloadBundle: () => void;
  onSave: () => void;
  onOpenVersions: () => void;
  onOpenSettings: () => void;
  buildCacheStatus?: BuildCacheStatus | null;
}

export const TopHeaderBar: React.FC<TopHeaderBarProps> = ({
  projects,
  activeProject,
  workspaceMode,
  activeTab,
  selectedBoardId,
  isSaving,
  justSaved,
  isBuilding,
  onToggleWorkspaceMode,
  onSelectProject,
  onOpenNewProject,
  onResetProject,
  onSelectBoard,
  onTabChange,
  onBuildAction,
  onFirmwareAction,
  onDownloadBitstream,
  onDownloadBundle,
  onSave,
  onOpenVersions,
  onOpenSettings,
  buildCacheStatus = null,
}) => {
  const [projMenuOpen, setProjMenuOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const [buildMenuOpen, setBuildMenuOpen] = useState(false);

  const headerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setProjMenuOpen(false);
        setConfirmResetOpen(false);
        setBoardMenuOpen(false);
        setBuildMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const currentBoard =
    TARGET_BOARDS.find((b) => b.id === selectedBoardId) ?? TARGET_BOARDS[0];

  return (
    <header
      ref={headerRef}
      className="h-[44px] w-full bg-[#CE3B34] border-b border-[#B32F29] px-3 flex items-center justify-between select-none shrink-0 z-40"
    >
      {/* Left: App Logo + Brand + Project Selector + Target Board Dropdown */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          {/* Crisp SVG Brand Icon */}
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            className="shrink-0"
            aria-hidden="true"
          >
            <rect x="2" y="2" width="20" height="20" rx="4" fill="#FFFFFF" fillOpacity="0.18" stroke="#FFFFFF" strokeWidth="1.5" />
            <rect x="7" y="7" width="10" height="10" rx="1.5" fill="#FFFFFF" />
            <path d="M9.5 10.5H14.5V13.5H9.5V10.5Z" fill="#CE3B34" />
            <path d="M9 4V7M15 4V7M9 17V20M15 17V20M4 9H7M4 15H7M17 9H20M17 15H20" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <span className="font-display font-semibold text-[13.5px] tracking-tight text-white whitespace-nowrap">
            SoC Studio
          </span>
        </div>

        <span className="text-white/45 text-[13px] font-light">/</span>

        {/* Project Selector Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setProjMenuOpen((v) => !v);
              setBoardMenuOpen(false);
              setBuildMenuOpen(false);
            }}
            className="flex items-center gap-1.5 px-2 py-1 rounded-[4px] text-[12.5px] font-medium text-white/95 hover:bg-white/15 transition-colors whitespace-nowrap"
          >
            <span className="font-mono-tech">{activeProject.slug}</span>
            <ChevronDown className="w-3.5 h-3.5 text-white/80" />
          </button>

          {projMenuOpen && (
            <div className="absolute left-0 top-[36px] w-[250px] bg-white border border-[#D8DCE3] rounded-[4px] shadow-lg py-1 z-50">
              <div className="px-3 py-1 text-[10.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Workspace Projects
              </div>
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelectProject(p.id);
                    setProjMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-1.5 text-[12px] flex items-center justify-between hover:bg-slate-50 ${
                    p.id === activeProject.id ? 'bg-[#FEF2F2] text-[#C43E3E] font-medium' : 'text-slate-700'
                  }`}
                >
                  <span className="font-mono-tech truncate">{p.slug}</span>
                  {p.id === activeProject.id && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              ))}
              <div className="my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  setProjMenuOpen(false);
                  setConfirmResetOpen(false);
                  onOpenNewProject();
                }}
                className="w-full text-left px-3 py-1.5 text-[12px] text-[#C43E3E] font-medium hover:bg-[#FEF2F2] flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Tang Nano 9K Project</span>
              </button>
              <div className="my-1 border-t border-slate-100" />
              {!confirmResetOpen ? (
                <button
                  type="button"
                  onClick={() => setConfirmResetOpen(true)}
                  className="w-full text-left px-3 py-1.5 text-[12px] text-slate-700 hover:bg-amber-50 hover:text-amber-800 flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Project to Preset...</span>
                </button>
              ) : (
                <div className="px-3 py-2 bg-amber-50/70 space-y-1.5">
                  <div className="text-[11px] font-medium text-amber-900 leading-snug">
                    Reset <span className="font-mono-tech">{activeProject.slug}</span> &amp; clear stale firmware/build?
                  </div>
                  <div className="flex flex-col gap-1 max-h-[220px] overflow-y-auto pr-0.5">
                    {PROJECT_PRESETS.map((p, idx) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setConfirmResetOpen(false);
                          setProjMenuOpen(false);
                          onResetProject(p.id);
                        }}
                        className={`w-full text-left px-2 py-1 text-[11px] font-medium rounded-[3px] flex items-center justify-between gap-2 ${
                          idx === 0
                            ? 'bg-[#CE3B34] text-white hover:bg-[#B32F29]'
                            : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">{p.shortLabel}</span>
                        <span className={`font-mono-tech text-[10px] shrink-0 ${idx === 0 ? 'text-white/80' : 'text-slate-400'}`}>
                          {Math.round(p.sysClkHz / 1_000_000)}MHz
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setConfirmResetOpen(false)}
                      className="w-full text-center py-0.5 text-[11px] text-slate-500 hover:text-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <span className="h-4 w-[1px] bg-white/25 mx-0.5 shrink-0" />

        {/* Target Board Selector */}
        <div className="relative hidden md:block">
          <button
            type="button"
            onClick={() => {
              setBoardMenuOpen((v) => !v);
              setProjMenuOpen(false);
              setBuildMenuOpen(false);
            }}
            className="flex items-center gap-2 px-2.5 py-1 rounded-[4px] border border-white/25 bg-white/10 hover:bg-white/18 text-[12px] font-medium text-white transition-colors whitespace-nowrap"
          >
            <span>{currentBoard.label}</span>
            <ChevronDown className="w-3.5 h-3.5 text-white/80" />
          </button>

          {boardMenuOpen && (
            <div className="absolute left-0 top-[36px] w-[280px] bg-white border border-[#D8DCE3] rounded-[4px] shadow-lg py-1 z-50">
              <div className="px-3 py-1 text-[10.5px] font-semibold text-slate-400 uppercase tracking-wider">
                Target FPGA Platform
              </div>
              {TARGET_BOARDS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    onSelectBoard(b.id);
                    setBoardMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 text-[12px] hover:bg-slate-50 flex items-center justify-between ${
                    b.id === selectedBoardId ? 'bg-[#FEF2F2] text-[#C43E3E] font-medium' : 'text-slate-700'
                  }`}
                >
                  <div>
                    <div>{b.label}</div>
                    <div className="text-[10.5px] text-slate-400 font-mono-tech">{b.fpga}</div>
                  </div>
                  {b.id === selectedBoardId && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Center: Segmented Control (Design | Code) in SoC mode, SDK subpath cue in Firmware mode */}
      {workspaceMode === 'soc' ? (
        <div className="flex items-center bg-black/15 border border-white/15 rounded-[5px] p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onTabChange('design')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-[4px] text-[12px] font-medium transition-colors whitespace-nowrap ${
              activeTab === 'design'
                ? 'bg-white/22 text-white border border-white/25 shadow-xs'
                : 'text-white/80 hover:text-white border border-transparent'
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Design</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('code')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-[4px] text-[12px] font-medium transition-colors whitespace-nowrap ${
              activeTab === 'code'
                ? 'bg-white/22 text-white border border-white/25 shadow-xs'
                : 'text-white/80 hover:text-white border border-transparent'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Code</span>
          </button>
        </div>
      ) : (
        <div className="hidden lg:flex items-center gap-2 px-3 py-1 rounded-[4px] bg-black/15 border border-white/15 text-white/95 text-[12px] shrink-0">
          <TerminalSquare className="w-3.5 h-3.5 text-white/85" />
          <span className="font-medium">Firmware SDK</span>
          <span className="text-white/40">/</span>
          <span className="font-mono-tech text-[11.5px] text-white/85">firmware</span>
        </div>
      )}

      {/* Right: Mode Toggle + Split Build & Flash + Save + Settings */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Workspace Mode Toggle (placed directly to the left of Build & Flash group) */}
        <button
          type="button"
          onClick={onToggleWorkspaceMode}
          title={workspaceMode === 'soc' ? 'Switch to Firmware SDK view' : 'Return to SoC Design view'}
          className="flex items-center gap-1.5 px-2.5 py-1 h-[28px] rounded-[4px] border border-white/30 bg-white/12 hover:bg-white/22 text-white text-[12px] font-medium transition-colors whitespace-nowrap"
        >
          {workspaceMode === 'soc' ? (
            <>
              <TerminalSquare className="w-3.5 h-3.5" />
              <span>Firmware</span>
            </>
          ) : (
            <>
              <Layers className="w-3.5 h-3.5" />
              <span>SoC Design</span>
            </>
          )}
        </button>

        <div className="relative flex items-center">
          <button
            type="button"
            disabled={isBuilding}
            onClick={() =>
              workspaceMode === 'soc' ? onBuildAction('build_soc') : onFirmwareAction('build')
            }
            className="flex items-center gap-1.5 px-3 py-1 h-[28px] rounded-l-[4px] border border-white/30 bg-white/18 hover:bg-white/25 disabled:opacity-60 text-white text-[12px] font-medium transition-colors whitespace-nowrap"
          >
            <Zap className="w-3.5 h-3.5" />
            <span>
              {isBuilding
                ? 'Building...'
                : workspaceMode === 'soc'
                ? 'Build & Flash'
                : 'Build Firmware'}
            </span>
          </button>
          <button
            type="button"
            aria-label="Build options"
            onClick={() => {
              setBuildMenuOpen((v) => !v);
              setProjMenuOpen(false);
              setBoardMenuOpen(false);
            }}
            className="flex items-center justify-center w-[26px] h-[28px] rounded-r-[4px] border border-l-0 border-white/30 bg-white/18 hover:bg-white/25 text-white transition-colors"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {buildMenuOpen && (
            <div className="absolute right-0 top-[34px] w-[280px] bg-white border border-[#D8DCE3] rounded-[4px] shadow-xl py-1 z-50">
              {workspaceMode === 'soc' ? (
                <>
                  {buildCacheStatus && (
                    <div className="px-3 py-2 mb-1 border-b border-slate-100 bg-slate-50/70">
                      <div className="flex items-center justify-between text-[10.5px] font-mono-tech mb-1.5">
                        {(
                          [
                            ['RTL', buildCacheStatus.stages.rtl],
                            ['Synth', buildCacheStatus.stages.synthesis],
                            ['PnR', buildCacheStatus.stages.pnr],
                            ['.fs', buildCacheStatus.stages.bitstream],
                          ] as const
                        ).map(([label, state], idx) => {
                          const { text, Icon } = stageTone(state);
                          return (
                            <React.Fragment key={label}>
                              {idx > 0 && <span className="text-slate-300">→</span>}
                              <span
                                className={`flex items-center gap-0.5 font-medium ${text}`}
                                title={`${label}: ${state}`}
                              >
                                <Icon className="w-3 h-3 shrink-0" />
                                <span>{label}</span>
                              </span>
                            </React.Fragment>
                          );
                        })}
                      </div>
                      <div className="space-y-0.5 text-[10.5px] font-mono-tech leading-snug">
                        <div className="text-slate-600 truncate">
                          <span className="text-slate-400">Last:</span>{' '}
                          {buildCacheStatus.lastStage
                            ? `${formatLastStage(buildCacheStatus.lastStage)}${
                                buildCacheStatus.lastDurationSec !== null
                                  ? ` (${Math.round(buildCacheStatus.lastDurationSec)}s)`
                                  : ''
                              }`
                            : 'None yet'}
                        </div>
                        <div
                          className={`truncate ${
                            buildCacheStatus.nextStage === 'cached'
                              ? 'text-emerald-700'
                              : buildCacheStatus.nextStage === 'full'
                              ? 'text-slate-700'
                              : 'text-amber-700'
                          }`}
                        >
                          <span className="text-slate-400">Next:</span>{' '}
                          {formatNextHint(buildCacheStatus.nextStage)}
                        </div>
                        {buildCacheStatus.nextReason && (
                          <div className="text-[10px] text-slate-500 line-clamp-2 font-sans">
                            {buildCacheStatus.nextReason}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onBuildAction('build_soc');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Hammer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span className="truncate">Build SoC (Smart Cache)</span>
                    {buildCacheStatus && (
                      <span
                        className={`ml-auto text-[10.5px] font-mono-tech shrink-0 ${
                          buildCacheStatus.nextStage === 'cached'
                            ? 'text-emerald-700'
                            : buildCacheStatus.nextStage === 'full'
                            ? 'text-slate-500'
                            : 'text-amber-700'
                        }`}
                      >
                        {formatNextHint(buildCacheStatus.nextStage)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onBuildAction('build_soc', { forceRebuild: true });
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>Force Clean Rebuild</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onBuildAction('flash_jtag');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Cpu className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Flash via JTAG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onBuildAction('generate_script');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Generate Python Script</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onDownloadBitstream();
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C43E3E] shrink-0" />
                    <span>Download Bitstream (.fs)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onDownloadBundle();
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Package className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Download Build (.tar.gz)</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onFirmwareAction('build');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Hammer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Build Firmware (.elf/.bin)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onFirmwareAction('upload');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#C43E3E] shrink-0" />
                    <span>Upload via UART (litex_term)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onFirmwareAction('sync');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Sync SoC Headers (csr.h)</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onFirmwareAction('download_bin');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C43E3E] shrink-0" />
                    <span>Download firmware.bin</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setBuildMenuOpen(false);
                      onFirmwareAction('download_elf');
                    }}
                    className="w-full text-left px-3 py-2 text-[12.5px] text-slate-800 hover:bg-slate-50 flex items-center gap-2.5"
                  >
                    <Package className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                    <span>Download firmware.elf</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          className="flex items-center gap-1.5 px-2.5 py-1 h-[28px] rounded-[4px] border border-white/25 bg-white/10 hover:bg-white/20 text-white text-[12px] font-medium transition-colors whitespace-nowrap"
        >
          {justSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
          <span>{justSaved ? 'Saved' : isSaving ? 'Saving...' : 'Save'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenVersions}
          title={
            workspaceMode === 'firmware'
              ? 'Save or load Firmware versions'
              : 'Save or load SoC Design versions'
          }
          className="flex items-center gap-1.5 px-2.5 py-1 h-[28px] rounded-[4px] border border-white/25 bg-white/10 hover:bg-white/20 text-white text-[12px] font-medium transition-colors whitespace-nowrap"
        >
          <History className="w-3.5 h-3.5" />
          <span>Versions</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center gap-1.5 px-2.5 py-1 h-[28px] rounded-[4px] border border-white/25 bg-white/10 hover:bg-white/20 text-white text-[12px] font-medium transition-colors whitespace-nowrap"
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Settings</span>
        </button>
      </div>
    </header>
  );
};
