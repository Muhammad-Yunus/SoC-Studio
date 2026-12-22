import React, { useMemo, useState } from 'react';
import {
  Braces,
  ChevronDown,
  ChevronRight,
  Cpu,
  Hash,
  RefreshCw,
  Search,
  Upload,
  Variable,
} from 'lucide-react';
import { extractOutlineSymbols, type OutlineKind } from '../lib/cAnalyzer.ts';
import type { FirmwareFile, FirmwareMemoryUsage, SerialPortInfo } from '../types/soc.ts';

interface FirmwareOutlineSidebarProps {
  activeFile: FirmwareFile | undefined;
  cpuLabel: string;
  sysClkMHz: number;
  sramSizeBytes: number;
  sramBaseHex?: string;
  memoryUsage: FirmwareMemoryUsage | null;
  serialPorts: string[];
  portDetails?: SerialPortInfo[];
  isScanningPorts?: boolean;
  portsChecked?: boolean;
  selectedPort: string;
  selectedBaud: number;
  binExists: boolean;
  isUploading: boolean;
  onSelectPort: (port: string) => void;
  onSelectBaud: (baud: number) => void;
  onRefreshPorts: () => void;
  onUploadFirmware: () => void;
  onJumpToLine: (path: string, line: number) => void;
}

export const FirmwareOutlineSidebar: React.FC<FirmwareOutlineSidebarProps> = ({
  activeFile,
  cpuLabel,
  sysClkMHz,
  sramSizeBytes,
  sramBaseHex = '0x01000000',
  memoryUsage,
  serialPorts,
  portDetails = [],
  isScanningPorts = false,
  portsChecked = false,
  selectedPort,
  selectedBaud,
  binExists,
  isUploading,
  onSelectPort,
  onSelectBaud,
  onRefreshPorts,
  onUploadFirmware,
  onJumpToLine,
}) => {
  const [filterText, setFilterText] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | OutlineKind>('all');
  const [sdkInfoOpen, setSdkInfoOpen] = useState(true);

  const symbols = useMemo(() => {
    if (!activeFile) return [];
    return extractOutlineSymbols(activeFile.content, activeFile.language);
  }, [activeFile]);

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return symbols.filter((s) => {
      if (kindFilter !== 'all' && s.kind !== kindFilter) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.detail.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [symbols, filterText, kindFilter]);

  const macroCount = symbols.filter((s) => s.kind === 'macro').length;
  const fnCount = symbols.filter((s) => s.kind === 'function').length;
  const varCount = symbols.filter((s) => s.kind === 'variable').length;

  const sramUsed = memoryUsage?.totalUsed ?? 0;
  const sramCap = memoryUsage?.sramSize ?? sramSizeBytes;
  const sramPct = Math.min(100, Math.round((sramUsed / Math.max(1, sramCap)) * 100));

  const renderSymbolIcon = (kind: OutlineKind) => {
    if (kind === 'macro') return <Hash className="w-3.5 h-3.5 text-[#7C3AED] shrink-0" />;
    if (kind === 'function') return <Braces className="w-3.5 h-3.5 text-[#0F766E] shrink-0" />;
    return <Variable className="w-3.5 h-3.5 text-[#D97706] shrink-0" />;
  };

  return (
    <aside className="w-[276px] bg-white border-l border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Outline Header */}
      <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#ECEEF2] shrink-0">
        <span className="text-[12.5px] font-semibold text-slate-800">Outline</span>
        <span className="px-1.5 py-0.5 text-[10.5px] font-medium bg-[#FEF2F2] text-[#C43E3E] border border-[#F5C2C2] rounded-[3px] tabular-nums">
          {symbols.length} symbols
        </span>
      </div>

      {/* Filter Search + Category Tabs */}
      <div className="px-2.5 py-2 border-b border-[#ECEEF2] space-y-1.5 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter functions, macros, vars..."
            className="w-full h-[26px] pl-7 pr-2 text-[11px] bg-[#FAFAFC] border border-[#E2E4E8] rounded-[3px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#CE3B34]"
          />
        </div>
        <div className="grid grid-cols-4 border border-[#E2E4E8] rounded-[3px] overflow-hidden text-[10.5px]">
          {(
            [
              { id: 'all', label: `All (${symbols.length})` },
              { id: 'function', label: `fn (${fnCount})` },
              { id: 'macro', label: `# (${macroCount})` },
              { id: 'variable', label: `var (${varCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setKindFilter(tab.id)}
              className={`py-1 text-center font-mono-tech transition-colors ${
                kindFilter === tab.id
                  ? 'bg-[#FEF2F2] text-[#C43E3E] font-semibold'
                  : 'bg-white text-slate-500 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Symbol List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#F3F4F6] min-h-0">
        {filtered.length === 0 ? (
          <div className="px-3 py-6 text-center text-[11.5px] text-slate-400">
            No matching symbols in {activeFile ? activeFile.path.split('/').pop() : 'file'}.
          </div>
        ) : (
          filtered.map((sym) => (
            <button
              key={sym.id}
              type="button"
              onClick={() => activeFile && onJumpToLine(activeFile.path, sym.line)}
              className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-[#FEF2F2]/70 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                {renderSymbolIcon(sym.kind)}
                <div className="min-w-0">
                  <div className="font-mono-tech text-[11.5px] font-medium text-slate-800 truncate">
                    {sym.name}
                  </div>
                  <div className="font-mono-tech text-[10px] text-slate-400 truncate">
                    {sym.detail}
                  </div>
                </div>
              </div>
              <span className="font-mono-tech text-[10px] text-slate-400 tabular-nums shrink-0">
                :{sym.line}
              </span>
            </button>
          ))
        )}
      </div>

      {/* Bottom Collapsible Target SDK & UART Upload Section */}
      <div className="border-t border-[#E2E4E8] shrink-0">
        <button
          type="button"
          onClick={() => setSdkInfoOpen((v) => !v)}
          className="w-full h-[32px] px-3 flex items-center justify-between bg-[#FAFAFC] border-b border-[#ECEEF2] text-[12px] font-semibold text-slate-800"
        >
          <span className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-[#CE3B34]" />
            <span>Target SDK &amp; UART</span>
          </span>
          {sdkInfoOpen ? <ChevronDown className="w-3.5 h-3.5 text-slate-500" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-500" />}
        </button>

        {sdkInfoOpen && (
          <div className="p-3 space-y-2.5 text-[11px] bg-white">
            <div className="flex items-center justify-between font-mono-tech text-slate-600">
              <span>{cpuLabel}</span>
              <span>{sysClkMHz} MHz</span>
            </div>

            {/* SRAM Usage Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10.5px]">
                <span className="text-slate-500 font-medium">SRAM ({sramBaseHex})</span>
                <span className="font-mono-tech text-slate-700 tabular-nums">
                  {memoryUsage ? `${sramUsed} / ${sramCap} B (${sramPct}%)` : `${Math.round(sramCap / 1024)} KiB`}
                </span>
              </div>
              <div className="h-[5px] w-full bg-slate-100 rounded-[2px] overflow-hidden border border-slate-200">
                <div
                  className={`h-full transition-all ${sramPct > 90 ? 'bg-red-500' : 'bg-[#CE3B34]'}`}
                  style={{ width: `${memoryUsage ? sramPct : 0}%` }}
                />
              </div>
              {memoryUsage && (
                <div className="font-mono-tech text-[10px] text-slate-400">
                  .text {memoryUsage.text}B · .data {memoryUsage.data}B · .bss {memoryUsage.bss}B
                </div>
              )}
            </div>

            {/* UART Serial Port Upload Controls */}
            {(() => {
              const detailMap = new Map(portDetails.map((d) => [d.port.toUpperCase(), d]));
              const selectedMatch = serialPorts.find((p) =>
                /^COM\d+$/i.test(p)
                  ? p.toUpperCase() === selectedPort.trim().toUpperCase()
                  : p === selectedPort.trim(),
              );
              const hasValidPort = Boolean(selectedMatch);
              const selectedInfo = selectedMatch ? detailMap.get(selectedMatch.toUpperCase()) : undefined;
              const formatPortOption = (p: string) => {
                const info = detailMap.get(p.toUpperCase());
                if (!info?.description) return p;
                const desc =
                  info.description.length > 26
                    ? `${info.description.slice(0, 25)}…`
                    : info.description;
                return `${p} — ${desc}`;
              };
              return (
                <div className="space-y-1.5 pt-1 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="fw-serial-port-select"
                      className="text-[10.5px] font-medium text-slate-600 flex items-center gap-1.5"
                    >
                      <span>Serial Port (litex_term)</span>
                      {serialPorts.length > 1 && (
                        <span className="text-[9.5px] font-mono-tech text-slate-500">
                          {serialPorts.length} found
                        </span>
                      )}
                    </label>
                    <button
                      type="button"
                      disabled={isScanningPorts || isUploading}
                      onClick={onRefreshPorts}
                      title="Scan connected COM / ttyUSB ports"
                      className="text-[10px] text-slate-500 hover:text-slate-800 disabled:opacity-50 flex items-center gap-0.5"
                    >
                      <RefreshCw className={`w-2.5 h-2.5 ${isScanningPorts ? 'animate-spin' : ''}`} />
                      <span>{isScanningPorts ? 'Scanning' : 'Scan'}</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      id="fw-serial-port-select"
                      value={selectedMatch ?? ''}
                      disabled={isScanningPorts || serialPorts.length === 0}
                      onChange={(e) => onSelectPort(e.target.value)}
                      title={
                        selectedInfo?.description
                          ? `${selectedInfo.port} — ${selectedInfo.description}`
                          : selectedMatch || 'No connected serial port detected'
                      }
                      className="flex-1 min-w-0 h-[26px] px-1.5 font-mono-tech text-[11px] bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:border-[#CE3B34]"
                    >
                      {serialPorts.length === 0 ? (
                        <option value="">
                          {isScanningPorts ? 'Scanning ports...' : 'No connected port'}
                        </option>
                      ) : (
                        serialPorts.map((p) => (
                          <option key={p} value={p}>
                            {formatPortOption(p)}
                          </option>
                        ))
                      )}
                    </select>
                    <select
                      value={selectedBaud}
                      onChange={(e) => onSelectBaud(Number(e.target.value))}
                      className="w-[74px] h-[26px] px-1 font-mono-tech text-[11px] bg-white border border-[#D8DCE3] rounded-[3px] focus:outline-none focus:border-[#CE3B34]"
                    >
                      <option value={115200}>115200</option>
                      <option value={57600}>57600</option>
                      <option value={38400}>38400</option>
                      <option value={9600}>9600</option>
                    </select>
                  </div>
                  {selectedInfo?.description && (
                    <div
                      className="text-[10px] text-slate-500 truncate font-mono-tech"
                      title={selectedInfo.description}
                    >
                      {selectedInfo.description}
                    </div>
                  )}
                  <button
                    type="button"
                    disabled={isUploading || isScanningPorts || !binExists || !hasValidPort}
                    onClick={onUploadFirmware}
                    className="w-full h-[28px] flex items-center justify-center gap-1.5 rounded-[4px] bg-[#CE3B34] hover:bg-[#B32F29] disabled:opacity-50 text-white text-[11.5px] font-medium transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isUploading ? 'Uploading...' : 'Upload via UART'}</span>
                  </button>
                  {portsChecked && !isScanningPorts && serialPorts.length === 0 && (
                    <div className="text-[10px] text-amber-600">
                      No connected COM port found. Connect the board and click Scan.
                    </div>
                  )}
                  {!binExists && (
                    <div className="text-[10px] text-slate-400">
                      Run Build Firmware first to generate firmware.bin.
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </aside>
  );
};
