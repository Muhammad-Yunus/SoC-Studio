import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Globe,
  Hand,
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
import {
  BUS_Y,
  computeIrqAndCpuTapX,
  getEffectiveBlockHeight,
  getEffectivePortSide,
  getPortPosition,
  getPortYOffsetInBody,
  isCpuBlockType,
} from '../lib/wishboneBus.ts';
import type {
  HeaderColor,
  LibraryCatalogItem,
  PinMapping,
  SchematicBlock,
  SchematicNet,
  WishboneBusMetrics,
} from '../types/soc.ts';

export type CanvasToolMode = 'select' | 'pan' | 'wire' | 'probe' | 'bus';

interface SchematicCanvasProps {
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
  selectedBlockId: string | null;
  busSelected: boolean;
  busMetrics: WishboneBusMetrics;
  highlightedPinId: string | null;
  toolMode: CanvasToolMode;
  onToolModeChange: (mode: CanvasToolMode) => void;
  onSelectBlock: (blockId: string | null) => void;
  onSelectBus: () => void;
  onSelectNet?: (net: SchematicNet) => void;
  onMoveBlock: (blockId: string, x: number, y: number) => void;
  onDeleteBlock: (blockId: string) => void;
  onDropLibraryBlock: (item: LibraryCatalogItem, x: number, y: number) => void;
  onAddNet: (fromBlockId: string, fromPortId: string, toBlockId: string, toPortId: string) => void;
  onProbeInspect: (message: string) => void;
  onSelectPin: (pin: PinMapping) => void;
}

interface Point {
  x: number;
  y: number;
}

const HEADER_STYLES: Record<
  HeaderColor,
  { border: string; headerBg: string; headerBorder: string; titleText: string }
> = {
  yellow: {
    border: 'border-[#E2B548]',
    headerBg: 'bg-[#FEF3C7]',
    headerBorder: 'border-b-[#ECC86D]',
    titleText: 'text-[#784A0A]',
  },
  blue: {
    border: 'border-[#639CF5]',
    headerBg: 'bg-[#DBEAFE]',
    headerBorder: 'border-b-[#93C5FD]',
    titleText: 'text-[#1E3A8A]',
  },
  purple: {
    border: 'border-[#A782F3]',
    headerBg: 'bg-[#EDE9FE]',
    headerBorder: 'border-b-[#C4B5FD]',
    titleText: 'text-[#4C1D95]',
  },
  green: {
    border: 'border-[#4AC18D]',
    headerBg: 'bg-[#D1FAE5]',
    headerBorder: 'border-b-[#7FE3B7]',
    titleText: 'text-[#065F46]',
  },
  orange: {
    border: 'border-[#ED9A52]',
    headerBg: 'bg-[#FFEDD5]',
    headerBorder: 'border-b-[#FDBA74]',
    titleText: 'text-[#7C2D12]',
  },
};

const CANVAS_WIDTH = 1120;
const CANVAS_HEIGHT = 640;
const PIN_TAG_WIDTH = 86;
const PIN_OFFSETS_STORAGE_KEY = 'soc_studio_pin_offsets_v1';

function getPinTagWidth(pinOrLabel: PinMapping | string): number {
  const len = typeof pinOrLabel === 'string' ? pinOrLabel.length : pinOrLabel.pinLabel.length;
  return Math.max(PIN_TAG_WIDTH, Math.round(len * 5.8 + 14));
}

interface RenderablePinItem {
  key: string;
  primaryPin: PinMapping;
  groupPinIds: string[];
  displayLabel: string;
  displaySubLabel: string;
  matchedPort: SchematicBlock['ports'][number] | undefined;
  isBus: boolean;
  busWidth?: number;
  tooltip?: string;
}

function isRgb565DataSignal(sig: string): boolean {
  return /^[rgb][0-7]$/i.test(sig);
}

function buildRenderablePinItems(block: SchematicBlock, blockPins: PinMapping[]): RenderablePinItem[] {
  const matchPort = (pin: PinMapping) => {
    const sig = pin.signalName;
    if (isRgb565DataSignal(sig)) {
      return (
        block.ports.find((pt) => pt.id === 'rgb_bus' || pt.name.toLowerCase().includes('rgb')) ??
        block.ports.find((pt) => pt.kind === 'io')
      );
    }
    return (
      block.ports.find(
        (pt) =>
          pt.id === sig ||
          pt.name === sig ||
          pt.pinRef === pin.pinLabel ||
          pt.id === sig.replace(/_n$/, '_p'),
      ) ?? block.ports.find((pt) => pt.kind === 'io')
    );
  };

  if (block.blockType !== 'rgb_lcd_40pin') {
    return blockPins.map((pin) => ({
      key: pin.id,
      primaryPin: pin,
      groupPinIds: [pin.id],
      displayLabel: pin.pinLabel,
      displaySubLabel: `[${pin.gpioName}]`,
      matchedPort: matchPort(pin),
      isBus: false,
    }));
  }

  // Group all 16 RGB565 data pins into one clean bus item anchored to rgb565[15:0]
  const ctrlPins = blockPins.filter((p) => !isRgb565DataSignal(p.signalName));
  const rgbPins = blockPins.filter((p) => isRgb565DataSignal(p.signalName));
  const items: RenderablePinItem[] = ctrlPins.map((pin) => ({
    key: pin.id,
    primaryPin: pin,
    groupPinIds: [pin.id],
    displayLabel: pin.pinLabel,
    displaySubLabel: `[${pin.gpioName}]`,
    matchedPort: matchPort(pin),
    isBus: false,
  }));

  if (rgbPins.length > 0) {
    const inst = (block.instanceName || 'lcd_rgb').trim().replace(/[^a-zA-Z0-9_]/g, '_');
    const pinNums = rgbPins
      .map((p) => Number(String(p.packagePin).replace(/[^0-9]/g, '')))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
    const rangeStr = pinNums.length > 0 ? `P${pinNums[0]}–P${pinNums[pinNums.length - 1]}` : `${rgbPins.length} pins`;
    const rList = rgbPins.filter((p) => p.signalName.startsWith('r')).map((p) => `${p.signalName.toUpperCase()}=P${p.packagePin.replace(/[^0-9]/g, '')}`).join(', ');
    const gList = rgbPins.filter((p) => p.signalName.startsWith('g')).map((p) => `${p.signalName.toUpperCase()}=P${p.packagePin.replace(/[^0-9]/g, '')}`).join(', ');
    const bList = rgbPins.filter((p) => p.signalName.startsWith('b')).map((p) => `${p.signalName.toUpperCase()}=P${p.packagePin.replace(/[^0-9]/g, '')}`).join(', ');
    items.push({
      key: `${block.id}_rgb565_bus`,
      primaryPin: rgbPins[0],
      groupPinIds: rgbPins.map((p) => p.id),
      displayLabel: `Pin_${inst}_RGB565`,
      displaySubLabel: `[16b: ${rangeStr}]`,
      matchedPort:
        block.ports.find((pt) => pt.id === 'rgb_bus' || pt.name.toLowerCase().includes('rgb')) ??
        block.ports.find((pt) => pt.kind === 'io'),
      isBus: true,
      busWidth: rgbPins.length,
      tooltip: `RGB565 Bus (${rgbPins.length} pins)\n${rList}\n${gList}\n${bList}`,
    });
  }

  // Order tags in reverse port order (lowest port -> highest tag, innermost lane) for zero wire crossings
  const rightPortIndex = (item: RenderablePinItem) => {
    const idx = block.ports.findIndex((pt) => pt.id === item.matchedPort?.id);
    return idx === -1 ? 99 : idx;
  };
  items.sort((a, b) => rightPortIndex(b) - rightPortIndex(a));
  return items;
}

