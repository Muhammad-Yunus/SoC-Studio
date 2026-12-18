import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Globe,
  ListTree,
  Maximize2,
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

const CANVAS_WIDTH = 1120;
const CANVAS_HEIGHT = 640;
const BUS_Y = 276;
const BUS_START_X = 64;
const BUS_END_X = 1004;

function getPortYOffsetInBody(block: SchematicBlock, portId: string): number {
  const port = block.ports.find((p) => p.id === portId);
  if (!port) return 40;
  const sameSide = block.ports.filter((p) => p.side === port.side);
  const idx = Math.max(0, sameSide.findIndex((p) => p.id === portId));
  // Reserve top of body for instanceName/subtitle, bottom for badgeText if present
  const bodyStart = block.subtitle ? 40 : 28;
  const bodyEndReserve = block.badgeText ? 30 : 10;
  const avail = Math.max(28, block.height - 26 - bodyStart - bodyEndReserve);
  if (sameSide.length === 1) {
    return Math.round(bodyStart + avail / 2);
  }
  return Math.round(bodyStart + (avail / (sameSide.length - 1)) * idx);
}

function getPortPosition(block: SchematicBlock, portId: string): { x: number; y: number } {
  const port = block.ports.find((p) => p.id === portId);
  if (!port) {
    return { x: block.x + block.width / 2, y: block.y + block.height / 2 };
  }
  if (port.side === 'bottom') {
    return { x: block.x + block.width / 2, y: block.y + block.height };
  }
  if (port.side === 'top') {
    return { x: block.x + block.width / 2, y: block.y };
  }
  const py = block.y + 26 + getPortYOffsetInBody(block, portId);
  return {
    x: port.side === 'left' ? block.x : block.x + block.width,
    y: py,
  };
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
  const [panning, setPanning] = useState<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
  const [wireSource, setWireSource] = useState<{ blockId: string; portId: string } | null>(null);
  const [wireHoverPos, setWireHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [selectedNetId, setSelectedNetId] = useState<string | null>(null);
  const [busSelected, setBusSelected] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const didAutoFitRef = useRef(false);
  const didDragRef = useRef(false);

  const scale = zoom / 100;
  const normalizedSearch = quickSearch.trim().toLowerCase();

  // Compute bounding box of all schematic blocks + Wishbone bus + pin labels & fit to viewport
  const fitToCanvas = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || blocks.length === 0) {
      setZoom(100);
      return;
    }
    const minX = Math.min(BUS_START_X - 16, ...blocks.map((b) => b.x - 24));
    const maxX = Math.max(BUS_END_X + 16, ...blocks.map((b) => b.x + b.width + 76));
    const minY = Math.min(56, ...blocks.map((b) => b.y - 44));
    const maxY = Math.max(
      ...blocks.map((b) => {
        const pinCount = pinMappings.filter((p) => p.blockId === b.id).length;
        return b.y + b.height + (pinCount > 0 ? 32 + pinCount * 30 : 28);
      }),
    );

    const contentW = Math.max(400, maxX - minX);
    const contentH = Math.max(300, maxY - minY);
    const padX = 28;
    const padY = 24;
    const nextScale = Math.min(
      1.15,
      Math.max(
        0.45,
        Math.min((vp.clientWidth - padX) / contentW, (vp.clientHeight - padY) / contentH),
      ),
    );
    const nextZoom = Math.round((nextScale * 100) / 5) * 5;
    setZoom(nextZoom);

    requestAnimationFrame(() => {
      if (!viewportRef.current) return;
      const s = nextZoom / 100;
      const targetLeft = Math.max(0, ((minX + maxX) / 2) * s - viewportRef.current.clientWidth / 2);
      const targetTop = Math.max(0, minY * s - 16);
      viewportRef.current.scrollLeft = targetLeft;
      viewportRef.current.scrollTop = targetTop;
    });
  }, [blocks, pinMappings]);

  // Fit once on initial load so the entire schematic is cleanly framed in any viewport size
  useEffect(() => {
    if (!didAutoFitRef.current && blocks.length > 0 && viewportRef.current) {
      didAutoFitRef.current = true;
      fitToCanvas();
    }
  }, [blocks.length, fitToCanvas]);

  // Wheel zoom (scroll wheel zooms in/out smoothly toward viewport cursor; works on trackpad & mouse wheel)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const handleWheel = (e: WheelEvent) => {
      // Allow horizontal shift+wheel panning, otherwise zoom smoothly
      if (e.shiftKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 8 : -8;
      const rect = vp.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;

      setZoom((prevZoom) => {
        const nextZoom = Math.min(200, Math.max(40, prevZoom + delta));
        if (nextZoom === prevZoom) return prevZoom;
        const ratio = nextZoom / prevZoom;
        requestAnimationFrame(() => {
          vp.scrollLeft = (vp.scrollLeft + pointerX) * ratio - pointerX;
          vp.scrollTop = (vp.scrollTop + pointerY) * ratio - pointerY;
        });
        return nextZoom;
      });
    };

    vp.addEventListener('wheel', handleWheel, { passive: false });
    return () => vp.removeEventListener('wheel', handleWheel);
  }, []);

  // Allow Escape to cancel active wiring / probe / bus highlight and return to Select
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWireSource(null);
        setWireHoverPos(null);
        setSelectedNetId(null);
        setBusSelected(false);
        onToolModeChange('select');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onToolModeChange]);

  const handleMouseDownBlock = (e: React.MouseEvent, block: SchematicBlock) => {
    e.stopPropagation();
    didDragRef.current = false;
    setSelectedNetId(null);
    setBusSelected(false);
    setWireSource(null);
    setWireHoverPos(null);
    onSelectBlock(block.id);

    if (toolMode === 'probe') {
      const addr = block.properties['Base Address'] ?? 'N/A';
      onProbeInspect(
        `[PROBE] ${block.instanceName} (${block.title}) | Base: ${addr} | Ports: ${block.ports.map((p) => p.name).join(', ')}`,
      );
      return;
    }

    // Automatically switch to Select when interacting with a block body
    if (toolMode !== 'select') {
      onToolModeChange('select');
    }

    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const mouseX = (e.clientX - rect.left + vp.scrollLeft) / scale;
    const mouseY = (e.clientY - rect.top + vp.scrollTop) / scale;
    setDraggingId(block.id);
    setDragOffset({ dx: mouseX - block.x, dy: mouseY - block.y });
  };

  const handleDoubleClickBlock = (e: React.MouseEvent, block: SchematicBlock) => {
    e.stopPropagation();
    setSelectedNetId(null);
    setBusSelected(false);
    onSelectBlock(block.id);
    onToolModeChange('probe');
    const addr = block.properties['Base Address'] ?? 'N/A';
    onProbeInspect(
      `[PROBE] ${block.instanceName} (${block.title}) | Base: ${addr} | Ports: ${block.ports.map((p) => p.name).join(', ')}`,
    );
  };

  const handleMouseDownViewport = (e: React.MouseEvent) => {
    // Only start background pan / deselect when clicking directly on blank canvas/SVG
    const target = e.target as HTMLElement | SVGElement;
    const isBlankBackground =
      target === viewportRef.current ||
      target.getAttribute?.('data-canvas-bg') === 'true';
    if (!isBlankBackground) return;

    didDragRef.current = false;
    const vp = viewportRef.current;
    if (!vp) return;
    setPanning({
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop,
    });
  };

  const handleMouseMoveCanvas = (e: React.MouseEvent) => {
    const vp = viewportRef.current;
    if (!vp) return;

    if (panning) {
      const dx = e.clientX - panning.startX;
      const dy = e.clientY - panning.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        didDragRef.current = true;
      }
      vp.scrollLeft = panning.scrollLeft - dx;
      vp.scrollTop = panning.scrollTop - dy;
      return;
    }

    if (wireSource) {
      const rect = vp.getBoundingClientRect();
      setWireHoverPos({
        x: (e.clientX - rect.left + vp.scrollLeft) / scale,
        y: (e.clientY - rect.top + vp.scrollTop) / scale,
      });
    }

    if (!draggingId) return;
    didDragRef.current = true;
    const rect = vp.getBoundingClientRect();
    const mouseX = (e.clientX - rect.left + vp.scrollLeft) / scale;
    const mouseY = (e.clientY - rect.top + vp.scrollTop) / scale;
    const snappedX = Math.max(16, Math.round((mouseX - dragOffset.dx) / 16) * 16);
    const snappedY = Math.max(48, Math.round((mouseY - dragOffset.dy) / 16) * 16);
    onMoveBlock(draggingId, snappedX, snappedY);
  };

  const handleMouseUpCanvas = () => {
    setDraggingId(null);
    setPanning(null);
  };

  const handleCanvasBackgroundClick = (e: React.MouseEvent) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    const target = e.target as HTMLElement | SVGElement;
    const isBlankBackground =
      target === viewportRef.current ||
      target.getAttribute?.('data-canvas-bg') === 'true';
    if (isBlankBackground) {
      onSelectBlock(null);
      setWireSource(null);
      setWireHoverPos(null);
      setSelectedNetId(null);
      setBusSelected(false);
      onToolModeChange('select');
    }
  };

  const handleDropFromLibrary = (e: React.DragEvent) => {
    e.preventDefault();
    const blockType = e.dataTransfer.getData('application/x-litex-block');
    const item = BLOCK_CATALOG.find((c) => c.blockType === blockType);
    const vp = viewportRef.current;
    if (!item || !vp) return;
    const rect = vp.getBoundingClientRect();
    const dropX = Math.max(
      32,
      Math.round(((e.clientX - rect.left + vp.scrollLeft) / scale - item.defaultWidth / 2) / 16) * 16,
    );
    const dropY = Math.max(
      56,
      Math.round(((e.clientY - rect.top + vp.scrollTop) / scale - 24) / 16) * 16,
    );
    onDropLibraryBlock(item, dropX, dropY);
  };

  const handlePortClick = (e: React.MouseEvent, block: SchematicBlock, portId: string) => {
    e.stopPropagation();
    setSelectedNetId(null);
    setBusSelected(false);
    onSelectBlock(block.id);

    if (toolMode === 'probe') {
      onProbeInspect(`[PROBE] Port ${block.instanceName}.${portId} active on Wishbone domain`);
      return;
    }

    // Automatically activate Wire mode whenever clicking a port directly
    if (!wireSource) {
      onToolModeChange('wire');
      setWireSource({ blockId: block.id, portId });
      setWireHoverPos(getPortPosition(block, portId));
      onProbeInspect(`[WIRE] Source selected: ${block.instanceName}.${portId}. Click destination port...`);
    } else if (wireSource.blockId !== block.id) {
      onAddNet(wireSource.blockId, wireSource.portId, block.id, portId);
      setWireSource(null);
      setWireHoverPos(null);
      onToolModeChange('select');
    } else {
      setWireSource(null);
      setWireHoverPos(null);
      onToolModeChange('select');
    }
  };

  const handleBusClick = (e: React.MouseEvent, tapNet?: SchematicNet) => {
    e.stopPropagation();
    setWireSource(null);
    setWireHoverPos(null);
    onSelectBlock(null);
    setBusSelected(true);
    setSelectedNetId(tapNet?.id ?? null);
    onToolModeChange('bus');

    const busNets = nets.filter(
      (n) => n.fromBlockId === 'bus_wishbone' || n.toBlockId === 'bus_wishbone',
    );
    if (tapNet) {
      const otherId = tapNet.fromBlockId === 'bus_wishbone' ? tapNet.toBlockId : tapNet.fromBlockId;
      const otherBlk = blocks.find((b) => b.id === otherId);
      const otherPort = tapNet.fromBlockId === 'bus_wishbone' ? tapNet.toPortId : tapNet.fromPortId;
      const baseAddr = otherBlk?.properties['Base Address'] ?? 'N/A';
      onProbeInspect(
        `[BUS] Wishbone tap: ${otherBlk?.instanceName ?? otherId}.${otherPort} | Base: ${baseAddr} | Total attached: ${busNets.length}`,
      );
    } else {
      onProbeInspect(
        `[BUS] LiteX Wishbone Interconnect (Crossbar) | 32-bit | 4.0GiB Address Space | ${busNets.length} connected ports`,
      );
    }
  };

  const handleNetProbeClick = (e: React.MouseEvent, net: SchematicNet) => {
    e.stopPropagation();
    setWireSource(null);
    setWireHoverPos(null);
    setBusSelected(false);
    setSelectedNetId(net.id);
    onToolModeChange('probe');
    const fromBlk = blocks.find((b) => b.id === net.fromBlockId);
    const toBlk = blocks.find((b) => b.id === net.toBlockId);
    onProbeInspect(
      `[PROBE] Net ${fromBlk?.instanceName ?? net.fromBlockId}.${net.fromPortId} -> ${toBlk?.instanceName ?? net.toBlockId}.${net.toPortId} (${net.netType.toUpperCase()})`,
    );
  };

  // Off-chip physical pin tags cleanly fanned out below right side of each peripheral block (zero overlap!)
  const renderPinTagsForBlock = (block: SchematicBlock) => {
    const blockPins = pinMappings.filter((p) => p.blockId === block.id);
    if (blockPins.length === 0) return null;

    return blockPins.map((pin, idx) => {
      const matchedPort =
        block.ports.find((pt) => pt.name === pin.signalName || pt.pinRef === pin.pinLabel) ??
        block.ports.find((pt) => pt.kind === 'io');
      const portPos = matchedPort
        ? getPortPosition(block, matchedPort.id)
        : { x: block.x + block.width, y: block.y + block.height - 22 };

      const tagX = block.x + block.width + 24;
      const tagY = block.y + block.height + 16 + idx * 30;
      const elbowX = block.x + block.width + 10 + idx * 6;
      const isHighlighted = highlightedPinId === pin.id;

      return (
        <g
          key={pin.id}
          className="cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            setBusSelected(false);
            setSelectedNetId(null);
            setWireSource(null);
            setWireHoverPos(null);
            onToolModeChange('probe');
            onSelectPin(pin);
          }}
        >
          <polyline
            points={`${portPos.x},${portPos.y} ${elbowX},${portPos.y} ${elbowX},${tagY} ${tagX},${tagY}`}
            fill="none"
            stroke={isHighlighted ? '#CE3B34' : '#334155'}
            strokeWidth={isHighlighted ? 1.7 : 1.15}
          />
          <polygon
            points={`${tagX},${tagY - 3.5} ${tagX + 7},${tagY} ${tagX},${tagY + 3.5}`}
            fill={isHighlighted ? '#CE3B34' : '#FFFFFF'}
            stroke={isHighlighted ? '#CE3B34' : '#334155'}
            strokeWidth="1.15"
          />
          <text
            x={tagX + 11}
            y={tagY - 0.5}
            className="text-[10px] font-semibold fill-slate-800"
            style={{ fontFamily: 'var(--font-sans)' }}
          >
            {pin.pinLabel}
          </text>
          <text
            x={tagX + 11}
            y={tagY + 10}
            className="text-[9px] fill-slate-500 font-mono-tech"
          >
            [{pin.gpioName}]
          </text>
        </g>
      );
    });
  };

  return (
    <div className="relative flex-1 h-full overflow-hidden flex flex-col select-none">
      {/* Top-Left Floating Canvas Toolbar */}
      <div
        className="absolute top-3 left-3 z-20 flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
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
                  setWireHoverPos(null);
                  setBusSelected(tool.id === 'bus');
                  if (tool.id !== 'probe' && tool.id !== 'bus') {
                    setSelectedNetId(null);
                  }
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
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
            className="h-[28px] w-[178px] pl-7 pr-2 text-[11.5px] bg-transparent text-slate-800 placeholder:text-slate-400 focus:outline-none"
          />
        </div>

        {wireSource && (
          <div className="px-2.5 py-1 bg-[#FEF2F2] border border-[#F5C2C2] text-[#C43E3E] text-[11px] font-medium rounded-[4px]">
            Wiring from {wireSource.portId} — click target port (Esc to cancel)
          </div>
        )}
      </div>

      {/* Scrollable / Wheel-Zoomable / Pannable 16px Orthogonal Dotted Grid Viewport */}
      <div
        ref={viewportRef}
        onMouseDown={handleMouseDownViewport}
        onMouseMove={handleMouseMoveCanvas}
        onMouseUp={handleMouseUpCanvas}
        onMouseLeave={handleMouseUpCanvas}
        onClick={handleCanvasBackgroundClick}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropFromLibrary}
        className={`flex-1 overflow-auto schematic-grid-bg relative ${
          panning ? 'cursor-grabbing' : 'cursor-default'
        }`}
      >
        {/* Sizing spacer wrapper so native scrollbars match zoomed dimensions */}
        <div
          data-canvas-bg="true"
          style={{
            width: Math.ceil(CANVAS_WIDTH * scale),
            height: Math.ceil(CANVAS_HEIGHT * scale),
            position: 'relative',
          }}
        >
          <div
            data-canvas-bg="true"
            className="relative"
            style={{
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              width: CANVAS_WIDTH,
              height: CANVAS_HEIGHT,
            }}
          >
            {/* SVG Layer: Wishbone Crossbar, Orthogonal Nets, Clock/IRQ Wires & Off-Chip Pin Tags */}
            <svg
              data-canvas-bg="true"
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              className="absolute inset-0 pointer-events-auto"
            >
              {/* CRG / PLL clock/reset dashed routes to CPU */}
              {(() => {
                const crg = blocks.find((b) => b.blockType === 'crg_pll');
                const cpu = blocks.find(
                  (b) => b.blockType === 'picorv32' || b.blockType === 'vexriscv',
                );
                if (!crg || !cpu) return null;
                const pOsc = getPortPosition(crg, 'osc_27m');
                const pClk = getPortPosition(crg, 'sys_clk');
                const pRst = getPortPosition(crg, 'sys_rst');
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={pOsc.x - 16}
                      y1={pOsc.y}
                      x2={pOsc.x}
                      y2={pOsc.y}
                      stroke="#D97706"
                      strokeWidth="1.2"
                    />
                    <polygon
                      points={`${pOsc.x - 6},${pOsc.y - 3} ${pOsc.x},${pOsc.y} ${pOsc.x - 6},${pOsc.y + 3}`}
                      fill="#D97706"
                    />
                    <polyline
                      points={`${pClk.x},${pClk.y} ${pClk.x + 20},${pClk.y} ${pClk.x + 20},${cpu.y + 52} ${cpu.x},${cpu.y + 52}`}
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="1.1"
                      strokeDasharray="3 2"
                    />
                    <polyline
                      points={`${pRst.x},${pRst.y} ${pRst.x + 14},${pRst.y} ${pRst.x + 14},${cpu.y + 72} ${cpu.x},${cpu.y + 72}`}
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="1.1"
                      strokeDasharray="3 2"
                    />
                  </g>
                );
              })()}

              {/* Central Horizontal Thick Wishbone Interconnect Bus (Click -> auto Bus mode) */}
              <g className="cursor-pointer" onClick={(e) => handleBusClick(e)}>
                <line
                  x1={BUS_START_X}
                  y1={BUS_Y}
                  x2={BUS_END_X}
                  y2={BUS_Y}
                  stroke="transparent"
                  strokeWidth="16"
                />
                <line
                  x1={BUS_START_X}
                  y1={BUS_Y}
                  x2={BUS_END_X}
                  y2={BUS_Y}
                  stroke={busSelected ? '#C43E3E' : '#1E3A5F'}
                  strokeWidth={busSelected ? '5.2' : '4.5'}
                  strokeLinecap="square"
                />
              </g>

              {/* Bus Drops & Orthogonal Nets */}
              {nets.map((net) => {
                const fromBus = net.fromBlockId === 'bus_wishbone';
                const toBus = net.toBlockId === 'bus_wishbone';
                const isNetSelected = selectedNetId === net.id;

                if (fromBus || toBus) {
                  const blk = blocks.find(
                    (b) => b.id === (fromBus ? net.toBlockId : net.fromBlockId),
                  );
                  if (!blk) return null;
                  const portId = fromBus ? net.toPortId : net.fromPortId;
                  const p = getPortPosition(blk, portId);
                  const port = blk.ports.find((pt) => pt.id === portId);
                  const tapStroke = isNetSelected || busSelected ? '#C43E3E' : '#1E3A5F';

                  if (port?.side === 'bottom') {
                    return (
                      <g
                        key={net.id}
                        className="cursor-pointer"
                        onClick={(e) => handleBusClick(e, net)}
                      >
                        <line x1={p.x} y1={p.y} x2={p.x} y2={BUS_Y} stroke="transparent" strokeWidth="12" />
                        <line
                          x1={p.x}
                          y1={p.y}
                          x2={p.x}
                          y2={BUS_Y}
                          stroke={tapStroke}
                          strokeWidth={isNetSelected ? '3.4' : '2.8'}
                        />
                        <rect x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" fill={tapStroke} />
                      </g>
                    );
                  }

                  if (port?.side === 'right') {
                    const dropX = p.x + 18;
                    const pts = `${p.x},${p.y} ${dropX},${p.y} ${dropX},${BUS_Y}`;
                    return (
                      <g
                        key={net.id}
                        className="cursor-pointer"
                        onClick={(e) => handleBusClick(e, net)}
                      >
                        <polyline points={pts} fill="none" stroke="transparent" strokeWidth="12" />
                        <polyline
                          points={pts}
                          fill="none"
                          stroke={tapStroke}
                          strokeWidth={isNetSelected ? '3.4' : '2.8'}
                        />
                        <rect x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" fill={tapStroke} />
                      </g>
                    );
                  }

                  const tapX = p.x - 16;
                  const pts = `${tapX},${BUS_Y} ${tapX},${p.y} ${p.x},${p.y}`;
                  return (
                    <g
                      key={net.id}
                      className="cursor-pointer"
                      onClick={(e) => handleBusClick(e, net)}
                    >
                      <polyline points={pts} fill="none" stroke="transparent" strokeWidth="12" />
                      <polyline
                        points={pts}
                        fill="none"
                        stroke={tapStroke}
                        strokeWidth={isNetSelected ? '3.4' : '2.8'}
                      />
                      <rect x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" fill={tapStroke} />
                    </g>
                  );
                }

                // Point-to-point Signal / IRQ orthogonal routing (Click -> auto Probe mode)
                const fromBlk = blocks.find((b) => b.id === net.fromBlockId);
                const toBlk = blocks.find((b) => b.id === net.toBlockId);
                if (!fromBlk || !toBlk) return null;
                const p1 = getPortPosition(fromBlk, net.fromPortId);
                const p2 = getPortPosition(toBlk, net.toPortId);

                const isIrq = net.netType === 'irq';
                if (isIrq && toBlk.y < fromBlk.y) {
                  // Route cleanly around Wishbone bus label: up left of CPU into CPU left side
                  const trunkX = Math.max(fromBlk.x + fromBlk.width + 12, toBlk.x - 24);
                  const cpuIrqY = toBlk.y + 92;
                  const points =
                    fromBlk.blockType === 'uart'
                      ? `${p1.x},${p1.y} ${fromBlk.x + fromBlk.width + 12},${p1.y} ${fromBlk.x + fromBlk.width + 12},${cpuIrqY} ${toBlk.x},${cpuIrqY}`
                      : `${p1.x},${p1.y} ${p1.x + 14},${p1.y} ${p1.x + 14},${BUS_Y + 34} ${trunkX},${BUS_Y + 34} ${trunkX},${cpuIrqY + 8} ${toBlk.x},${cpuIrqY + 8}`;
                  return (
                    <g
                      key={net.id}
                      className="cursor-pointer"
                      onClick={(e) => handleNetProbeClick(e, net)}
                    >
                      <polyline points={points} fill="none" stroke="transparent" strokeWidth="10" />
                      <polyline
                        points={points}
                        fill="none"
                        stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                        strokeWidth={isNetSelected ? '2.2' : '1.2'}
                      />
                      <circle
                        cx={p1.x}
                        cy={p1.y}
                        r="2.8"
                        fill="#FFFFFF"
                        stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                        strokeWidth="1.2"
                      />
                    </g>
                  );
                }

                const routeX = Math.round((p1.x + p2.x) / 2);
                const points = `${p1.x},${p1.y} ${routeX},${p1.y} ${routeX},${p2.y} ${p2.x},${p2.y}`;
                return (
                  <g
                    key={net.id}
                    className="cursor-pointer"
                    onClick={(e) => handleNetProbeClick(e, net)}
                  >
                    <polyline points={points} fill="none" stroke="transparent" strokeWidth="10" />
                    <polyline
                      points={points}
                      fill="none"
                      stroke={isNetSelected ? '#C43E3E' : isIrq ? '#2563EB' : '#475569'}
                      strokeWidth={isNetSelected ? '2.2' : '1.2'}
                    />
                    <circle
                      cx={p1.x}
                      cy={p1.y}
                      r="2.8"
                      fill="#FFFFFF"
                      stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                      strokeWidth="1.2"
                    />
                  </g>
                );
              })}

              {/* Rubber-band preview line when auto-wiring between ports */}
              {wireSource && wireHoverPos && (() => {
                const srcBlk = blocks.find((b) => b.id === wireSource.blockId);
                if (!srcBlk) return null;
                const p1 = getPortPosition(srcBlk, wireSource.portId);
                return (
                  <polyline
                    points={`${p1.x},${p1.y} ${wireHoverPos.x},${p1.y} ${wireHoverPos.x},${wireHoverPos.y}`}
                    fill="none"
                    stroke="#C43E3E"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                    className="pointer-events-none"
                  />
                );
              })()}

              {/* Off-Chip Physical Pin Tags */}
              {blocks.map((blk) => renderPinTagsForBlock(blk))}
            </svg>

            {/* Wishbone Bus Label Tag (Click -> auto Bus mode) */}
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => handleBusClick(e)}
              className={`absolute bg-white border px-2.5 py-0.5 text-[10.5px] font-semibold tracking-tight shadow-2xs whitespace-nowrap cursor-pointer transition-colors ${
                busSelected
                  ? 'border-[#C43E3E] text-[#C43E3E] bg-[#FEF2F2]'
                  : 'border-[#CBD5E1] text-[#1E293B] hover:border-[#C43E3E]'
              }`}
              style={{
                left: 382,
                top: BUS_Y - 11,
                borderRadius: '2px',
              }}
            >
              ==== LiteX Wishbone Interconnect (Crossbar) ====
            </button>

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
                  onDoubleClick={(e) => handleDoubleClickBlock(e, block)}
                  onClick={(e) => e.stopPropagation()}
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
                  {/* Colored Header Bar with Icon directly left of Title */}
                  <div
                    className={`h-[26px] px-2 border-b ${style.headerBg} ${style.headerBorder} flex items-center justify-between shrink-0`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="shrink-0">
                        {renderCatalogIcon(block.blockType, 'w-3.5 h-3.5')}
                      </span>
                      <span className={`text-[11px] font-semibold truncate ${style.titleText}`}>
                        {block.title}
                      </span>
                    </div>

                    {isSelected &&
                      block.blockType !== 'picorv32' &&
                      block.blockType !== 'vexriscv' &&
                      block.blockType !== 'crg_pll' && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.stopPropagation()}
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
                  <div className="flex-1 relative px-2 py-1 flex flex-col items-center text-center overflow-hidden">
                    <div className="text-[10.5px] font-medium text-slate-800 leading-tight truncate max-w-full mt-0.5">
                      {block.instanceName}
                    </div>
                    {block.subtitle && (
                      <div className="text-[9px] text-slate-500 font-mono-tech mt-0.5 truncate max-w-full">
                        {block.subtitle}
                      </div>
                    )}

                    {block.bodyLines && block.bodyLines.length > 0 && (
                      <div className="mt-2 space-y-0.5 text-[9.5px] text-slate-600 leading-snug w-full">
                        {block.bodyLines.map((line, i) => (
                          <div key={i} className="truncate">
                            {line}
                          </div>
                        ))}
                      </div>
                    )}

                    {block.badgeText && (
                      <div className="mt-auto mb-1 inline-flex items-center gap-1 px-2 py-0.5 bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[9.5px] font-medium whitespace-nowrap">
                        <Globe className="w-2.5 h-2.5 shrink-0" />
                        <span>{block.badgeText}</span>
                      </div>
                    )}

                    {/* Ports anchored cleanly inside dedicated band (Click -> auto Wire mode) */}
                    {block.ports.map((port) => {
                      const topOffset = getPortYOffsetInBody(block, port.id) - 7;
                      const isWireSrc =
                        wireSource?.blockId === block.id && wireSource?.portId === port.id;

                      if (port.side === 'bottom') {
                        return (
                          <button
                            key={port.id}
                            type="button"
                            title={`Wire from/to ${block.instanceName}.${port.name}`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => handlePortClick(e, block, port.id)}
                            className={`absolute bottom-1 left-1/2 -translate-x-1/2 text-[9px] font-mono-tech whitespace-nowrap cursor-crosshair transition-colors ${
                              isWireSrc
                                ? 'text-[#C43E3E] font-semibold underline'
                                : 'text-slate-700 hover:text-[#C43E3E]'
                            }`}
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
                            title={`Wire from/to ${block.instanceName}.${port.name}`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => handlePortClick(e, block, port.id)}
                            style={{ top: topOffset }}
                            className={`absolute left-1.5 text-[9px] font-mono-tech whitespace-nowrap cursor-crosshair transition-colors ${
                              isWireSrc
                                ? 'text-[#C43E3E] font-semibold underline'
                                : 'text-slate-700 hover:text-[#C43E3E]'
                            }`}
                          >
                            {port.name}
                          </button>
                        );
                      }

                      return (
                        <button
                          key={port.id}
                          type="button"
                          title={`Wire from/to ${block.instanceName}.${port.name}`}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => handlePortClick(e, block, port.id)}
                          style={{ top: topOffset }}
                          className={`absolute right-1.5 text-[9px] font-mono-tech whitespace-nowrap cursor-crosshair transition-colors ${
                            isWireSrc
                              ? 'text-[#C43E3E] font-semibold underline'
                              : 'text-slate-700 hover:text-[#C43E3E]'
                          }`}
                        >
                          {port.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom-Left Floating Zoom Controls (+, -, Fit, 100%) */}
      <div
        className="absolute bottom-3 left-3 z-20 bg-white border border-[#D8DCE3] rounded-[4px] shadow-xs flex flex-col items-center w-[38px] py-0.5"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(200, z + 10))}
          title="Zoom In (Scroll Up)"
          className="w-full h-[24px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <div className="w-5 border-t border-slate-100" />
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(40, z - 10))}
          title="Zoom Out (Scroll Down)"
          className="w-full h-[24px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <div className="w-5 border-t border-slate-100" />
        <button
          type="button"
          onClick={fitToCanvas}
          title="Fit Schematic to Canvas"
          className="w-full h-[24px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-[#C43E3E]"
        >
          <Maximize2 className="w-3 h-3" />
        </button>
        <div className="w-5 border-t border-slate-100" />
        <button
          type="button"
          onClick={() => setZoom(100)}
          title="Reset Zoom to 100%"
          className="w-full h-[22px] flex items-center justify-center text-[10px] font-mono-tech text-slate-600 hover:bg-slate-50"
        >
          {zoom}%
        </button>
      </div>
    </div>
  );
};
