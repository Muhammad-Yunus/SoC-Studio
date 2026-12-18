import React, { useState, useRef } from 'react';
import {
  Activity,
  Cpu,
  Globe,
  ListTree,
  Minus,
  MousePointer,
  Plus,
  Search,
  Trash2,
  CircleDot,
} from 'lucide-react';
import { renderCatalogIcon } from './BlockLibrarySidebar.tsx';
import { BLOCK_CATALOG } from '../lib/defaultProject.ts';
import type {
  HeaderColor,
  LibraryCatalogItem,
  PinMapping,
  SchematicBlock,
  SchematicNet,
} from '../types/soc.ts';

export type CanvasToolMode = 'select' | 'wire' | 'probe' | 'bus';

interface SchematicCanvasProps {
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
  selectedBlockId: string | null;
  highlightedPinId: string | null;
  toolMode: CanvasToolMode;
  onToolModeChange: (mode: CanvasToolMode) => void;
  onSelectBlock: (blockId: string | null) => void;
  onMoveBlock: (blockId: string, x: number, y: number) => void;
  onDeleteBlock: (blockId: string) => void;
  onDropLibraryBlock: (item: LibraryCatalogItem, x: number, y: number) => void;
  onAddNet: (fromBlockId: string, fromPortId: string, toBlockId: string, toPortId: string) => void;
  onProbeInspect: (message: string) => void;
  onSelectPin: (pin: PinMapping) => void;
}

const HEADER_STYLES: Record<
  HeaderColor,
  { border: string; headerBg: string; headerBorder: string; titleText: string }
> = {
  yellow: {
    border: 'border-[#D9A738]',
    headerBg: 'bg-[#FEF3C7]',
    headerBorder: 'border-b-[#E7BE5A]',
    titleText: 'text-[#784A0A]',
  },
  blue: {
    border: 'border-[#4B8BF4]',
    headerBg: 'bg-[#DBEAFE]',
    headerBorder: 'border-b-[#93C5FD]',
    titleText: 'text-[#1E3A8A]',
  },
  purple: {
    border: 'border-[#9B6EF3]',
    headerBg: 'bg-[#EDE9FE]',
    headerBorder: 'border-b-[#C4B5FD]',
    titleText: 'text-[#4C1D95]',
  },
  green: {
    border: 'border-[#34B57A]',
    headerBg: 'bg-[#D1FAE5]',
    headerBorder: 'border-b-[#6EE7B7]',
    titleText: 'text-[#065F46]',
  },
  orange: {
    border: 'border-[#EA8C3A]',
    headerBg: 'bg-[#FFEDD5]',
    headerBorder: 'border-b-[#FDBA74]',
    titleText: 'text-[#7C2D12]',
  },
};

const BUS_Y = 272;
const BUS_START_X = 64;
const BUS_END_X = 992;

function getPortPosition(block: SchematicBlock, portId: string): { x: number; y: number } {
  const portIndex = block.ports.findIndex((p) => p.id === portId);
  const port = block.ports[portIndex];
  if (!port) {
    return { x: block.x + block.width / 2, y: block.y + block.height / 2 };
  }
  if (port.side === 'bottom') {
    return { x: block.x + block.width / 2, y: block.y + block.height };
  }
  if (port.side === 'top') {
    return { x: block.x + block.width / 2, y: block.y };
  }
  const sameSidePorts = block.ports.filter((p) => p.side === port.side);
  const idxOnSide = Math.max(0, sameSidePorts.findIndex((p) => p.id === portId));
  const bodyTop = block.y + 34;
  const availableH = Math.max(40, block.height - 42);
  const spacing = availableH / (sameSidePorts.length + 1);
  const py = Math.round(bodyTop + spacing * (idxOnSide + 1));

  if (port.side === 'left') {
    return { x: block.x, y: py };
  }
  return { x: block.x + block.width, y: py };
}