// Smooth rounded SVG path generator for orthogonal wires & Wishbone bus elbows
function buildRoundedPath(points: Point[], radius = 8): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  // Strip consecutive duplicate points to keep Bezier math clean
  const clean: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = clean[clean.length - 1];
    if (Math.abs(points[i].x - prev.x) > 0.5 || Math.abs(points[i].y - prev.y) > 0.5) {
      clean.push(points[i]);
    }
  }
  if (clean.length < 2) return `M ${clean[0].x} ${clean[0].y}`;

  let d = `M ${clean[0].x} ${clean[0].y}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    const next = clean[i + 1];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y);

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y);

    if (len1 < 1 || len2 < 1) {
      d += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    const r = Math.min(radius, len1 / 2, len2 / 2);
    const startX = curr.x - (v1x / len1) * r;
    const startY = curr.y - (v1y / len1) * r;
    const endX = curr.x + (v2x / len2) * r;
    const endY = curr.y + (v2y / len2) * r;

    d += ` L ${startX} ${startY} Q ${curr.x} ${curr.y} ${endX} ${endY}`;
  }
  const last = clean[clean.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

export const SchematicCanvas: React.FC<SchematicCanvasProps> = ({
  blocks,
  nets,
  pinMappings,
  selectedBlockId,
  busSelected,
  busMetrics,
  highlightedPinId,
  toolMode,
  onToolModeChange,
  onSelectBlock,
  onSelectBus,
  onSelectNet,
  onMoveBlock,
  onDeleteBlock,
  onDropLibraryBlock,
  onAddNet,
  onProbeInspect,
  onSelectPin,
}) => {
  const [zoom, setZoom] = useState(100);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOffset, setDragOffset] = useState<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const [draggingPin, setDraggingPin] = useState<{
    pinId: string;
    startX: number;
    startY: number;
    origDx: number;
    origDy: number;
  } | null>(null);
  const [pinOffsets, setPinOffsets] = useState<Record<string, { dx: number; dy: number }>>(() => {
    try {
      const raw = window.localStorage.getItem(PIN_OFFSETS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, { dx: number; dy: number }>;
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });
  const [panning, setPanning] = useState<{
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
  } | null>(null);
  const [wireSource, setWireSource] = useState<{ blockId: string; portId: string } | null>(null);
  const [wireHoverPos, setWireHoverPos] = useState<Point | null>(null);
  const [selectedNetId, setSelectedNetId] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const didAutoFitRef = useRef(false);
  const didDragRef = useRef(false);
  const panRef = useRef<Point>(pan);
  const zoomRef = useRef<number>(zoom);
  const spaceRef = useRef<boolean>(false);

  panRef.current = pan;
  zoomRef.current = zoom;
  spaceRef.current = spacePressed;

  const scale = zoom / 100;
  const normalizedSearch = quickSearch.trim().toLowerCase();
  const busStartX = busMetrics.startX;
  const busEndX = busMetrics.endX;

  const worldBoundsRef = useRef({ minX: 0, maxX: CANVAS_WIDTH, minY: 0, maxY: CANVAS_HEIGHT });
  worldBoundsRef.current = {
    minX: Math.min(0, busStartX - 80, ...blocks.map((b) => b.x - 80)),
    maxX: Math.max(CANVAS_WIDTH, busEndX + 120, ...blocks.map((b) => b.x + b.width + 180)),
    minY: Math.min(0, ...blocks.map((b) => b.y - 80)),
    maxY: Math.max(
      CANVAS_HEIGHT,
      ...blocks.map((b) => b.y + getEffectiveBlockHeight(b) + 180),
    ),
  };

  const clampPan = useCallback((nx: number, ny: number, s: number): Point => {
    const vp = viewportRef.current;
    const vw = vp?.clientWidth ?? 900;
    const vh = vp?.clientHeight ?? 520;
    const wb = worldBoundsRef.current;
    const minX = vw * 0.15 - wb.maxX * s;
    const maxX = vw * 0.85 - wb.minX * s;
    const minY = vh * 0.15 - wb.maxY * s;
    const maxY = vh * 0.85 - wb.minY * s;
    return {
      x: Math.min(maxX, Math.max(minX, nx)),
      y: Math.min(maxY, Math.max(minY, ny)),
    };
  }, []);

  const clientToWorld = useCallback((clientX: number, clientY: number): Point => {
    const vp = viewportRef.current;
    if (!vp) return { x: 0, y: 0 };
    const rect = vp.getBoundingClientRect();
    const s = zoomRef.current / 100;
    return {
      x: (clientX - rect.left - panRef.current.x) / s,
      y: (clientY - rect.top - panRef.current.y) / s,
    };
  }, []);

  const zoomAroundPoint = useCallback(
    (nextZoomRaw: number, clientX?: number, clientY?: number) => {
      const vp = viewportRef.current;
      const prevZoom = zoomRef.current;
      const nextZoom = Math.min(200, Math.max(40, Math.round(nextZoomRaw)));
      if (nextZoom === prevZoom) return;
      const prevScale = prevZoom / 100;
      const nextScale = nextZoom / 100;

      if (vp) {
        const rect = vp.getBoundingClientRect();
        const px = clientX !== undefined ? clientX - rect.left : vp.clientWidth / 2;
        const py = clientY !== undefined ? clientY - rect.top : vp.clientHeight / 2;
        const worldX = (px - panRef.current.x) / prevScale;
        const worldY = (py - panRef.current.y) / prevScale;
        const nextPan = clampPan(px - worldX * nextScale, py - worldY * nextScale, nextScale);
        setPan(nextPan);
      }
      setZoom(nextZoom);
    },
    [clampPan],
  );

  // Persist user-dragged pin tag offsets
  useEffect(() => {
    try {
      window.localStorage.setItem(PIN_OFFSETS_STORAGE_KEY, JSON.stringify(pinOffsets));
    } catch {
      // ignore storage errors
    }
  }, [pinOffsets]);

  // Compute default pin tag anchor cleanly UNDER its parent block (zero collision with neighboring blocks)
  const getPinAnchor = useCallback(
    (block: SchematicBlock, idx: number, pinId: string): { x: number; y: number } => {
      const effH = getEffectiveBlockHeight(block);
      const baseX = block.x + Math.max(8, Math.round((block.width - PIN_TAG_WIDTH) / 2) - 4);
      const baseY = block.y + effH + 22 + idx * 30;
      const offset = pinOffsets[pinId] ?? { dx: 0, dy: 0 };
      return { x: baseX + offset.dx, y: baseY + offset.dy };
    },
    [pinOffsets],
  );

  // Compute bounding box of all schematic blocks + Wishbone bus + draggable pin tags & fit to viewport
  const fitToCanvas = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || blocks.length === 0) {
      setZoom(100);
      return;
    }
    let minX = Math.min(busStartX - 24, ...blocks.map((b) => b.x - 24));
    let maxX = Math.max(busEndX + 24, ...blocks.map((b) => b.x + b.width + 44));
    const minY = Math.min(56, ...blocks.map((b) => b.y - 44));
    let maxY = Math.max(...blocks.map((b) => b.y + getEffectiveBlockHeight(b) + 28));
    for (const b of blocks) {
      const bPins = pinMappings.filter((p) => p.blockId === b.id);
      const items = buildRenderablePinItems(b, bPins);
      items.forEach((item, idx) => {
        const anchor = getPinAnchor(b, idx, item.primaryPin.id);
        minX = Math.min(minX, anchor.x - 12);
        maxX = Math.max(maxX, anchor.x + getPinTagWidth(item.displayLabel) + 16);
        maxY = Math.max(maxY, anchor.y + 24);
      });
    }

    const contentW = Math.max(420, maxX - minX);
    const contentH = Math.max(300, maxY - minY);
    const padX = 28;
    const padY = 24;
    const nextScale = Math.min(
      1.1,
      Math.max(
        0.4,
        Math.min((vp.clientWidth - padX) / contentW, (vp.clientHeight - padY) / contentH),
      ),
    );
    const nextZoom = Math.round((nextScale * 100) / 5) * 5;
    const s = nextZoom / 100;
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    setZoom(nextZoom);
    setPan({
      x: Math.round(vp.clientWidth / 2 - centerX * s),
      y: Math.round(Math.max(12, vp.clientHeight / 2 - centerY * s)),
    });
  }, [blocks, busStartX, busEndX, pinMappings, getPinAnchor]);

  // Fit once on initial load so the entire schematic is cleanly framed in any viewport size
  useEffect(() => {
    if (!didAutoFitRef.current && blocks.length > 0 && viewportRef.current) {
      didAutoFitRef.current = true;
      fitToCanvas();
    }
  }, [blocks.length, fitToCanvas]);

  // Wheel zoom (toward cursor) & Shift+Wheel / horizontal deltaX smooth panning
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const handleWheel = (e: WheelEvent) => {
      // Shift+wheel or horizontal trackpad swipe pans canvas left/right/up/down
      if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0)) {
        e.preventDefault();
        const s = zoomRef.current / 100;
        const dx = e.shiftKey && Math.abs(e.deltaX) === 0 ? e.deltaY : e.deltaX;
        const dy = e.shiftKey && Math.abs(e.deltaX) === 0 ? 0 : e.deltaY;
        setPan((prev) => clampPan(prev.x - dx, prev.y - dy, s));
        return;
      }
      e.preventDefault();
      const delta = e.deltaY < 0 ? 8 : -8;
      zoomAroundPoint(zoomRef.current + delta, e.clientX, e.clientY);
    };

    vp.addEventListener('wheel', handleWheel, { passive: false });
    return () => vp.removeEventListener('wheel', handleWheel);
  }, [clampPan, zoomAroundPoint]);

  // Spacebar temporary Pan mode & Escape cancel
  useEffect(() => {
    const isEditable = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isEditable(e.target)) {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }
      if (e.key === 'Escape') {
        setWireSource(null);
        setWireHoverPos(null);
        setSelectedNetId(null);
        onSelectBlock(null);
        onToolModeChange('select');
      }
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };
    const handleWindowBlur = () => setSpacePressed(false);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [onSelectBlock, onToolModeChange]);

  const beginPan = useCallback((clientX: number, clientY: number) => {
    didDragRef.current = false;
    setPanning({
      startX: clientX,
      startY: clientY,
      origPanX: panRef.current.x,
      origPanY: panRef.current.y,
    });
  }, []);

  const handleMouseDownBlock = (e: React.MouseEvent, block: SchematicBlock) => {
    if (e.button === 1 || spaceRef.current || toolMode === 'pan') {
      e.preventDefault();
      e.stopPropagation();
      beginPan(e.clientX, e.clientY);
      return;
    }
    if (e.button !== 0) return;

    e.stopPropagation();
    didDragRef.current = false;
    setSelectedNetId(null);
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

    if (toolMode !== 'select') {
      onToolModeChange('select');
    }

    const pt = clientToWorld(e.clientX, e.clientY);
    setDraggingId(block.id);
    setDragOffset({ dx: pt.x - block.x, dy: pt.y - block.y });
  };

  const handleDoubleClickBlock = (e: React.MouseEvent, block: SchematicBlock) => {
    if (toolMode === 'pan' || spaceRef.current) return;
    e.stopPropagation();
    setSelectedNetId(null);
    onSelectBlock(block.id);
    onToolModeChange('probe');
    const addr = block.properties['Base Address'] ?? 'N/A';
    onProbeInspect(
      `[PROBE] ${block.instanceName} (${block.title}) | Base: ${addr} | Ports: ${block.ports.map((p) => p.name).join(', ')}`,
    );
  };

  const handleMouseDownPinTag = (e: React.MouseEvent, pin: PinMapping) => {
    if (e.button === 1 || spaceRef.current || toolMode === 'pan') {
      e.preventDefault();
      e.stopPropagation();
      beginPan(e.clientX, e.clientY);
      return;
    }
    e.stopPropagation();
    didDragRef.current = false;
    const existing = pinOffsets[pin.id] ?? { dx: 0, dy: 0 };
    setDraggingPin({
      pinId: pin.id,
      startX: e.clientX,
      startY: e.clientY,
      origDx: existing.dx,
      origDy: existing.dy,
    });
  };

  const handleMouseDownViewport = (e: React.MouseEvent) => {
    if (e.button === 1 || spaceRef.current || toolMode === 'pan') {
      e.preventDefault();
      beginPan(e.clientX, e.clientY);
      return;
    }
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | SVGElement;
    const isBlankBackground =
      target === viewportRef.current ||
      target.getAttribute?.('data-canvas-bg') === 'true';
    if (!isBlankBackground) return;

    beginPan(e.clientX, e.clientY);
  };

  const handleMouseMoveCanvas = (e: React.MouseEvent) => {
    if (wireSource && !panning && !draggingId && !draggingPin) {
      setWireHoverPos(clientToWorld(e.clientX, e.clientY));
    }
  };

  // Window-level drag listeners so panning/dragging keeps working cleanly even outside viewport bounds
  useEffect(() => {
    if (!panning && !draggingId && !draggingPin) return;

    const handleWindowMove = (e: MouseEvent) => {
      if (draggingPin) {
        const s = zoomRef.current / 100;
        const dxScreen = e.clientX - draggingPin.startX;
        const dyScreen = e.clientY - draggingPin.startY;
        if (Math.abs(dxScreen) > 3 || Math.abs(dyScreen) > 3) {
          didDragRef.current = true;
        }
        const nextDx = Math.round((draggingPin.origDx + dxScreen / s) / 4) * 4;
        const nextDy = Math.round((draggingPin.origDy + dyScreen / s) / 4) * 4;
        setPinOffsets((prev) => ({
          ...prev,
          [draggingPin.pinId]: { dx: nextDx, dy: nextDy },
        }));
        return;
      }

      if (panning) {
        const dx = e.clientX - panning.startX;
        const dy = e.clientY - panning.startY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
          didDragRef.current = true;
        }
        const s = zoomRef.current / 100;
        setPan(clampPan(panning.origPanX + dx, panning.origPanY + dy, s));
        return;
      }

      if (draggingId) {
        didDragRef.current = true;
        const pt = clientToWorld(e.clientX, e.clientY);
        const snappedX = Math.max(16, Math.round((pt.x - dragOffset.dx) / 16) * 16);
        const snappedY = Math.max(48, Math.round((pt.y - dragOffset.dy) / 16) * 16);
        onMoveBlock(draggingId, snappedX, snappedY);
      }
    };

    const handleWindowUp = () => {
      setDraggingId(null);
      setDraggingPin(null);
      setPanning(null);
    };

    window.addEventListener('mousemove', handleWindowMove);
    window.addEventListener('mouseup', handleWindowUp);
    return () => {
      window.removeEventListener('mousemove', handleWindowMove);
      window.removeEventListener('mouseup', handleWindowUp);
    };
  }, [panning, draggingId, draggingPin, dragOffset, clampPan, clientToWorld, onMoveBlock]);

  const handleCanvasBackgroundClick = (e: React.MouseEvent) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    if (toolMode === 'pan' || spaceRef.current) return;
    const target = e.target as HTMLElement | SVGElement;
    const isBlankBackground =
      target === viewportRef.current ||
      target.getAttribute?.('data-canvas-bg') === 'true';
    if (isBlankBackground) {
      onSelectBlock(null);
      setWireSource(null);
      setWireHoverPos(null);
      setSelectedNetId(null);
      onToolModeChange('select');
    }
  };

  const handleDropFromLibrary = (e: React.DragEvent) => {
    e.preventDefault();
    const blockType = e.dataTransfer.getData('application/x-litex-block');
    const item = BLOCK_CATALOG.find((c) => c.blockType === blockType);
    if (!item || !viewportRef.current) return;
    const pt = clientToWorld(e.clientX, e.clientY);
    const dropX = Math.max(32, Math.round((pt.x - item.defaultWidth / 2) / 16) * 16);
    const dropY = Math.max(56, Math.round((pt.y - 24) / 16) * 16);
    onDropLibraryBlock(item, dropX, dropY);
  };

  const handlePortClick = (e: React.MouseEvent, block: SchematicBlock, portId: string) => {
    e.stopPropagation();
    setSelectedNetId(null);
    onSelectBlock(block.id);

    if (toolMode === 'probe') {
      onProbeInspect(`[PROBE] Port ${block.instanceName}.${portId} active on Wishbone domain`);
      return;
    }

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
    onSelectBus();
    setSelectedNetId(tapNet?.id ?? null);
    onToolModeChange('bus');

    if (tapNet) {
      const otherId = tapNet.fromBlockId === 'bus_wishbone' ? tapNet.toBlockId : tapNet.fromBlockId;
      const otherBlk = blocks.find((b) => b.id === otherId);
      const otherPort = tapNet.fromBlockId === 'bus_wishbone' ? tapNet.toPortId : tapNet.fromPortId;
      const baseAddr = otherBlk?.properties['Base Address'] ?? 'N/A';
      onProbeInspect(
        `[BUS] Wishbone tap: ${otherBlk?.instanceName ?? otherId}.${otherPort} | Base: ${baseAddr} | Length: ${busMetrics.currentLength}px | Attached: ${busMetrics.attachedPorts}`,
      );
    } else {
      onProbeInspect(
        `[BUS] LiteX Wishbone Interconnect (Crossbar) | 32-bit | 4.0GiB | Length: ${busMetrics.currentLength}px (min ${busMetrics.compactLength}px) | ${busMetrics.attachedPorts} connected ports`,
      );
    }
  };

  const handleNetProbeClick = (e: React.MouseEvent, net: SchematicNet) => {
    e.stopPropagation();
    setWireSource(null);
    setWireHoverPos(null);
    onSelectBlock(null);
    onSelectNet?.(net);
    setSelectedNetId(net.id);
    onToolModeChange('probe');
    const fromBlk = blocks.find((b) => b.id === net.fromBlockId);
    const toBlk = blocks.find((b) => b.id === net.toBlockId);
    onProbeInspect(
      `[PROBE] Net ${fromBlk?.instanceName ?? net.fromBlockId}.${net.fromPortId} -> ${toBlk?.instanceName ?? net.toBlockId}.${net.toPortId} (${net.netType.toUpperCase()})`,
    );
  };

  // Draggable gray off-chip pin tags with rounded wire elbows cleanly routed beneath each block
  const renderPinTagsForBlock = (block: SchematicBlock) => {
    const blockPins = pinMappings.filter((p) => p.blockId === block.id);
    if (blockPins.length === 0) return null;

    const items = buildRenderablePinItems(block, blockPins);
    const metaList = items.map((item, idx) => {
      const pin = item.primaryPin;
      const matchedPort = item.matchedPort;
      const portPos = matchedPort
        ? getPortPosition(block, matchedPort.id)
        : { x: block.x + block.width, y: block.y + getEffectiveBlockHeight(block) - 22 };
      const anchor = getPinAnchor(block, idx, pin.id);
      const tagWidth = Math.max(
        getPinTagWidth(item.displayLabel),
        Math.round(item.displaySubLabel.length * 5.3 + 16),
      );
      const tagLeftEdge = anchor.x;
      const tagRightEdge = anchor.x + tagWidth;
      const connectLeftSide = tagLeftEdge >= portPos.x + 12;
      return { item, idx, pin, portPos, anchor, tagWidth, tagLeftEdge, tagRightEdge, connectLeftSide };
    });
    const maxRightCorridorX = metaList
      .filter((m) => !m.connectLeftSide)
      .reduce((acc, m) => Math.max(acc, m.portPos.x, m.tagRightEdge), block.x + block.width);

    return metaList.map(({ item, idx, pin, portPos, anchor, tagWidth, tagLeftEdge, tagRightEdge, connectLeftSide }) => {
      const tagX = anchor.x;
      const tagY = anchor.y;
      const isHighlighted = highlightedPinId !== null && item.groupPinIds.includes(highlightedPinId);
      const isDraggingThis = draggingPin?.pinId === pin.id;

      let wirePts: Point[];
      let tipPoints: string;
      let tipAttachX: number;
      if (connectLeftSide) {
        const elbowX = portPos.x + 10 + idx * 6;
        wirePts = [
          { x: portPos.x, y: portPos.y },
          { x: elbowX, y: portPos.y },
          { x: elbowX, y: tagY },
          { x: tagLeftEdge - 7, y: tagY },
        ];
        tipAttachX = tagLeftEdge;
        tipPoints = `${tagLeftEdge - 7},${tagY - 3.5} ${tagLeftEdge},${tagY} ${tagLeftEdge - 7},${tagY + 3.5}`;
      } else {
        const outX = maxRightCorridorX + 12 + idx * 7;
        wirePts = [
          { x: portPos.x, y: portPos.y },
          { x: outX, y: portPos.y },
          { x: outX, y: tagY },
          { x: tagRightEdge + 7, y: tagY },
        ];
        tipAttachX = tagRightEdge;
        tipPoints = `${tagRightEdge + 7},${tagY - 3.5} ${tagRightEdge},${tagY} ${tagRightEdge + 7},${tagY + 3.5}`;
      }

      const pathD = buildRoundedPath(wirePts, 6);
      const wireStroke = isHighlighted || isDraggingThis ? '#CE3B34' : item.isBus ? '#334155' : '#64748B';
      const strokeW = item.isBus
        ? isHighlighted || isDraggingThis
          ? 2.8
          : 2.2
        : isHighlighted || isDraggingThis
          ? 1.65
          : 1.15;

      return (
        <g key={item.key}>
          {item.tooltip && <title>{item.tooltip}</title>}
          {/* Smooth rounded gray pin wire (thick bus wire for grouped RGB565[15:0]) */}
          <path
            d={pathD}
            fill="none"
            stroke={wireStroke}
            strokeWidth={strokeW}
            strokeLinejoin="round"
            strokeLinecap="round"
            className="pointer-events-none"
          />
          {/* Standard EDA diagonal bus slash + width indicator */}
          {item.isBus && item.busWidth && (
            <g className="pointer-events-none">
              <line
                x1={portPos.x + 7}
                y1={portPos.y + 4}
                x2={portPos.x + 12}
                y2={portPos.y - 4}
                stroke={wireStroke}
                strokeWidth="1.25"
              />
              <text
                x={portPos.x + 9.5}
                y={portPos.y - 5.5}
                textAnchor="middle"
                className="text-[7.5px] font-semibold font-mono-tech select-none"
                fill={wireStroke}
              >
                {item.busWidth}
              </text>
            </g>
          )}
          {/* Small port circle anchor */}
          <circle
            cx={portPos.x}
            cy={portPos.y}
            r={item.isBus ? 2.8 : 2.4}
            fill="#FFFFFF"
            stroke={wireStroke}
            strokeWidth={item.isBus ? 1.5 : 1.15}
            className="pointer-events-none"
          />
          {/* Hollow directional pin flag */}
          <polygon
            points={tipPoints}
            fill={isHighlighted || isDraggingThis ? '#CE3B34' : '#FFFFFF'}
            stroke={wireStroke}
            strokeWidth={item.isBus ? 1.35 : 1.15}
            strokeLinejoin="round"
            className="pointer-events-none"
          />
          {/* Draggable pin label box */}
          <g
            onMouseDown={(e) => handleMouseDownPinTag(e, pin)}
            onClick={(e) => {
              e.stopPropagation();
              if (didDragRef.current) {
                didDragRef.current = false;
                return;
              }
              setSelectedNetId(null);
              setWireSource(null);
              setWireHoverPos(null);
              onToolModeChange('probe');
              onSelectPin(pin);
            }}
            className={isDraggingThis ? 'cursor-grabbing group' : 'cursor-grab group'}
          >
            {item.tooltip && <title>{item.tooltip}</title>}
            <rect
              x={tagX}
              y={tagY - 12}
              width={tagWidth}
              height={25}
              rx={4}
              fill={isHighlighted || isDraggingThis ? '#FEF2F2' : 'rgba(255,255,255,0.92)'}
              stroke={isHighlighted || isDraggingThis ? '#F5C2C2' : 'transparent'}
              strokeWidth={1}
              className="group-hover:stroke-[#CBD5E1] transition-colors"
            />
            <text
              x={connectLeftSide ? tipAttachX + 5 : tagX + tagWidth - 5}
              y={tagY - 1}
              textAnchor={connectLeftSide ? 'start' : 'end'}
              className="text-[9.5px] font-semibold fill-slate-800 select-none"
              style={{ fontFamily: 'var(--font-sans)' }}
            >
              {item.displayLabel}
            </text>
            <text
              x={connectLeftSide ? tipAttachX + 5 : tagX + tagWidth - 5}
              y={tagY + 9.5}
              textAnchor={connectLeftSide ? 'start' : 'end'}
              className="text-[8.5px] fill-slate-500 font-mono-tech select-none"
            >
              {item.displaySubLabel}
            </text>
          </g>
        </g>
      );
    });
  };

  // Precompute shared clean IRQ vertical corridor between UART and Timer (zero block overlap)
  const { irqTrunkX, cpuWbTapX, irqBusHighwayY } = computeIrqAndCpuTapX(blocks);

  return (
    <div className="relative flex-1 h-full overflow-hidden flex flex-col select-none">
      {/* Top-Left Floating Canvas Toolbar */}
      <div
        className="absolute top-3 left-3 z-20 flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="bg-white border border-[#D8DCE3] rounded-[5px] shadow-xs flex items-center p-0.5 gap-0.5">
          {(
            [
              { id: 'select', label: 'Select', icon: MousePointer },
              { id: 'pan', label: 'Pan', icon: Hand },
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
                  if (tool.id === 'bus') {
                    onSelectBus();
                  } else if (busSelected) {
                    onSelectBlock(null);
                  }
                  if (tool.id !== 'probe' && tool.id !== 'bus') {
                    setSelectedNetId(null);
                  }
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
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
        <div className="relative flex items-center bg-white border border-[#D8DCE3] rounded-[5px] shadow-xs">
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

      {/* Infinite Transform-Pannable & Wheel-Zoomable 16px Orthogonal Dotted Grid Viewport */}
      <div
        ref={viewportRef}
        onMouseDown={handleMouseDownViewport}
        onMouseMove={handleMouseMoveCanvas}
        onClick={handleCanvasBackgroundClick}
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDropFromLibrary}
        style={{
          backgroundSize: `${16 * scale}px ${16 * scale}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        className={`flex-1 overflow-hidden schematic-grid-bg relative ${
          panning
            ? 'cursor-grabbing'
            : spacePressed || toolMode === 'pan'
            ? 'cursor-grab'
            : 'cursor-default'
        }`}
      >
        <div
          data-canvas-bg="true"
          className="relative will-change-transform"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            transformOrigin: '0 0',
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
          }}
        >
            {/* SVG Layer: Rounded Wishbone Crossbar, Orthogonal Nets, Clean IRQ Corridor & Draggable Pin Tags */}
            <svg
              data-canvas-bg="true"
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              className="absolute inset-0 overflow-visible pointer-events-auto"
            >
              {/* CRG / PLL clock/reset dashed routes horizontally into CPU upper-left (no crossing!) */}
              {(() => {
                const crg = blocks.find((b) => b.blockType === 'crg_pll');
                const cpu = blocks.find((b) => isCpuBlockType(b.blockType));
                if (!crg || !cpu) return null;
                const pOsc = getPortPosition(crg, 'osc_27m');
                const pClk = getPortPosition(crg, 'sys_clk');
                const pRst = getPortPosition(crg, 'sys_rst');
                const clkPath = buildRoundedPath(
                  [
                    { x: pClk.x, y: pClk.y },
                    { x: pClk.x + 16, y: pClk.y },
                    { x: pClk.x + 16, y: cpu.y + 44 },
                    { x: cpu.x, y: cpu.y + 44 },
                  ],
                  5,
                );
                const rstPath = buildRoundedPath(
                  [
                    { x: pRst.x, y: pRst.y },
                    { x: pRst.x + 10, y: pRst.y },
                    { x: pRst.x + 10, y: cpu.y + 58 },
                    { x: cpu.x, y: cpu.y + 58 },
                  ],
                  5,
                );
                return (
                  <g className="pointer-events-none">
                    <line
                      x1={pOsc.x - 16}
                      y1={pOsc.y}
                      x2={pOsc.x}
                      y2={pOsc.y}
                      stroke="#D97706"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                    <polygon
                      points={`${pOsc.x - 6},${pOsc.y - 3} ${pOsc.x},${pOsc.y} ${pOsc.x - 6},${pOsc.y + 3}`}
                      fill="#D97706"
                    />
                    <path
                      d={clkPath}
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="1.15"
                      strokeDasharray="3 2"
                      strokeLinejoin="round"
                    />
                    <path
                      d={rstPath}
                      fill="none"
                      stroke="#94A3B8"
                      strokeWidth="1.15"
                      strokeDasharray="3 2"
                      strokeLinejoin="round"
                    />
                  </g>
                );
              })()}

              {/* Central Horizontal Thick Wishbone Interconnect Bus (Auto-extending, click -> Bus Properties) */}
              <g className="cursor-pointer" onClick={(e) => handleBusClick(e)}>
                <line
                  x1={busStartX}
                  y1={BUS_Y}
                  x2={busEndX}
                  y2={BUS_Y}
                  stroke="transparent"
                  strokeWidth="16"
                />
                <line
                  x1={busStartX}
                  y1={BUS_Y}
                  x2={busEndX}
                  y2={BUS_Y}
                  stroke={busSelected ? '#C43E3E' : '#1E3A5F'}
                  strokeWidth={busSelected ? '5' : '4.5'}
                  strokeLinecap="round"
                />
              </g>

              {/* Bus Drops with SMOOTH ROUNDED ELBOWS & Orthogonal Nets */}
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
                  const effSide = port ? getEffectivePortSide(blk, port) : 'left';
                  const tapStroke = isNetSelected || busSelected ? '#C43E3E' : '#1E3A5F';

                  if (effSide === 'bottom') {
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
                          strokeWidth={isNetSelected ? '3.5' : '3'}
                          strokeLinecap="round"
                        />
                        <rect
                          x={p.x - 3.5}
                          y={p.y - 3.5}
                          width="7"
                          height="7"
                          rx="1.5"
                          fill={tapStroke}
                        />
                      </g>
                    );
                  }

                  const isCpuMaster =
                    (blk.blockType === 'picorv32' || blk.blockType === 'vexriscv' || blk.blockType === 'serv') &&
                    portId === 'wb_master';
                  const tapX = isCpuMaster ? cpuWbTapX : p.x - 16;
                  const pts: Point[] =
                    effSide === 'right'
                      ? [
                          { x: p.x, y: p.y },
                          { x: p.x + 16, y: p.y },
                          { x: p.x + 16, y: BUS_Y },
                        ]
                      : isCpuMaster
                      ? [
                          { x: p.x, y: p.y },
                          { x: tapX, y: p.y },
                          { x: tapX, y: BUS_Y },
                        ]
                      : [
                          { x: tapX, y: BUS_Y },
                          { x: tapX, y: p.y },
                          { x: p.x, y: p.y },
                        ];
                  const pathD = buildRoundedPath(pts, isCpuMaster ? 6 : 9);

                  return (
                    <g
                      key={net.id}
                      className="cursor-pointer"
                      onClick={(e) => handleBusClick(e, net)}
                    >
                      <path d={pathD} fill="none" stroke="transparent" strokeWidth="12" />
                      <path
                        d={pathD}
                        fill="none"
                        stroke={tapStroke}
                        strokeWidth={isNetSelected ? '3.5' : '3'}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      <rect
                        x={p.x - 3.5}
                        y={p.y - 3.5}
                        width="7"
                        height="7"
                        rx="1.5"
                        fill={tapStroke}
                      />
                    </g>
                  );
                }

                // Point-to-point Signal / IRQ orthogonal routing strictly in open corridors (ZERO block crossings!)
                const fromBlk = blocks.find((b) => b.id === net.fromBlockId);
                const toBlk = blocks.find((b) => b.id === net.toBlockId);
                if (!fromBlk || !toBlk) return null;
                const p1 = getPortPosition(fromBlk, net.fromPortId);
                const p2 = getPortPosition(toBlk, net.toPortId);

                const isIrq = net.netType === 'irq';
                if (isIrq && isCpuBlockType(toBlk.blockType)) {
                  if (fromBlk.blockType === 'uart') {
                    // Direct clean vertical rise in open gap between UART and Timer up to CPU left interrupts[31:0]
                    const pts: Point[] = [
                      { x: p1.x, y: p1.y },
                      { x: irqTrunkX, y: p1.y },
                      { x: irqTrunkX, y: p2.y },
                      { x: p2.x, y: p2.y },
                    ];
                    const pathD = buildRoundedPath(pts, 7);
                    return (
                      <g
                        key={net.id}
                        className="cursor-pointer"
                        onClick={(e) => handleNetProbeClick(e, net)}
                      >
                        <path d={pathD} fill="none" stroke="transparent" strokeWidth="10" />
                        <path
                          d={pathD}
                          fill="none"
                          stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                          strokeWidth={isNetSelected ? '2.2' : '1.25'}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                        <circle
                          cx={p1.x}
                          cy={p1.y}
                          r="2.8"
                          fill="#FFFFFF"
                          stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                          strokeWidth="1.25"
                        />
                      </g>
                    );
                  }

                  // Timer IRQ: rise into open strip just below Wishbone bus (y=BUS_Y+26), join UART IRQ trunk cleanly
                  const gapRightX = p1.x + 12;
                  const pts: Point[] = [
                    { x: p1.x, y: p1.y },
                    { x: gapRightX, y: p1.y },
                    { x: gapRightX, y: irqBusHighwayY },
                    { x: irqTrunkX, y: irqBusHighwayY },
                  ];
                  const pathD = buildRoundedPath(pts, 7);
                  return (
                    <g
                      key={net.id}
                      className="cursor-pointer"
                      onClick={(e) => handleNetProbeClick(e, net)}
                    >
                      <path d={pathD} fill="none" stroke="transparent" strokeWidth="10" />
                      <path
                        d={pathD}
                        fill="none"
                        stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                        strokeWidth={isNetSelected ? '2.2' : '1.25'}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                      <circle
                        cx={p1.x}
                        cy={p1.y}
                        r="2.8"
                        fill="#FFFFFF"
                        stroke={isNetSelected ? '#C43E3E' : '#2563EB'}
                        strokeWidth="1.25"
                      />
                      {/* Clean junction dot merging Timer irq[1] into UART irq trunk */}
                      <circle
                        cx={irqTrunkX}
                        cy={irqBusHighwayY}
                        r="2.6"
                        fill={isNetSelected ? '#C43E3E' : '#2563EB'}
                      />
                    </g>
                  );
                }

                // Generic user-wired net with smooth rounded elbows
                const routeX = Math.round((p1.x + p2.x) / 2);
                const pts: Point[] = [
                  { x: p1.x, y: p1.y },
                  { x: routeX, y: p1.y },
                  { x: routeX, y: p2.y },
                  { x: p2.x, y: p2.y },
                ];
                const pathD = buildRoundedPath(pts, 7);
                return (
                  <g
                    key={net.id}
                    className="cursor-pointer"
                    onClick={(e) => handleNetProbeClick(e, net)}
                  >
                    <path d={pathD} fill="none" stroke="transparent" strokeWidth="10" />
                    <path
                      d={pathD}
                      fill="none"
                      stroke={isNetSelected ? '#C43E3E' : isIrq ? '#2563EB' : '#64748B'}
                      strokeWidth={isNetSelected ? '2.2' : '1.25'}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />
                    <circle
                      cx={p1.x}
                      cy={p1.y}
                      r="2.8"
                      fill="#FFFFFF"
                      stroke={isNetSelected ? '#C43E3E' : '#64748B'}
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
                const pathD = buildRoundedPath(
                  [
                    { x: p1.x, y: p1.y },
                    { x: wireHoverPos.x, y: p1.y },
                    { x: wireHoverPos.x, y: wireHoverPos.y },
                  ],
                  6,
                );
                return (
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#C43E3E"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                    strokeLinejoin="round"
                    className="pointer-events-none"
                  />
                );
              })()}

              {/* Draggable Off-Chip Physical Pin Tags */}
              {blocks.map((blk) => renderPinTagsForBlock(blk))}
            </svg>

            {/* Wishbone Bus Label Tag centered on dynamic bus span (Click -> auto Bus mode) */}
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => handleBusClick(e)}
              className={`absolute -translate-x-1/2 bg-white border px-2.5 py-0.5 text-[10.5px] font-semibold tracking-tight shadow-2xs whitespace-nowrap cursor-pointer transition-colors rounded-[4px] ${
                busSelected
                  ? 'border-[#C43E3E] text-[#C43E3E] bg-[#FEF2F2]'
                  : 'border-[#CBD5E1] text-[#1E293B] hover:border-[#C43E3E]'
              }`}
              style={{
                left: Math.round((busStartX + busEndX) / 2),
                top: BUS_Y - 12,
              }}
            >
              ==== LiteX Wishbone Interconnect (Crossbar) ====
            </button>

            {/* Schematic Blocks with Soft Border Radius matching mockup */}
            {blocks.map((block) => {
              const style = HEADER_STYLES[block.headerColor];
              const isSelected = block.id === selectedBlockId;
              const effH = getEffectiveBlockHeight(block);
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
                    height: effH,
                  }}
                  className={`absolute bg-white border rounded-[6px] overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.06)] ${
                    isSelected
                      ? 'border-[#C43E3E] ring-1 ring-[#C43E3E]/25'
                      : style.border
                  } flex flex-col cursor-move transition-opacity ${
                    dimmed ? 'opacity-35' : 'opacity-100'
                  }`}
                >
                  {/* Colored Header Bar */}
                  <div
                    className={`h-[26px] px-2.5 border-b ${style.headerBg} ${style.headerBorder} flex items-center justify-between shrink-0`}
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
                      <div className="mt-auto mb-1.5 inline-flex items-center gap-1 px-2 py-0.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-[4px] text-[#1D4ED8] text-[9.5px] font-medium whitespace-nowrap">
                        <Globe className="w-2.5 h-2.5 shrink-0" />
                        <span>{block.badgeText}</span>
                      </div>
                    )}

                    {/* Ports anchored cleanly inside dedicated bands (Click -> auto Wire mode) */}
                    {block.ports.map((port) => {
                      const topOffset = getPortYOffsetInBody(block, port.id) - 7;
                      const effSide = getEffectivePortSide(block, port);
                      const isWireSrc =
                        wireSource?.blockId === block.id && wireSource?.portId === port.id;

                      if (effSide === 'bottom') {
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

                      if (effSide === 'left') {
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

      {/* Bottom-Left Floating Zoom Controls (+, -, Fit, %) */}
      <div
        className="absolute bottom-3 left-3 z-20 bg-white border border-[#D8DCE3] rounded-[5px] shadow-xs flex flex-col items-center w-[38px] py-0.5"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => zoomAroundPoint(zoom + 10)}
          title="Zoom In (Scroll Up)"
          className="w-full h-[24px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <div className="w-5 border-t border-slate-100" />
        <button
          type="button"
          onClick={() => zoomAroundPoint(zoom - 10)}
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
          onClick={() => zoomAroundPoint(100)}
          title="Reset Zoom to 100%"
          className="w-full h-[22px] flex items-center justify-center text-[10px] font-mono-tech text-slate-600 hover:bg-slate-50"
        >
          {zoom}%
        </button>
      </div>
    </div>
  );
};