export const SchematicCanvas: React.FC<SchematicCanvasProps> = ({
  blocks,
  nets,
  pinMappings,
  selectedBlockId,
  highlightedPinId,
  toolMode,
  onToolModeChange,
  onSelectBlock,
  onMoveBlock,
  onDeleteBlock,
  onDropLibraryBlock,
  onAddNet,
  onProbeInspect,
  onSelectPin,
}) => {
  const [zoom, setZoom] = useState(100);
  const [quickSearch, setQuickSearch] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [wireSource, setWireSource] = useState<{ blockId: string; portId: string } | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const scale = zoom / 100;
  const normalizedSearch = quickSearch.trim().toLowerCase();

  const handleMouseDownBlock = (e: React.MouseEvent, block: SchematicBlock) => {
    e.stopPropagation();
    onSelectBlock(block.id);

    if (toolMode === 'probe') {
      const addr = block.properties['Base Address'] ?? 'N/A';
      onProbeInspect(
        `[PROBE] ${block.instanceName} (${block.title}) | Base: ${addr} | Ports: ${block.ports.map((p) => p.name).join(', ')}`,
      );
      return;
    }

    if (toolMode !== 'select') return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mouseX = (e.clientX - rect.left + (viewportRef.current?.scrollLeft ?? 0)) / scale;
    const mouseY = (e.clientY - rect.top + (viewportRef.current?.scrollTop ?? 0)) / scale;
    setDraggingId(block.id);
    setDragOffset({ dx: mouseX - block.x, dy: mouseY - block.y });
  };

  const handleMouseMoveCanvas = (e: React.MouseEvent) => {
    if (!draggingId) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mouseX = (e.clientX - rect.left + (viewportRef.current?.scrollLeft ?? 0)) / scale;
    const mouseY = (e.clientY - rect.top + (viewportRef.current?.scrollTop ?? 0)) / scale;
    const snappedX = Math.max(16, Math.round((mouseX - dragOffset.dx) / 16) * 16);
    const snappedY = Math.max(56, Math.round((mouseY - dragOffset.dy) / 16) * 16);
    onMoveBlock(draggingId, snappedX, snappedY);
  };

  const handleMouseUpCanvas = () => {
    setDraggingId(null);
  };

  const handleDropFromLibrary = (e: React.DragEvent) => {
    e.preventDefault();
    const blockType = e.dataTransfer.getData('application/x-litex-block');
    const item = BLOCK_CATALOG.find((c) => c.blockType === blockType);
    if (!item || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const dropX = Math.max(
      32,
      Math.round(((e.clientX - rect.left + viewportRef.current.scrollLeft) / scale - item.defaultWidth / 2) / 16) * 16,
    );
    const dropY = Math.max(
      64,
      Math.round(((e.clientY - rect.top + viewportRef.current.scrollTop) / scale - 24) / 16) * 16,
    );
    onDropLibraryBlock(item, dropX, dropY);
  };

  const handlePortClick = (e: React.MouseEvent, block: SchematicBlock, portId: string) => {
    e.stopPropagation();
    if (toolMode === 'wire') {
      if (!wireSource) {
        setWireSource({ blockId: block.id, portId });
        onProbeInspect(`[WIRE] Source selected: ${block.instanceName}.${portId}. Click destination port...`);
      } else if (wireSource.blockId !== block.id) {
        onAddNet(wireSource.blockId, wireSource.portId, block.id, portId);
        setWireSource(null);
      } else {
        setWireSource(null);
      }
    } else if (toolMode === 'probe') {
      onProbeInspect(`[PROBE] Port ${block.instanceName}.${portId} active on Wishbone domain`);
    }
  };

  // Compute off-chip pin tag positions for right-hand peripheral outputs
  const renderPinTagsForBlock = (block: SchematicBlock) => {
    const blockPins = pinMappings.filter((p) => p.blockId === block.id);
    if (blockPins.length === 0) return null;

    // Group pins cleanly to the right/below of the block
    return blockPins.map((pin, idx) => {
      const matchedPort =
        block.ports.find((pt) => pt.name === pin.signalName || pt.pinRef === pin.pinLabel) ??
        block.ports.find((pt) => pt.kind === 'io');
      const portPos = matchedPort
        ? getPortPosition(block, matchedPort.id)
        : { x: block.x + block.width, y: block.y + block.height - 24 };

      // Offset orthogonal fanout cleanly
      const tagX = portPos.x + 28;
      const tagY = portPos.y + 44 + idx * 34;
      const elbowX = portPos.x + 14 + idx * 6;
      const isHighlighted = highlightedPinId === pin.id;

      return (
        <g
          key={pin.id}
          className="cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            onSelectPin(pin);
          }}
        >
          {/* Orthogonal wire from port to off-chip pin */}
          <polyline
            points={`${portPos.x},${portPos.y} ${elbowX},${portPos.y} ${elbowX},${tagY} ${tagX},${tagY}`}
            fill="none"
            stroke={isHighlighted ? '#CE3B34' : '#334155'}
            strokeWidth={isHighlighted ? 1.8 : 1.2}
          />
          {/* PSoC-style triangular off-chip pin arrow */}
          <polygon
            points={`${tagX},${tagY - 4} ${tagX + 8},${tagY} ${tagX},${tagY + 4}`}
            fill={isHighlighted ? '#CE3B34' : '#FFFFFF'}
            stroke={isHighlighted ? '#CE3B34' : '#334155'}
            strokeWidth="1.2"
          />
          <text
            x={tagX + 12}
            y={tagY - 1}
            className="text-[10.5px] font-semibold fill-slate-800"
            style={{ fontFamily: 'var(--font-sans)' }}
          >
            {pin.pinLabel}
          </text>
          <text
            x={tagX + 12}
            y={tagY + 10}
            className="text-[9.5px] fill-slate-500 font-mono-tech"
          >
            [{pin.gpioName}]
          </text>
        </g>
      );
    });
  };

  return (
    <div
      className="relative flex-1 h-full overflow-hidden flex flex-col select-none"
      onClick={() => {
        onSelectBlock(null);
        setWireSource(null);
      }}
    >
      {/* Top-Left Floating Canvas Toolbar */}
      <div
        className="absolute top-3 left-3 z-20 flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-white border border-[#D8DCE3] rounded-[4px] shadow-xs flex items-center p-0.5 gap-0.5">
          {(
            [
              { id: 'select', label: 'Select', icon: MousePointer },
              { id: 'wire', label: 'Wire', icon: Minus },
              { id: 'probe', label: 'Probe', icon: CircleDot },
              { id: 'bus', label: 'Bus', icon: ListTree },
            ] as const
          ).map((tool) => {
            const Icon = tool.icon;
            const active = toolMode === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => {
                  onToolModeChange(tool.id);
                  setWireSource(null);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#FEF2F2] text-[#C43E3E] border border-[#F5C2C2]'
                    : 'text-slate-600 hover:bg-slate-50 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.label}</span>
              </button>
            );
          })}
        </div>

        {/* Quick Search Blocks */}
        <div className="relative flex items-center bg-white border border-[#D8DCE3] rounded-[4px] shadow-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            placeholder="Quick search blocks..."
            className="h-[30px] w-[185px] pl-7 pr-2 text-[12px] bg-transparent text-slate-800 placeholder:text-slate-400 focus:outline-none"
          />
        </div>

        {wireSource && (
          <div className="px-2.5 py-1 bg-[#FEF2F2] border border-[#F5C2C2] text-[#C43E3E] text-[11.5px] font-medium rounded-[4px]">
            Wiring from {wireSource.portId} — click target port
          </div>
        )}
      </div>

      {/* Scrollable / Zoomable 16px Orthogonal Dotted Grid Viewport */}
      <div
        ref={viewportRef}
        onMouseMove={handleMouseMoveCanvas}
        onMouseUp={handleMouseUpCanvas}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropFromLibrary}
        className="flex-1 overflow-auto schematic-grid-bg relative"
      >
        <div
          className="relative min-w-[1120px] min-h-[620px]"
          style={{
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            width: 1120,
            height: 620,
          }}
        >
          {/* SVG Layer: Wishbone Crossbar, Orthogonal Nets, Clock/IRQ Wires & Off-Chip Pin Tags */}
          <svg
            width="1120"
            height="620"
            className="absolute inset-0 pointer-events-auto"
          >
            {/* CRG / PLL subtle clock/reset routes to CPU */}
            {(() => {
              const crg = blocks.find((b) => b.blockType === 'crg_pll');
              const cpu = blocks.find((b) => b.blockType === 'picorv32' || b.blockType === 'vexriscv');
              if (!crg || !cpu) return null;
              const pOsc = getPortPosition(crg, 'osc_27m');
              const pClk = getPortPosition(crg, 'sys_clk');
              const pRst = getPortPosition(crg, 'sys_rst');
              return (
                <g>
                  {/* External 27MHz oscillator stub */}
                  <line x1={pOsc.x - 16} y1={pOsc.y} x2={pOsc.x} y2={pOsc.y} stroke="#D97706" strokeWidth="1.2" />
                  <polygon
                    points={`${pOsc.x - 6},${pOsc.y - 3} ${pOsc.x},${pOsc.y} ${pOsc.x - 6},${pOsc.y + 3}`}
                    fill="#D97706"
                  />
                  {/* sys_clk & sys_rst arrows to CPU */}
                  <polyline
                    points={`${pClk.x},${pClk.y} ${pClk.x + 20},${pClk.y} ${pClk.x + 20},${cpu.y + 52} ${cpu.x},${cpu.y + 52}`}
                    fill="none"
                    stroke="#64748B"
                    strokeWidth="1.1"
                    strokeDasharray="3 2"
                  />
                  <polyline
                    points={`${pRst.x},${pRst.y} ${pRst.x + 14},${pRst.y} ${pRst.x + 14},${cpu.y + 72} ${cpu.x},${cpu.y + 72}`}
                    fill="none"
                    stroke="#64748B"
                    strokeWidth="1.1"
                    strokeDasharray="3 2"
                  />
                </g>
              );
            })()}

            {/* Central Horizontal Thick Wishbone Interconnect Bus */}
            <line
              x1={BUS_START_X}
              y1={BUS_Y}
              x2={BUS_END_X}
              y2={BUS_Y}
              stroke="#1E3A5F"
              strokeWidth="4.5"
              strokeLinecap="square"
            />

            {/* Bus Drops & Orthogonal Nets */}
            {nets.map((net) => {
              const fromBus = net.fromBlockId === 'bus_wishbone';
              const toBus = net.toBlockId === 'bus_wishbone';

              if (fromBus || toBus) {
                const blk = blocks.find((b) =>
                  b.id === (fromBus ? net.toBlockId : net.fromBlockId),
                );
                if (!blk) return null;
                const portId = fromBus ? net.toPortId : net.fromPortId;
                const p = getPortPosition(blk, portId);
                const port = blk.ports.find((pt) => pt.id === portId);

                if (port?.side === 'bottom') {
                  return (
                    <g key={net.id}>
                      <line
                        x1={p.x}
                        y1={p.y}
                        x2={p.x}
                        y2={BUS_Y}
                        stroke="#1E3A5F"
                        strokeWidth="2.8"
                      />
                      <rect x={p.x - 4} y={p.y - 4} width="8" height="8" fill="#1E3A5F" />
                    </g>
                  );
                }

                if (port?.side === 'right') {
                  const dropX = p.x + 18;
                  return (
                    <g key={net.id}>
                      <polyline
                        points={`${p.x},${p.y} ${dropX},${p.y} ${dropX},${BUS_Y}`}
                        fill="none"
                        stroke="#1E3A5F"
                        strokeWidth="2.8"
                      />
                      <rect x={p.x - 4} y={p.y - 4} width="8" height="8" fill="#1E3A5F" />
                    </g>
                  );
                }

                // Default left-side wb_slave orthogonal tap down from bus
                const tapX = p.x - 18;
                return (
                  <g key={net.id}>
                    <polyline
                      points={`${tapX},${BUS_Y} ${tapX},${p.y} ${p.x},${p.y}`}
                      fill="none"
                      stroke="#1E3A5F"
                      strokeWidth="2.8"
                    />
                    <rect x={p.x - 4} y={p.y - 4} width="8" height="8" fill="#1E3A5F" />
                  </g>
                );
              }

              // Point-to-point Signal / IRQ orthogonal routing
              const fromBlk = blocks.find((b) => b.id === net.fromBlockId);
              const toBlk = blocks.find((b) => b.id === net.toBlockId);
              if (!fromBlk || !toBlk) return null;
              const p1 = getPortPosition(fromBlk, net.fromPortId);
              const p2 = getPortPosition(toBlk, net.toPortId);

              // Route cleanly around blocks (IRQ lines go right slightly, then up/left into CPU)
              const isIrq = net.netType === 'irq';
              const routeX = isIrq ? p1.x + 16 : Math.round((p1.x + p2.x) / 2);
              const cpuLeftEntry = isIrq && toBlk.y < fromBlk.y;
              const points = cpuLeftEntry
                ? `${p1.x},${p1.y} ${routeX},${p1.y} ${routeX},${p2.y} ${toBlk.x},${p2.y}`
                : `${p1.x},${p1.y} ${routeX},${p1.y} ${routeX},${p2.y} ${p2.x},${p2.y}`;

              return (
                <g key={net.id}>
                  <polyline
                    points={points}
                    fill="none"
                    stroke={isIrq ? '#2563EB' : '#475569'}
                    strokeWidth="1.25"
                  />
                  <circle cx={p1.x} cy={p1.y} r="3" fill="#FFFFFF" stroke="#2563EB" strokeWidth="1.2" />
                </g>
              );
            })}

            {/* Off-Chip Physical Pin Tags */}
            {blocks.map((blk) => renderPinTagsForBlock(blk))}
          </svg>

          {/* Wishbone Bus Label Pill-Free Rectangular Tag */}
          <div
            className="absolute bg-white border border-[#CBD5E1] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E293B] tracking-tight shadow-2xs pointer-events-none"
            style={{
              left: 392,
              top: BUS_Y - 12,
              borderRadius: '2px',
            }}
          >
            ==== LiteX Wishbone Interconnect (Crossbar) ====
          </div>

          {/* PSoC Creator-Style Schematic Blocks (Strict border-radius: 0px, single clean thin border) */}
          {blocks.map((block) => {
            const style = HEADER_STYLES[block.headerColor];
            const isSelected = block.id === selectedBlockId;
            const isMatch =
              normalizedSearch.length > 0 &&
              (block.title.toLowerCase().includes(normalizedSearch) ||
                block.instanceName.toLowerCase().includes(normalizedSearch) ||
                block.blockType.toLowerCase().includes(normalizedSearch));
            const dimmed = normalizedSearch.length > 0 && !isMatch;

            return (
              <div
                key={block.id}
                onMouseDown={(e) => handleMouseDownBlock(e, block)}
                style={{
                  left: block.x,
                  top: block.y,
                  width: block.width,
                  height: block.height,
                  borderRadius: '0px',
                }}
                className={`absolute bg-white border ${
                  isSelected ? 'border-[#C43E3E]' : style.border
                } flex flex-col cursor-move transition-opacity ${
                  dimmed ? 'opacity-35' : 'opacity-100'
                }`}
              >
                {/* Block Colored Header Bar with Icon directly left of Title */}
                <div
                  className={`h-[26px] px-2 border-b ${style.headerBg} ${style.headerBorder} flex items-center justify-between shrink-0`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="shrink-0">
                      {renderCatalogIcon(block.blockType, 'w-3.5 h-3.5')}
                    </span>
                    <span className={`text-[11.5px] font-semibold truncate ${style.titleText}`}>
                      {block.title}
                    </span>
                  </div>

                  {isSelected &&
                    block.blockType !== 'picorv32' &&
                    block.blockType !== 'vexriscv' &&
                    block.blockType !== 'crg_pll' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteBlock(block.id);
                        }}
                        title="Remove block"
                        className="p-0.5 text-slate-500 hover:text-[#C43E3E]"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                </div>

                {/* Block Interior */}
                <div className="flex-1 relative px-2 py-1.5 flex flex-col items-center text-center overflow-hidden">
                  <div className="text-[11px] font-medium text-slate-800 leading-tight truncate max-w-full">
                    {block.instanceName}
                  </div>
                  {block.subtitle && (
                    <div className="text-[9.5px] text-slate-500 font-mono-tech mt-0.5 truncate max-w-full">
                      {block.subtitle}
                    </div>
                  )}

                  {block.bodyLines && block.bodyLines.length > 0 && (
                    <div className="mt-1.5 space-y-0.5 text-[9.5px] text-slate-600 leading-snug w-full">
                      {block.bodyLines.map((line, i) => (
                        <div key={i} className="truncate">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}

                  {block.badgeText && (
                    <div className="mt-auto mb-1 inline-flex items-center gap-1 px-2 py-0.5 bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[10px] font-medium">
                      <Globe className="w-2.5 h-2.5" />
                      <span>{block.badgeText}</span>
                    </div>
                  )}

                  {/* Ports rendered inside edges */}
                  {block.ports.map((port) => {
                    const sameSide = block.ports.filter((p) => p.side === port.side);
                    const idx = sameSide.findIndex((p) => p.id === port.id);
                    const bodyTop = 8;
                    const avail = Math.max(36, block.height - 42);
                    const topOffset = Math.round(bodyTop + (avail / (sameSide.length + 1)) * (idx + 1) - 7);

                    if (port.side === 'bottom') {
                      return (
                        <button
                          key={port.id}
                          type="button"
                          onClick={(e) => handlePortClick(e, block, port.id)}
                          className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[9.5px] font-mono-tech text-slate-700 hover:text-[#C43E3E]"
                        >
                          {port.name}
                        </button>
                      );
                    }

                    if (port.side === 'left') {
                      return (
                        <button
                          key={port.id}
                          type="button"
                          onClick={(e) => handlePortClick(e, block, port.id)}
                          style={{ top: topOffset }}
                          className="absolute left-1.5 text-[9.5px] font-mono-tech text-slate-700 hover:text-[#C43E3E] flex items-center gap-1"
                        >
                          <span>{port.name}</span>
                        </button>
                      );
                    }

                    return (
                      <button
                        key={port.id}
                        type="button"
                        onClick={(e) => handlePortClick(e, block, port.id)}
                        style={{ top: topOffset }}
                        className="absolute right-1.5 text-[9.5px] font-mono-tech text-slate-700 hover:text-[#C43E3E] flex items-center gap-1"
                      >
                        <span>{port.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom-Left Floating Zoom Controls (+, -, 100%) */}
      <div
        className="absolute bottom-3 left-3 z-20 bg-white border border-[#D8DCE3] rounded-[4px] shadow-xs flex flex-col items-center w-[36px] py-0.5"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(150, z + 10))}
          title="Zoom In"
          className="w-full h-[26px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <div className="w-5 border-t border-slate-100" />
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(60, z - 10))}
          title="Zoom Out"
          className="w-full h-[26px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <div className="w-5 border-t border-slate-100" />
        <button
          type="button"
          onClick={() => setZoom(100)}
          title="Reset Zoom to 100%"
          className="w-full h-[24px] flex items-center justify-center text-[10.5px] font-mono-tech text-slate-600 hover:bg-slate-50"
        >
          {zoom}%
        </button>
      </div>
    </div>
  );
};
