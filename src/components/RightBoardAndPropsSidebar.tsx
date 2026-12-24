import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  Bell,
  Cable,
  ChevronDown,
  ChevronUp,
  Cpu,
  Lightbulb,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  PinMapping,
  SchematicBlock,
  SchematicNet,
  WishboneBusConfig,
  WishboneBusMetrics,
} from '../types/soc.ts';
import {
  TANG_NANO_9K_ALL_PINS,
  type TangNano9kBankInfo,
  getPropertySelectSchema,
  getTangNano9kBankInfo,
} from '../lib/propertyOptions.ts';
import { MAX_BUS_PADDING } from '../lib/wishboneBus.ts';

function getBankPalette(bank: 1 | 2 | 3) {
  if (bank === 1) {
    return { text: '#047857', stroke: '#10B981', ring: '#6EE7B7', dot: 'bg-[#10B981]' };
  }
  if (bank === 2) {
    return { text: '#0369A1', stroke: '#0EA5E9', ring: '#7DD3FC', dot: 'bg-[#0EA5E9]' };
  }
  return { text: '#B45309', stroke: '#D97706', ring: '#FCD34D', dot: 'bg-[#D97706]' };
}

function formatBankMeta(bi: TangNano9kBankInfo): string {
  const dieNote = bi.siliconBank !== bi.bank ? ` (die B${bi.siliconBank})` : '';
  return `Bank ${bi.bank}${dieNote} · ${bi.voltage} (${bi.ioStandard})`;
}

export type RightSidebarTab = 'board' | 'properties';

interface RightBoardAndPropsSidebarProps {
  activeTab: RightSidebarTab;
  onTabChange: (tab: RightSidebarTab) => void;
  selectedBlock: SchematicBlock | null;
  selectedNet?: SchematicNet | null;
  blocks?: SchematicBlock[];
  busSelected: boolean;
  busConfig: WishboneBusConfig;
  busMetrics: WishboneBusMetrics;
  pinMappings: PinMapping[];
  highlightedPinId: string | null;
  onSelectPin: (pin: PinMapping) => void;
  onUpdateBlockProperty: (
    blockId: string,
    key: string,
    value: string | number | boolean,
  ) => void;
  onUpdateBusConfig: (patch: Partial<WishboneBusConfig>) => void;
  onUpdatePinPackage: (pinId: string, packagePin: string) => void;
}

const TANG_NANO_9K_IMG = '/assets/boards/sipeed_tang_nano_9k_rot180.webp';

const PIN_DISPLAY_ORDER: Record<string, number> = {
  pin_uart_tx: 1,
  pin_uart_rx: 2,
  pin_pwm_0: 3,
  pin_led_0: 4,
  pin_led_1: 5,
  pin_led_2: 6,
  pin_led_3: 7,
  pin_led_4: 8,
  pin_led_5: 9,
  pin_led_6: 10,
  pin_led_7: 11,
};

/**
 * Sub-pixel measured through-hole centers from /assets/boards/sipeed_tang_nano_9k_rot180.webp
 * (1214x3392, USB-C + S2/S1 at TOP, HDMI at BOTTOM) projected onto SVG viewBox centered at x=134.
 * Labels match official Sipeed Tang Nano 9K Pin Definition diagram.
 */
interface BoardHoleCoord {
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly isPower?: 'power' | 'gnd';
}

const LEFT_HEADER_HOLES: ReadonlyArray<BoardHoleCoord> = [
  { x: 106.86, y: 17.24, label: '38' },
  { x: 106.82, y: 23.4, label: '37' },
  { x: 106.83, y: 29.51, label: '36' },
  { x: 106.86, y: 35.65, label: '39' },
  { x: 106.87, y: 41.82, label: '25' },
  { x: 106.89, y: 47.96, label: '26' },
  { x: 106.93, y: 54.09, label: '27' },
  { x: 106.91, y: 60.16, label: '28' },
  { x: 106.95, y: 66.27, label: '29' },
  { x: 106.97, y: 72.43, label: '30' },
  { x: 106.99, y: 78.47, label: '33' },
  { x: 107.0, y: 84.6, label: '34' },
  { x: 107.03, y: 90.72, label: '40' },
  { x: 107.03, y: 96.8, label: '35' },
  { x: 107.03, y: 102.86, label: '41' },
  { x: 107.08, y: 108.93, label: '42' },
  { x: 107.06, y: 115.05, label: '51' },
  { x: 107.1, y: 121.1, label: '53' },
  { x: 107.13, y: 127.13, label: '54' },
  { x: 107.12, y: 133.2, label: '55' },
  { x: 107.17, y: 139.32, label: '56' },
  { x: 107.19, y: 145.37, label: '57' },
  { x: 107.19, y: 151.38, label: '68' },
  { x: 107.21, y: 157.47, label: '69' },
];

const RIGHT_HEADER_HOLES: ReadonlyArray<BoardHoleCoord> = [
  { x: 160.9, y: 17.55, label: '63' },
  { x: 160.96, y: 23.62, label: '86' },
  { x: 160.97, y: 29.71, label: '85' },
  { x: 160.95, y: 35.81, label: '84' },
  { x: 160.95, y: 41.92, label: '83' },
  { x: 160.97, y: 48.01, label: '82' },
  { x: 160.95, y: 54.05, label: '81' },
  { x: 160.95, y: 60.09, label: '80' },
  { x: 160.99, y: 66.22, label: '79' },
  { x: 160.97, y: 72.26, label: '77' },
  { x: 160.96, y: 78.27, label: '76' },
  { x: 161.0, y: 84.37, label: '75' },
  { x: 160.99, y: 90.36, label: '74' },
  { x: 161.0, y: 96.4, label: '73' },
  { x: 161.01, y: 102.43, label: '72' },
  { x: 161.0, y: 108.48, label: '71' },
  { x: 161.03, y: 114.53, label: '70' },
  { x: 161.04, y: 120.49, label: '5V', isPower: 'power' },
  { x: 161.03, y: 126.49, label: '48' },
  { x: 161.05, y: 132.51, label: '49' },
  { x: 161.06, y: 138.53, label: '31' },
  { x: 161.06, y: 144.55, label: '32' },
  { x: 161.05, y: 150.57, label: 'GND', isPower: 'gnd' },
  { x: 161.1, y: 156.58, label: '3V3', isPower: 'power' },
];

interface OnboardPinTarget {
  readonly x: number;
  readonly y: number;
  readonly side: 'left' | 'right';
  readonly desc: string;
}

/** Real internal PCB components measured on sipeed_tang_nano_9k_rot180.webp (not exposed on side headers) */
const ONBOARD_PIN_TARGETS: Record<string, OnboardPinTarget> = {
  '4': { x: 113.6, y: 22.27, side: 'left', desc: 'Onboard Button S2' },
  '3': { x: 154.18, y: 22.27, side: 'right', desc: 'Onboard Button S1' },
  // Slightly staggered X inside the BL702 IC package so vertical traces never overlap or cross (17 TX sits above 18 RX)
  '18': { x: 118.4, y: 43.4, side: 'left', desc: 'Onboard BL702 UART RX' },
  '17': { x: 121.6, y: 39.8, side: 'left', desc: 'Onboard BL702 UART TX' },
  '10': { x: 124.29, y: 56.54, side: 'right', desc: 'Onboard LED0' },
  '11': { x: 127.8, y: 56.54, side: 'right', desc: 'Onboard LED1' },
  '13': { x: 131.48, y: 56.54, side: 'right', desc: 'Onboard LED2' },
  '14': { x: 135.15, y: 56.54, side: 'right', desc: 'Onboard LED3' },
  '15': { x: 138.77, y: 56.54, side: 'right', desc: 'Onboard LED4' },
  '16': { x: 142.33, y: 56.54, side: 'right', desc: 'Onboard LED5' },
  '47': { x: 137.0, y: 124.2, side: 'right', desc: 'Onboard 8-pin SPI LCD FPC RST' },
};

const ONBOARD_FIRST_Y = -3.8;
const ONBOARD_ROW_GAP = 8.4;
const ONBOARD_TOP_EXTRA = 7.4;

interface ResolvedBoardCallout {
  pin: PinMapping;
  pins: PinMapping[];
  pinDigits: string;
  side: 'left' | 'right';
  targetX: number;
  targetY: number;
  calloutY: number;
  kind: 'header' | 'onboard';
  tooltip: string;
}

function resolveBoardPinCallouts(pins: ReadonlyArray<PinMapping>): {
  callouts: ResolvedBoardCallout[];
  usedLeftHoles: Set<number>;
  usedRightHoles: Set<number>;
  topPad: number;
} {
  const usedLeftHoles = new Set<number>();
  const usedRightHoles = new Set<number>();
  const callouts: ResolvedBoardCallout[] = [];
  const calloutByDigits = new Map<string, ResolvedBoardCallout>();

  for (const pin of pins) {
    const digits = pin.packagePin.replace(/[^0-9]/g, '');

    // If another signal is already assigned to this exact physical FPGA pin,
    // keep it anchored on the REAL contested pin (never redirect to spare holes like P86-P80!).
    const existing = digits ? calloutByDigits.get(digits) : undefined;
    if (existing) {
      existing.pins.push(pin);
      const bi = getTangNano9kBankInfo(digits);
      existing.tooltip = `Pin ${digits} · ${formatBankMeta(bi)} · CONFLICT (${existing.pins.length}×): ${existing.pins.map((p) => p.pinLabel).join(', ')}`;
      continue;
    }

    // 1. Exact physical header match (checks BOTH sides so remapped pins move to their real header!)
    const leftIdx = LEFT_HEADER_HOLES.findIndex((h) => !h.isPower && h.label === digits);
    if (leftIdx !== -1) {
      const h = LEFT_HEADER_HOLES[leftIdx];
      const bi = getTangNano9kBankInfo(digits);
      usedLeftHoles.add(leftIdx);
      const entry: ResolvedBoardCallout = {
        pin,
        pins: [pin],
        pinDigits: digits,
        side: 'left',
        targetX: h.x,
        targetY: h.y,
        calloutY: h.y,
        kind: 'header',
        tooltip: `Pin ${digits} (${pin.pinLabel}) · Header · ${formatBankMeta(bi)}`,
      };
      callouts.push(entry);
      calloutByDigits.set(digits, entry);
      continue;
    }

    const rightIdx = RIGHT_HEADER_HOLES.findIndex((h) => !h.isPower && h.label === digits);
    if (rightIdx !== -1) {
      const h = RIGHT_HEADER_HOLES[rightIdx];
      const bi = getTangNano9kBankInfo(digits);
      usedRightHoles.add(rightIdx);
      const entry: ResolvedBoardCallout = {
        pin,
        pins: [pin],
        pinDigits: digits,
        side: 'right',
        targetX: h.x,
        targetY: h.y,
        calloutY: h.y,
        kind: 'header',
        tooltip: `Pin ${digits} (${pin.pinLabel}) · Header · ${formatBankMeta(bi)}`,
      };
      callouts.push(entry);
      calloutByDigits.set(digits, entry);
      continue;
    }

    // 2. Real onboard-only PCB component (SMD LEDs, BL702 UART, S1/S2 buttons, SPILCD RST)
    const onboard = ONBOARD_PIN_TARGETS[digits];
    if (onboard) {
      const bi = getTangNano9kBankInfo(digits);
      const entry: ResolvedBoardCallout = {
        pin,
        pins: [pin],
        pinDigits: digits,
        side: onboard.side,
        targetX: onboard.x,
        targetY: onboard.y,
        calloutY: ONBOARD_FIRST_Y,
        kind: 'onboard',
        tooltip: `Pin ${digits} (${pin.pinLabel}) · ${onboard.desc} · ${formatBankMeta(bi)}`,
      };
      callouts.push(entry);
      calloutByDigits.set(digits, entry);
      continue;
    }

    // 3. Fallback: non-power spare hole on pin's preferred side (only for unrecognized/non-board pin labels)
    const holes = pin.side === 'right' ? RIGHT_HEADER_HOLES : LEFT_HEADER_HOLES;
    const usedSet = pin.side === 'right' ? usedRightHoles : usedLeftHoles;
    const freeIdx = holes.findIndex((h, hi) => !h.isPower && !usedSet.has(hi));
    if (freeIdx !== -1) {
      const h = holes[freeIdx];
      const bi = getTangNano9kBankInfo(digits || h.label);
      usedSet.add(freeIdx);
      const entry: ResolvedBoardCallout = {
        pin,
        pins: [pin],
        pinDigits: digits || h.label,
        side: pin.side,
        targetX: h.x,
        targetY: h.y,
        calloutY: h.y,
        kind: 'header',
        tooltip: `Pin ${digits || h.label} (${pin.pinLabel}) · ${formatBankMeta(bi)}`,
      };
      callouts.push(entry);
      if (digits) calloutByDigits.set(digits, entry);
    }
  }

  // Fan onboard callouts vertically ABOVE the top PCB edge with zero crossing:
  // - Left side bends left: outermost-left X gets lowest Y, innermost-right X gets highest Y.
  // - Right side bends right: outermost-right X gets lowest Y, innermost-left X gets highest Y.
  const leftOnboard = callouts
    .filter((c) => c.kind === 'onboard' && c.side === 'left')
    .sort((a, b) => a.targetX - b.targetX);
  leftOnboard.forEach((c, idx) => {
    c.calloutY = ONBOARD_FIRST_Y - idx * ONBOARD_ROW_GAP;
  });

  const rightOnboard = callouts
    .filter((c) => c.kind === 'onboard' && c.side === 'right')
    .sort((a, b) => b.targetX - a.targetX);
  rightOnboard.forEach((c, idx) => {
    c.calloutY = ONBOARD_FIRST_Y - idx * ONBOARD_ROW_GAP;
  });

  const maxOnboardRows = Math.max(leftOnboard.length, rightOnboard.length);
  const topPad =
    maxOnboardRows > 0
      ? Math.ceil(Math.abs(ONBOARD_FIRST_Y) + (maxOnboardRows - 1) * ONBOARD_ROW_GAP + ONBOARD_TOP_EXTRA)
      : 0;

  return { callouts, usedLeftHoles, usedRightHoles, topPad };
}

function getPinCalloutTag(pin: PinMapping): string {
  const sig = pin.signalName.toUpperCase();
  if (sig === 'TX' || sig === 'RX' || sig === 'MOSI' || sig === 'MISO' || sig === 'SCLK' || sig === 'CLK' || sig === 'SCL' || sig === 'SDA' || sig === 'DOUT' || sig === 'R' || sig === 'G' || sig === 'B' || sig === 'A') {
    return sig;
  }
  if (sig === 'CS_N') return 'CS';
  if (sig === 'BCLK') return 'BCK';
  if (sig === 'LRCLK') return 'LRC';
  if (sig === 'SDATA') return 'DAT';
  if (sig === 'CLK_P') return 'CK+';
  if (sig === 'CLK_N') return 'CK-';
  if (sig === 'DATA0_P') return 'D0+';
  if (sig === 'DATA0_N') return 'D0-';
  if (sig === 'DATA1_P') return 'D1+';
  if (sig === 'DATA1_N') return 'D1-';
  if (sig === 'DATA2_P') return 'D2+';
  if (sig === 'DATA2_N') return 'D2-';
  if (sig === 'PWM_OUT') return 'PWM';
  if (sig === 'SERVO_OUT') return 'SRV';
  if (sig === 'BUZ_OUT') return 'BUZ';
  if (sig === 'SIG_IN') return 'FRQ';
  if (sig === 'IRQ_IN') return 'IRQ';
  if (sig === 'DE' || sig === 'BL' || sig === 'DC' || sig === 'RS' || sig === 'DIN' || /^[RGB][0-7]$/.test(sig)) return sig;
  if (sig === 'HSYNC') return 'HS';
  if (sig === 'VSYNC') return 'VS';
  if (sig === 'RST_N' || sig === 'RST') return 'RST';
  if (pin.pinLabel.startsWith('Pin_LED_')) return pin.pinLabel.replace('Pin_', '').replace('_', '');
  return pin.signalName.slice(0, 6);
}

const TANG_NANO_9K_ONBOARD_LED_PINS = new Set(['10', '11', '13', '14', '15', '16']);

function isOnboardLedPin(pin: PinMapping): boolean {
  const pkgDigits = pin.packagePin.replace(/[^0-9]/g, '');
  return (
    TANG_NANO_9K_ONBOARD_LED_PINS.has(pkgDigits) &&
    (pin.iconKind === 'led' || pin.iconKind === 'gpio')
  );
}

function getPinTypeLabel(pin: PinMapping): string {
  if (isOnboardLedPin(pin)) return 'Onboard LED';
  switch (pin.iconKind) {
    case 'uart':
      return 'UART';
    case 'pwm':
      return 'PWM';
    case 'spi':
      return 'SPI';
    case 'i2c':
      return 'I2C';
    case 'irq':
      return 'IRQ';
    default:
      return 'GPIO';
  }
}

function getPinCalloutColor(pin: PinMapping): string {
  if (isOnboardLedPin(pin)) return '#D97706';
  switch (pin.iconKind) {
    case 'uart':
      return '#059669';
    case 'pwm':
      return '#0D9488';
    case 'spi':
      return '#2563EB';
    case 'i2c':
      return '#7C3AED';
    case 'irq':
      return '#E11D48';
    default:
      return '#64748B';
  }
}

function renderPinRowIcon(pin: PinMapping): React.ReactNode {
  if (isOnboardLedPin(pin)) {
    return <Lightbulb className="w-3.5 h-3.5 text-[#D97706]" />;
  }
  switch (pin.iconKind) {
    case 'uart':
      return <Cable className="w-3.5 h-3.5 text-[#059669]" />;
    case 'pwm':
      return <Activity className="w-3.5 h-3.5 text-[#0D9488]" />;
    case 'spi':
      return <ArrowRightLeft className="w-3.5 h-3.5 text-[#2563EB]" />;
    case 'i2c':
      return <Repeat className="w-3.5 h-3.5 text-[#7C3AED]" />;
    case 'irq':
      return <Bell className="w-3.5 h-3.5 text-[#E11D48]" />;
    default:
      return <Cpu className="w-3.5 h-3.5 text-[#64748B]" />;
  }
}

function renderPinSvgIcon(
  pin: PinMapping,
  x: number,
  y: number,
  size: number,
  colorOverride?: string,
): React.ReactNode {
  const color = colorOverride ?? getPinCalloutColor(pin);
  const props = { x, y, width: size, height: size, color, strokeWidth: 2 };
  if (isOnboardLedPin(pin)) return <Lightbulb {...props} />;
  switch (pin.iconKind) {
    case 'uart':
      return <Cable {...props} />;
    case 'pwm':
      return <Activity {...props} />;
    case 'spi':
      return <ArrowRightLeft {...props} />;
    case 'i2c':
      return <Repeat {...props} />;
    case 'irq':
      return <Bell {...props} />;
    default:
      return <Cpu {...props} />;
  }
}

export const RightBoardAndPropsSidebar: React.FC<RightBoardAndPropsSidebarProps> = ({
  activeTab,
  onTabChange,
  selectedBlock,
  selectedNet = null,
  blocks = [],
  busSelected,
  busConfig,
  busMetrics,
  pinMappings,
  highlightedPinId,
  onSelectPin,
  onUpdateBlockProperty,
  onUpdateBusConfig,
  onUpdatePinPackage,
}) => {
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const [busLengthDraft, setBusLengthDraft] = useState<string>(String(busMetrics.currentLength));

  const BASE_STAGE_W = 268;
  const BASE_STAGE_H = 196;
  const BASE_IMG_H = 186;
  const SIDEBAR_DEFAULT_WIDTH = 300;
  const SIDEBAR_MIN_WIDTH = 260;
  const SIDEBAR_MAX_WIDTH = 640;
  const DEFAULT_BOARD_HEIGHT = 276;
  const MIN_BOARD_HEIGHT = 170;
  const MIN_PINOUT_AREA_HEIGHT = 88;
  const BOARD_MIN_ZOOM = 0.75;
  const BOARD_MAX_ZOOM = 6;

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('soc_studio_right_sidebar_width'));
      if (Number.isFinite(saved) && saved >= SIDEBAR_MIN_WIDTH && saved <= SIDEBAR_MAX_WIDTH) {
        return Math.round(saved);
      }
    } catch {
      // ignore storage errors
    }
    return SIDEBAR_DEFAULT_WIDTH;
  });
  const [boardHeight, setBoardHeight] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('soc_studio_board_viewport_height'));
      if (Number.isFinite(saved) && saved >= MIN_BOARD_HEIGHT && saved <= 1200) {
        return Math.round(saved);
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_BOARD_HEIGHT;
  });
  const [pinoutCollapsed, setPinoutCollapsed] = useState(false);
  const [isResizingWidth, setIsResizingWidth] = useState(false);
  const [isResizingHeight, setIsResizingHeight] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({
    w: SIDEBAR_DEFAULT_WIDTH,
    h: DEFAULT_BOARD_HEIGHT,
  });

  const [boardZoom, setBoardZoom] = useState(1);
  const [boardPan, setBoardPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanningBoard, setIsPanningBoard] = useState(false);
  const boardTabRef = useRef<HTMLDivElement | null>(null);
  const boardViewportRef = useRef<HTMLDivElement | null>(null);
  const widthResizeRef = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);
  const heightResizeRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
  } | null>(null);
  const boardPanRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const boardZoomStateRef = useRef<{
    zoom: number;
    pan: { x: number; y: number };
    viewportW: number;
    viewportH: number;
    stageW: number;
    stageH: number;
  }>({
    zoom: 1,
    pan: { x: 0, y: 0 },
    viewportW: SIDEBAR_DEFAULT_WIDTH,
    viewportH: DEFAULT_BOARD_HEIGHT,
    stageW: BASE_STAGE_W,
    stageH: BASE_STAGE_H,
  });
  const suppressPinClickRef = useRef(false);

  const orderedPins = [...pinMappings].sort(
    (a, b) => (PIN_DISPLAY_ORDER[a.id] ?? 99) - (PIN_DISPLAY_ORDER[b.id] ?? 99),
  );
  const pinUsageByPkg = new Map<string, PinMapping[]>();
  for (const p of orderedPins) {
    const digits = p.packagePin.replace(/[^0-9]/g, '');
    if (!digits) continue;
    const list = pinUsageByPkg.get(digits) ?? [];
    list.push(p);
    pinUsageByPkg.set(digits, list);
  }
  const crgBlock = blocks?.find((b) => b.blockType === 'crg_pll');
  const crgResetSource = String(crgBlock?.properties['Reset Source'] ?? 'Pin 3 (S1)');
  const crgResetPin = crgResetSource.includes('POR')
    ? null
    : crgResetSource.includes('S2')
      ? '4'
      : '3';
  const crgResetLabel = crgResetPin === '4' ? 'CRG Reset (S2)' : 'CRG Reset (S1)';
  const conflictLabelByPkg = new Map<string, string[]>();
  for (const [pkg, list] of pinUsageByPkg.entries()) {
    const labels = list.map((p) => p.pinLabel);
    if (crgResetPin && pkg === crgResetPin) {
      labels.unshift(crgResetLabel);
    }
    if (labels.length > 1) {
      conflictLabelByPkg.set(pkg, labels);
    }
  }
  const conflictPkgList = [...conflictLabelByPkg.entries()];
  const conflictPkgSet = new Set(conflictPkgList.map(([pkg]) => pkg));
  const resolvedBoard = resolveBoardPinCallouts(orderedPins);
  const totalStageBaseH = BASE_STAGE_H + resolvedBoard.topPad;

  const fitScale = Math.max(
    0.75,
    Math.min(
      Math.max(120, viewportSize.w - 10) / BASE_STAGE_W,
      Math.max(120, viewportSize.h - 14) / totalStageBaseH,
    ),
  );
  const stageW = Math.round(BASE_STAGE_W * fitScale * boardZoom);
  const stageH = Math.round(totalStageBaseH * fitScale * boardZoom);
  const imgH = Math.round(BASE_IMG_H * fitScale * boardZoom);
  const imgTopPct = (((BASE_STAGE_H - BASE_IMG_H) / 2 + resolvedBoard.topPad) / totalStageBaseH) * 100;
  const imgHeightPct = (BASE_IMG_H / totalStageBaseH) * 100;

  boardZoomStateRef.current = {
    zoom: boardZoom,
    pan: boardPan,
    viewportW: viewportSize.w,
    viewportH: viewportSize.h,
    stageW,
    stageH,
  };

  useEffect(() => {
    try {
      localStorage.setItem('soc_studio_right_sidebar_width', String(sidebarWidth));
    } catch {
      // ignore storage errors
    }
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      localStorage.setItem('soc_studio_board_viewport_height', String(boardHeight));
    } catch {
      // ignore storage errors
    }
  }, [boardHeight]);

  useEffect(() => {
    const el = boardViewportRef.current;
    if (!el || activeTab !== 'board') return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ w: rect.width, h: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab, pinoutCollapsed]);

  const handleWidthResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    widthResizeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth: sidebarWidth,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsResizingWidth(true);
  };

  const handleWidthResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = widthResizeRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const maxAllowed = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - 320),
    );
    const nextWidth = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(maxAllowed, Math.round(drag.startWidth + (drag.startX - e.clientX))),
    );
    setSidebarWidth(nextWidth);
  };

  const handleWidthResizeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = widthResizeRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    widthResizeRef.current = null;
    setIsResizingWidth(false);
  };

  const handleHeightResizeDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const currentH = boardViewportRef.current?.getBoundingClientRect().height ?? boardHeight;
    heightResizeRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startHeight: currentH,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsResizingHeight(true);
  };

  const handleHeightResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = heightResizeRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const containerH = boardTabRef.current?.getBoundingClientRect().height ?? 600;
    const maxH = Math.max(MIN_BOARD_HEIGHT, containerH - 28 - MIN_PINOUT_AREA_HEIGHT);
    const rawNext = Math.round(drag.startHeight + (e.clientY - drag.startY));
    if (rawNext > maxH + 30) {
      setPinoutCollapsed(true);
      setBoardHeight(Math.max(MIN_BOARD_HEIGHT, Math.round(containerH - 60)));
    } else {
      setPinoutCollapsed(false);
      setBoardHeight(Math.max(MIN_BOARD_HEIGHT, Math.min(maxH, rawNext)));
    }
  };

  const handleHeightResizeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = heightResizeRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    heightResizeRef.current = null;
    setIsResizingHeight(false);
  };

  const clampBoardPan = (x: number, y: number, zoom: number) => {
    const state = boardZoomStateRef.current;
    const maxX = Math.max(100, state.viewportW * 0.45 + state.stageW * 0.35 * (zoom > 1 ? 1 : 0.4));
    const maxY = Math.max(90, state.viewportH * 0.45 + state.stageH * 0.35 * (zoom > 1 ? 1 : 0.4));
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };

  const applyBoardZoom = (nextZoomRaw: number, focalX = 0, focalY = 0) => {
    const { zoom: prevZoom, pan: prevPan } = boardZoomStateRef.current;
    const nextZoom = Math.max(BOARD_MIN_ZOOM, Math.min(BOARD_MAX_ZOOM, Number(nextZoomRaw.toFixed(2))));
    if (nextZoom === prevZoom) return;
    const ratio = nextZoom / prevZoom;
    const nextX = focalX - (focalX - prevPan.x) * ratio;
    const nextY = focalY - (focalY - prevPan.y) * ratio;
    setBoardZoom(nextZoom);
    setBoardPan(clampBoardPan(nextX, nextY, nextZoom));
  };

  const resetBoardView = () => {
    setBoardZoom(1);
    setBoardPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    const el = boardViewportRef.current;
    if (!el || activeTab !== 'board') return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const focalX = e.clientX - (rect.left + rect.width / 2);
      const focalY = e.clientY - (rect.top + rect.height / 2);
      const step = Math.abs(e.deltaY) < 40 ? 1.08 : 1.18;
      const factor = e.deltaY < 0 ? step : 1 / step;
      applyBoardZoom(boardZoomStateRef.current.zoom * factor, focalX, focalY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [activeTab, pinoutCollapsed]);

  const handleBoardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-board-control="true"]')) return;
    boardPanRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: boardPan.x,
      originY: boardPan.y,
      moved: false,
    };
    suppressPinClickRef.current = false;
  };

  const handleBoardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = boardPanRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      suppressPinClickRef.current = true;
      setIsPanningBoard(true);
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    }
    if (drag.moved) {
      setBoardPan(clampBoardPan(drag.originX + dx, drag.originY + dy, boardZoom));
    }
  };

  const handleBoardPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = boardPanRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const didMove = drag.moved;
    boardPanRef.current = null;
    setIsPanningBoard(false);
    if (didMove) {
      window.setTimeout(() => {
        suppressPinClickRef.current = false;
      }, 0);
    }
  };

  const handleBoardPinClick = (groupedPins: PinMapping[]) => {
    if (suppressPinClickRef.current || groupedPins.length === 0) return;
    if (groupedPins.length === 1) {
      onSelectPin(groupedPins[0]);
      return;
    }
    const curIdx = groupedPins.findIndex((p) => p.id === highlightedPinId);
    const nextPin = groupedPins[(curIdx + 1) % groupedPins.length];
    onSelectPin(nextPin);
  };

  useEffect(() => {
    setBusLengthDraft(String(busMetrics.currentLength));
  }, [busMetrics.currentLength]);

  const commitBusLength = (rawStr: string) => {
    const raw = Number(rawStr);
    const nextLen = Number.isFinite(raw)
      ? Math.max(busMetrics.compactLength, Math.round(raw))
      : busMetrics.compactLength;
    setBusLengthDraft(String(nextLen));
    onUpdateBusConfig({
      autoFit: false,
      manualLength: nextLen,
    });
  };

  const selectedFromBlock = selectedNet
    ? blocks.find((b) => b.id === selectedNet.fromBlockId)
    : undefined;
  const selectedToBlock = selectedNet
    ? blocks.find((b) => b.id === selectedNet.toBlockId)
    : undefined;

  return (
    <aside
      style={{ width: `${sidebarWidth}px` }}
      className="relative bg-white border-l border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-visible"
    >
      {/* Vertical Left-Edge Resize Handle: drag left to widen sidebar */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize right sidebar"
        title="Drag to resize sidebar · Double-click to reset"
        onPointerDown={handleWidthResizeDown}
        onPointerMove={handleWidthResizeMove}
        onPointerUp={handleWidthResizeEnd}
        onPointerCancel={handleWidthResizeEnd}
        onDoubleClick={() => setSidebarWidth(SIDEBAR_DEFAULT_WIDTH)}
        className="absolute top-0 bottom-0 -left-[4px] w-[8px] z-30 cursor-col-resize group flex items-center justify-center touch-none"
      >
        <div
          className={`w-[2px] h-full transition-colors ${
            isResizingWidth
              ? 'bg-[#CE3B34]'
              : 'bg-transparent group-hover:bg-[#CE3B34]/60'
          }`}
        />
      </div>

      {/* Top Tab Bar: Board View (default) | Properties */}
      <div className="h-[36px] px-2 border-b border-[#ECEEF2] bg-[#FAFAFC] grid grid-cols-2 shrink-0">
        <button
          type="button"
          onClick={() => onTabChange('board')}
          className={`h-full flex items-center justify-center gap-1.5 text-[12px] border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'board'
              ? 'border-[#CE3B34] text-slate-900 font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Cpu className="w-3.5 h-3.5 shrink-0" />
          <span>Board View</span>
          <span className="text-[10.5px] font-mono-tech text-slate-400 tabular-nums">
            ({orderedPins.length})
          </span>
        </button>
        <button
          type="button"
          onClick={() => onTabChange('properties')}
          className={`h-full flex items-center justify-center gap-1.5 text-[12px] border-b-2 transition-colors whitespace-nowrap ${
            activeTab === 'properties'
              ? 'border-[#CE3B34] text-slate-900 font-semibold'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>Properties</span>
        </button>
      </div>

      {/* Tab 1: Full-Height Board View */}
      {activeTab === 'board' && (
        <div ref={boardTabRef} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {conflictPkgList.length > 0 && (
            <div
              className="px-2.5 py-1.5 bg-[#FEF2F2] border-b border-[#FECACA] flex items-start gap-1.5 text-[10.5px] leading-tight text-[#991B1B] shrink-0"
              title={conflictPkgList
                .map(([pkg, labels]) => `P${pkg}: ${labels.join(', ')}`)
                .join('\n')}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-[#DC2626] shrink-0 mt-[1px]" />
              <span className="truncate">
                <strong>{conflictPkgList.length} pin conflict{conflictPkgList.length > 1 ? 's' : ''}:</strong>{' '}
                {conflictPkgList
                  .slice(0, 4)
                  .map(([pkg]) => `P${pkg}`)
                  .join(', ')}
                {conflictPkgList.length > 4 ? ` +${conflictPkgList.length - 4} more` : ''}
              </span>
            </div>
          )}
          {/* Real Top-Down Sipeed Tang Nano 9K Hardware Photo rendered at true pixel size (no GPU scale blur) */}
          <div
            style={pinoutCollapsed ? undefined : { height: `${boardHeight}px` }}
            className={`bg-white relative overflow-hidden flex flex-col ${
              pinoutCollapsed ? 'flex-1 min-h-[170px]' : 'shrink-0'
            }`}
          >
            <div
              ref={boardViewportRef}
              onPointerDown={handleBoardPointerDown}
              onPointerMove={handleBoardPointerMove}
              onPointerUp={handleBoardPointerEnd}
              onPointerCancel={handleBoardPointerEnd}
              onDoubleClick={resetBoardView}
              title="Scroll to zoom · Drag to pan · Double-click to reset"
              className={`relative flex-1 w-full min-h-0 overflow-hidden flex items-center justify-center touch-none ${
                isPanningBoard ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div
                className="relative flex items-start justify-center shrink-0"
                style={{
                  width: `${stageW}px`,
                  height: `${stageH}px`,
                  transform: `translate(${Math.round(boardPan.x)}px, ${Math.round(boardPan.y)}px)`,
                }}
              >
                {!imgError ? (
                  <img
                    src={TANG_NANO_9K_IMG}
                    alt="Sipeed Tang Nano 9K GW1NR-9C top-down PCB"
                    draggable={false}
                    onError={() => setImgError(true)}
                    style={{
                      position: 'absolute',
                      top: `${imgTopPct}%`,
                      height: `${imgHeightPct}%`,
                      width: 'auto',
                    }}
                    className="max-w-none pointer-events-none select-none"
                  />
                ) : (
                  <div
                    style={{
                      position: 'absolute',
                      top: `${imgTopPct}%`,
                      width: `${Math.round(imgH * (1214 / 3392))}px`,
                      height: `${imgHeightPct}%`,
                    }}
                    className="bg-[#181A1F] border border-slate-600 rounded-[4px] flex flex-col items-center justify-center text-[10px] text-slate-300 font-mono-tech"
                  >
                    <span>Tang Nano 9K</span>
                    <span className="text-[9px] text-slate-400">GW1NR-9C</span>
                  </div>
                )}

                {/* Crisp Vector Pin Header Overlay: FPGA pin numbers + vertical-up onboard component callouts */}
                {(() => {
                  const { callouts, usedLeftHoles, usedRightHoles, topPad } = resolvedBoard;
                  const leftCallouts = callouts.filter((c) => c.side === 'left');
                  const rightCallouts = callouts.filter((c) => c.side === 'right');
                  const denseHeader =
                    Math.max(
                      leftCallouts.filter((c) => c.kind === 'header').length,
                      rightCallouts.filter((c) => c.kind === 'header').length,
                    ) > 10;
                  const activeFontSize = denseHeader ? 4.6 : 6.0;
                  const activeIconSize = denseHeader ? 4.8 : 5.8;

                  return (
                    <svg
                      width={stageW}
                      height={stageH}
                      viewBox={`0 ${-topPad} 268 ${totalStageBaseH}`}
                      className="absolute inset-0 pointer-events-auto"
                      role="img"
                      aria-label="Tang Nano 9K FPGA pin map"
                    >
                      {/* Inactive Left Through-Holes — staggered compact FPGA pin numbers colored by Bank */}
                      {LEFT_HEADER_HOLES.map((hole, idx) => {
                        if (usedLeftHoles.has(idx)) return null;
                        const isOuter = idx % 2 === 1;
                        const lineStartX = isOuter ? 81.5 : 95.0;
                        const labelX = lineStartX - 1.3;
                        const bankInfo = hole.isPower ? null : getTangNano9kBankInfo(hole.label);
                        const palette = bankInfo ? getBankPalette(bankInfo.bank) : null;
                        const textFill =
                          hole.isPower === 'power'
                            ? '#DC2626'
                            : hole.isPower === 'gnd'
                              ? '#334155'
                              : palette!.text;
                        return (
                          <g key={`lh_${idx}`} className="pointer-events-none">
                            <title>
                              {hole.isPower
                                ? `${hole.label} rail`
                                : `FPGA Pin ${hole.label} (inactive) · ${formatBankMeta(bankInfo!)}`}
                            </title>
                            <line
                              x1={lineStartX}
                              y1={hole.y}
                              x2={hole.x - 2.15}
                              y2={hole.y}
                              stroke={hole.isPower === 'power' ? '#EF4444' : palette ? palette.stroke : '#94A3B8'}
                              strokeOpacity={hole.isPower === 'power' ? 0.48 : 0.48}
                              strokeWidth="0.42"
                              strokeDasharray="1.1 1.1"
                            />
                            <circle
                              cx={hole.x}
                              cy={hole.y}
                              r="1.7"
                              fill="none"
                              stroke={hole.isPower === 'power' ? '#FCA5A5' : palette ? palette.ring : '#CBD5E1'}
                              strokeOpacity="0.72"
                              strokeWidth="0.52"
                            />
                            <text
                              x={labelX}
                              y={hole.y + 1.55}
                              textAnchor="end"
                              fill={textFill}
                              fillOpacity={hole.isPower ? 0.85 : 0.82}
                              fontSize="4.6"
                              fontWeight={hole.isPower ? '600' : '500'}
                              fontFamily="var(--font-mono)"
                            >
                              {hole.label}
                            </text>
                          </g>
                        );
                      })}

                      {/* Inactive Right Through-Holes — staggered compact FPGA pin numbers colored by Bank */}
                      {RIGHT_HEADER_HOLES.map((hole, idx) => {
                        if (usedRightHoles.has(idx)) return null;
                        const isOuter = idx % 2 === 1;
                        const lineEndX = isOuter ? 186.5 : 173.0;
                        const labelX = lineEndX + 1.3;
                        const bankInfo = hole.isPower ? null : getTangNano9kBankInfo(hole.label);
                        const palette = bankInfo ? getBankPalette(bankInfo.bank) : null;
                        const textFill =
                          hole.isPower === 'power'
                            ? '#DC2626'
                            : hole.isPower === 'gnd'
                              ? '#334155'
                              : palette!.text;
                        return (
                          <g key={`rh_${idx}`} className="pointer-events-none">
                            <title>
                              {hole.isPower
                                ? `${hole.label} rail`
                                : `FPGA Pin ${hole.label} (inactive) · ${formatBankMeta(bankInfo!)}`}
                            </title>
                            <line
                              x1={hole.x + 2.15}
                              y1={hole.y}
                              x2={lineEndX}
                              y2={hole.y}
                              stroke={hole.isPower === 'power' ? '#EF4444' : palette ? palette.stroke : '#94A3B8'}
                              strokeOpacity={hole.isPower === 'power' ? 0.48 : 0.48}
                              strokeWidth="0.42"
                              strokeDasharray="1.1 1.1"
                            />
                            <circle
                              cx={hole.x}
                              cy={hole.y}
                              r="1.7"
                              fill="none"
                              stroke={hole.isPower === 'power' ? '#FCA5A5' : palette ? palette.ring : '#CBD5E1'}
                              strokeOpacity="0.72"
                              strokeWidth="0.52"
                            />
                            <text
                              x={labelX}
                              y={hole.y + 1.55}
                              textAnchor="start"
                              fill={textFill}
                              fillOpacity={hole.isPower ? 0.85 : 0.82}
                              fontSize="4.6"
                              fontWeight={hole.isPower ? '600' : '500'}
                              fontFamily="var(--font-mono)"
                            >
                              {hole.label}
                            </text>
                          </g>
                        );
                      })}

                      {/* Active Left Pin Callouts: [Pin# (Tag)] [Icon] ---- (target) */}
                      {leftCallouts.map((c) => {
                        const { pin, pins: groupedPins, pinDigits, targetX, targetY, calloutY, kind, tooltip } = c;
                        const isActive = groupedPins.some((p) => p.id === highlightedPinId);
                        const isConflict = groupedPins.length > 1 || conflictPkgSet.has(pinDigits);
                        const color = isActive || isConflict ? '#CE3B34' : getPinCalloutColor(pin);
                        const uniqueTags = Array.from(new Set(groupedPins.map(getPinCalloutTag)));
                        const shortTag =
                          groupedPins.length > 1
                            ? uniqueTags.length === 1
                              ? `${uniqueTags[0]} ×${groupedPins.length}`
                              : `${uniqueTags.slice(0, 2).join('/')}${uniqueTags.length > 2 ? '+' : ''}`
                            : uniqueTags[0];
                        const lineStartX = 68.5;
                        const iconX = 61.2;
                        const labelX = 59.2;
                        const dotR = kind === 'onboard' ? 1.25 : 1.65;
                        const dPath =
                          kind === 'onboard'
                            ? `M ${targetX} ${targetY} V ${calloutY} H ${lineStartX}`
                            : Math.abs(calloutY - targetY) < 0.1
                              ? `M ${lineStartX} ${calloutY} L ${targetX - 2.2} ${targetY}`
                              : `M ${lineStartX} ${calloutY} H ${targetX} V ${targetY}`;

                        return (
                          <g
                            key={`l_${pinDigits}_${pin.id}`}
                            className="cursor-pointer"
                            onClick={() => handleBoardPinClick(groupedPins)}
                          >
                            <title>{tooltip}</title>
                            <path
                              d={dPath}
                              fill="none"
                              stroke={color}
                              strokeWidth={isActive || isConflict ? 1.15 : 0.82}
                              strokeDasharray="1.8 1.2"
                              strokeLinejoin="round"
                            />
                            {renderPinSvgIcon(
                              pin,
                              iconX,
                              calloutY - activeIconSize / 2,
                              activeIconSize,
                              color,
                            )}
                            {(isActive || isConflict) && (
                              <circle
                                cx={targetX}
                                cy={targetY}
                                r={dotR + 1.1}
                                fill="none"
                                stroke={isConflict ? '#DC2626' : '#CE3B34'}
                                strokeWidth="0.7"
                              />
                            )}
                            <circle
                              cx={targetX}
                              cy={targetY}
                              r={dotR}
                              fill={isConflict ? '#DC2626' : getPinCalloutColor(pin)}
                              fillOpacity="0.95"
                              stroke="#FFFFFF"
                              strokeWidth="0.4"
                            />
                            <text
                              x={labelX}
                              y={calloutY + activeFontSize * 0.34}
                              textAnchor="end"
                              fill={isActive || isConflict ? '#CE3B34' : '#1E293B'}
                              fontSize={activeFontSize}
                              fontWeight={isActive || isConflict ? '700' : '500'}
                              fontFamily="var(--font-mono)"
                            >
                              {pinDigits} ({shortTag})
                            </text>
                          </g>
                        );
                      })}

                      {/* Active Right Pin Callouts: (target) ---- [Icon] [Pin# (Tag)] */}
                      {rightCallouts.map((c) => {
                        const { pin, pins: groupedPins, pinDigits, targetX, targetY, calloutY, kind, tooltip } = c;
                        const isActive = groupedPins.some((p) => p.id === highlightedPinId);
                        const isConflict = groupedPins.length > 1 || conflictPkgSet.has(pinDigits);
                        const color = isActive || isConflict ? '#CE3B34' : getPinCalloutColor(pin);
                        const uniqueTags = Array.from(new Set(groupedPins.map(getPinCalloutTag)));
                        const shortTag =
                          groupedPins.length > 1
                            ? uniqueTags.length === 1
                              ? `${uniqueTags[0]} ×${groupedPins.length}`
                              : `${uniqueTags.slice(0, 2).join('/')}${uniqueTags.length > 2 ? '+' : ''}`
                            : uniqueTags[0];
                        const lineEndX = 199.5;
                        const iconX = 201.0;
                        const labelX = 208.6;
                        const dotR = kind === 'onboard' ? 1.25 : 1.65;
                        const dPath =
                          kind === 'onboard'
                            ? `M ${targetX} ${targetY} V ${calloutY} H ${lineEndX}`
                            : Math.abs(calloutY - targetY) < 0.1
                              ? `M ${targetX + 2.2} ${targetY} L ${lineEndX} ${calloutY}`
                              : `M ${lineEndX} ${calloutY} H ${targetX} V ${targetY}`;

                        return (
                          <g
                            key={`r_${pinDigits}_${pin.id}`}
                            className="cursor-pointer"
                            onClick={() => handleBoardPinClick(groupedPins)}
                          >
                            <title>{tooltip}</title>
                            <path
                              d={dPath}
                              fill="none"
                              stroke={color}
                              strokeWidth={isActive || isConflict ? 1.15 : 0.82}
                              strokeDasharray="1.8 1.2"
                              strokeLinejoin="round"
                            />
                            {renderPinSvgIcon(
                              pin,
                              iconX,
                              calloutY - activeIconSize / 2,
                              activeIconSize,
                              color,
                            )}
                            {(isActive || isConflict) && (
                              <circle
                                cx={targetX}
                                cy={targetY}
                                r={dotR + 1.1}
                                fill="none"
                                stroke={isConflict ? '#DC2626' : '#CE3B34'}
                                strokeWidth="0.7"
                              />
                            )}
                            <circle
                              cx={targetX}
                              cy={targetY}
                              r={dotR}
                              fill={isConflict ? '#DC2626' : getPinCalloutColor(pin)}
                              fillOpacity="0.95"
                              stroke="#FFFFFF"
                              strokeWidth="0.4"
                            />
                            <text
                              x={labelX}
                              y={calloutY + activeFontSize * 0.34}
                              textAnchor="start"
                              fill={isActive || isConflict ? '#CE3B34' : '#1E293B'}
                              fontSize={activeFontSize}
                              fontWeight={isActive || isConflict ? '700' : '500'}
                              fontFamily="var(--font-mono)"
                            >
                              {pinDigits} ({shortTag})
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            </div>

            {/* Dedicated Slim Zoom Toolbar (never obscures the board PCB / USB-C connector) */}
            <div
              data-board-control="true"
              className="h-[26px] px-2 bg-white border-t border-[#F1F3F5] flex items-center justify-between shrink-0"
            >
              <div
                className="flex items-center gap-2 text-[9.5px] font-mono-tech text-slate-600 truncate"
                title="Tang Nano 9K I/O Banks: Bank 1 (3.3V, P68-77 die B0), Bank 2 (3.3V), Bank 3 (1.8V)"
              >
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                  <span>B1 3V3</span>
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0EA5E9]" />
                  <span>B2 3V3</span>
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#B45309] font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                  <span>B3 1V8</span>
                </span>
              </div>
              <div className="flex items-center border border-[#D8DCE3] rounded-[3px] divide-x divide-[#ECEEF2] bg-white overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => applyBoardZoom(boardZoom - 0.25)}
                  disabled={boardZoom <= BOARD_MIN_ZOOM}
                  title="Zoom out"
                  aria-label="Zoom out board view"
                  className="h-[19px] w-[20px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ZoomOut className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={resetBoardView}
                  title="Click to reset zoom to 100%"
                  className="px-1.5 h-[19px] flex items-center text-[10px] font-mono-tech text-slate-600 hover:bg-slate-50 tabular-nums min-w-[38px] justify-center"
                >
                  {Math.round(boardZoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => applyBoardZoom(boardZoom + 0.25)}
                  disabled={boardZoom >= BOARD_MAX_ZOOM}
                  title="Zoom in"
                  aria-label="Zoom in board view"
                  className="h-[19px] w-[20px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ZoomIn className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={resetBoardView}
                  disabled={boardZoom === 1 && boardPan.x === 0 && boardPan.y === 0}
                  title="Reset view (double-click canvas)"
                  aria-label="Reset board view"
                  className="h-[19px] w-[20px] flex items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>

          {/* Horizontal Splitter: drag down to give Board View more vertical space */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize Board View and Active Pinout"
            title="Drag up/down to resize Board View · Double-click to reset"
            onPointerDown={handleHeightResizeDown}
            onPointerMove={handleHeightResizeMove}
            onPointerUp={handleHeightResizeEnd}
            onPointerCancel={handleHeightResizeEnd}
            onDoubleClick={() => {
              setPinoutCollapsed(false);
              setBoardHeight(DEFAULT_BOARD_HEIGHT);
            }}
            className={`h-[7px] shrink-0 cursor-row-resize flex items-center justify-center border-t border-b touch-none transition-colors group ${
              isResizingHeight
                ? 'bg-[#FEF2F2] border-[#CE3B34]/50'
                : 'bg-[#F6F7F9] border-[#E5E7EB] hover:bg-[#ECEEF2]'
            }`}
          >
            <div
              className={`w-8 h-[2px] rounded-full transition-colors ${
                isResizingHeight
                  ? 'bg-[#CE3B34]'
                  : 'bg-slate-300 group-hover:bg-slate-500'
              }`}
            />
          </div>

          {/* Active Pin Rows — collapsible & resizable so Board View can expand */}
          <div className="px-3 py-1.5 bg-[#FAFAFC] border-b border-[#ECEEF2] flex items-center justify-between gap-2 text-[11px] shrink-0">
            <button
              type="button"
              onClick={() => setPinoutCollapsed((prev) => !prev)}
              title={pinoutCollapsed ? 'Expand Active Pinout' : 'Push Active Pinout down'}
              className="flex items-center gap-1 font-semibold text-slate-700 hover:text-slate-900 shrink-0"
            >
              {pinoutCollapsed ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>Active Pinout</span>
            </button>
            <span className="font-mono-tech text-[10.5px] text-slate-500 truncate">
              {orderedPins.length} pins · click [Pxx] to edit
            </span>
          </div>
          {!pinoutCollapsed && (
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F1F3F5]">
            {orderedPins.map((pin) => {
              const isHighlighted = highlightedPinId === pin.id;
              const isEditing = editingPinId === pin.id;
              const pkgDigits = pin.packagePin.replace(/[^0-9]/g, '') || '10';
              const bankInfo = getTangNano9kBankInfo(pkgDigits);
              const is1v8 = bankInfo.voltage === '1.8V';
              const bankMeta = formatBankMeta(bankInfo);
              const bankTagClass =
                bankInfo.bank === 1
                  ? 'text-[#047857]'
                  : bankInfo.bank === 2
                    ? 'text-[#0369A1]'
                    : 'text-[#B45309] font-semibold';
              const isConflict = conflictPkgSet.has(pkgDigits);
              const conflictWith = isConflict
                ? (conflictLabelByPkg.get(pkgDigits) ?? []).filter((lbl) => lbl !== pin.pinLabel).join(', ')
                : '';
              return (
                <div
                  key={pin.id}
                  onClick={() => onSelectPin(pin)}
                  title={isConflict ? `${bankMeta} · CONFLICT with ${conflictWith}` : bankMeta}
                  className={`px-3 py-1.5 flex items-center justify-between text-[11.5px] cursor-pointer transition-colors ${
                    isHighlighted
                      ? 'bg-[#FEF2F2]'
                      : isConflict
                        ? 'bg-[#FFF5F5] hover:bg-[#FEE2E2]'
                        : 'hover:bg-slate-50'
                  }`}
                >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="shrink-0" title={getPinTypeLabel(pin)}>
                    {renderPinRowIcon(pin)}
                  </span>
                  <span className={`font-semibold font-mono-tech shrink-0 ${isConflict ? 'text-[#B91C1C]' : 'text-slate-800'}`}>
                    {pin.gpioName}
                  </span>
                  <span className="text-slate-600 truncate">{pin.pinLabel}</span>
                  <span
                    className={`text-[9px] font-mono-tech shrink-0 ${bankTagClass}`}
                    title={bankMeta}
                  >
                    {is1v8 ? 'B3·1V8' : `B${bankInfo.bank}`}
                  </span>
                  {isConflict && (
                    <AlertTriangle
                      className="w-3 h-3 text-[#DC2626] shrink-0"
                      aria-label={`Conflict with ${conflictWith}`}
                    />
                  )}
                </div>

                {isEditing ? (
                  <select
                    value={pkgDigits}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onBlur={() => setEditingPinId(null)}
                    onChange={(e) => {
                      onUpdatePinPackage(pin.id, e.target.value);
                      setEditingPinId(null);
                    }}
                    className="w-[82px] h-[20px] px-0.5 text-[10px] font-mono-tech border border-[#CE3B34] rounded-[2px] bg-white text-slate-800 focus:outline-none"
                  >
                    {TANG_NANO_9K_ALL_PINS.map((opt) => {
                      const optBank = getTangNano9kBankInfo(opt.value);
                      return (
                        <option key={opt.value} value={opt.value}>
                          P{opt.value} · B{optBank.bank}{optBank.voltage === '1.8V' ? ' 1V8' : ''}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingPinId(pin.id);
                    }}
                    title={`Click to edit pin · Bank ${bankInfo.bank} · ${bankInfo.voltage} (${bankInfo.ioStandard})`}
                    className={`text-[10.5px] font-mono-tech hover:text-[#C43E3E] shrink-0 ${
                      isConflict ? 'text-[#B91C1C] font-semibold' : 'text-slate-500'
                    }`}
                  >
                    [{pin.packagePin}]
                  </button>
                )}
              </div>
            );
          })}
          </div>
          )}
        </div>
      )}

      {/* Tab 2: Full-Height Component Properties Inspector */}
      {activeTab === 'properties' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-3">
            {selectedBlock ? (
              <div className="space-y-2">
                <div className="px-2 py-1 border border-[#D8DCE3] rounded-[4px] bg-[#FAFAFC] text-[11.5px] flex items-center gap-1.5">
                  <span className="text-slate-500">Name:</span>
                  <span className="font-semibold text-slate-900 truncate">
                    {String(selectedBlock.properties['Instance Name'] ?? selectedBlock.instanceName)} [LiteX {selectedBlock.title}]
                  </span>
                </div>

                <div className="space-y-1.5">
                  {Object.entries(selectedBlock.properties).map(([key, val]) => {
                    const schema = getPropertySelectSchema(selectedBlock.blockType, key);
                    const isReadOnlyNA =
                      typeof val === 'string' && /^N\/A\b/i.test(val.trim());

                    let control: React.ReactNode;
                    if (typeof val === 'boolean') {
                      control = (
                        <button
                          type="button"
                          onClick={() => onUpdateBlockProperty(selectedBlock.id, key, !val)}
                          className={`h-[24px] px-2 text-left text-[11px] font-mono-tech border rounded-[3px] ${
                            val
                              ? 'bg-[#D1FAE5] border-[#6EE7B7] text-[#065F46]'
                              : 'bg-white border-[#D8DCE3] text-slate-600'
                          }`}
                        >
                          {val ? 'true' : 'false'}
                        </button>
                      );
                    } else if (schema) {
                      const currentStr = schema.normalize
                        ? schema.normalize(val)
                        : String(val);
                      const hasOption = schema.options.some((opt) => opt.value === currentStr);
                      const renderedOptions = hasOption
                        ? schema.options
                        : [{ value: currentStr, label: currentStr }, ...schema.options];
                      control = (
                        <select
                          value={currentStr}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const nextVal =
                              schema.valueType === 'number' ? Number(raw) : raw;
                            onUpdateBlockProperty(selectedBlock.id, key, nextVal);
                          }}
                          className="h-[24px] px-1.5 text-[11px] font-mono-tech bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 focus:outline-none focus:border-[#CE3B34] min-w-0"
                        >
                          {renderedOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      );
                    } else if (isReadOnlyNA) {
                      control = (
                        <div className="h-[24px] px-2 flex items-center text-[11px] font-mono-tech bg-slate-50 border border-[#E2E4E8] rounded-[3px] text-slate-500 truncate">
                          {val}
                        </div>
                      );
                    } else if (typeof val === 'number') {
                      control = (
                        <input
                          type="number"
                          value={val}
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (Number.isFinite(n)) {
                              onUpdateBlockProperty(selectedBlock.id, key, n);
                            }
                          }}
                          className="h-[24px] px-2 text-[11px] font-mono-tech bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 focus:outline-none focus:border-[#CE3B34]"
                        />
                      );
                    } else {
                      control = (
                        <input
                          type="text"
                          value={String(val)}
                          onChange={(e) =>
                            onUpdateBlockProperty(selectedBlock.id, key, e.target.value)
                          }
                          className="h-[24px] px-2 text-[11px] font-mono-tech bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 focus:outline-none focus:border-[#CE3B34]"
                        />
                      );
                    }

                    return (
                      <div key={key} className="grid grid-cols-[98px_1fr] items-center gap-1.5">
                        <label className="text-[11px] text-slate-600 truncate" title={key}>
                          {key}
                        </label>
                        {control}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : busSelected ? (
              <div className="space-y-2">
                <div className="px-2 py-1 border border-[#F5C2C2] rounded-[4px] bg-[#FEF2F2] text-[11.5px] flex items-center gap-1.5">
                  <span className="text-slate-500">Name:</span>
                  <span className="font-semibold text-[#C43E3E] truncate">
                    bus_wishbone [LiteX Crossbar]
                  </span>
                </div>

                <div className="space-y-1.5">
                  <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                    <label className="text-[11px] text-slate-600 truncate">
                      Auto Extend
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBusConfig({
                          autoFit: !busConfig.autoFit,
                          manualLength: !busConfig.autoFit ? null : busMetrics.currentLength,
                        })
                      }
                      className={`h-[24px] px-2 text-left text-[11px] font-mono-tech border rounded-[3px] ${
                        busConfig.autoFit
                          ? 'bg-[#D1FAE5] border-[#6EE7B7] text-[#065F46]'
                          : 'bg-white border-[#D8DCE3] text-slate-600'
                      }`}
                    >
                      {busConfig.autoFit ? 'true' : 'false'}
                    </button>
                  </div>

                  <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                    <label className="text-[11px] text-slate-600 truncate" title="Padding beyond outermost connected bus taps">
                      End Padding (px)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={MAX_BUS_PADDING}
                      step={8}
                      value={busConfig.padding}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (Number.isFinite(raw)) {
                          const clamped = Math.max(0, Math.min(MAX_BUS_PADDING, Math.round(raw)));
                          onUpdateBusConfig({
                            autoFit: true,
                            padding: clamped,
                            manualLength: null,
                          });
                        }
                      }}
                      className="h-[24px] px-2 text-[11px] font-mono-tech bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 focus:outline-none focus:border-[#CE3B34]"
                    />
                  </div>

                  <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                    <label
                      className="text-[11px] text-slate-600 truncate"
                      title={`Minimum ${busMetrics.compactLength} px (compact to connected blocks)`}
                    >
                      Bus Length (px)
                    </label>
                    <input
                      type="number"
                      min={busMetrics.compactLength}
                      step={16}
                      value={busLengthDraft}
                      onChange={(e) => {
                        const nextStr = e.target.value;
                        setBusLengthDraft(nextStr);
                        const raw = Number(nextStr);
                        if (Number.isFinite(raw) && raw >= busMetrics.compactLength) {
                          onUpdateBusConfig({
                            autoFit: false,
                            manualLength: Math.round(raw),
                          });
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitBusLength(busLengthDraft);
                        }
                      }}
                      onBlur={() => commitBusLength(busLengthDraft)}
                      className="h-[24px] px-2 text-[11px] font-mono-tech bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 focus:outline-none focus:border-[#CE3B34]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBusConfig({
                          autoFit: false,
                          manualLength: busMetrics.compactLength,
                        })
                      }
                      title="Shorten tightly to outermost connected blocks without moving any block"
                      className="h-[24px] px-2 text-[11px] font-medium bg-white border border-[#D8DCE3] hover:border-[#C43E3E] hover:text-[#C43E3E] rounded-[3px] text-slate-700 transition-colors"
                    >
                      Compact
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateBusConfig({
                          autoFit: true,
                          manualLength: null,
                        })
                      }
                      title="Auto-fit to connected blocks plus end padding"
                      className="h-[24px] px-2 text-[11px] font-medium bg-white border border-[#D8DCE3] hover:border-[#C43E3E] hover:text-[#C43E3E] rounded-[3px] text-slate-700 transition-colors"
                    >
                      Auto Fit
                    </button>
                  </div>

                  <div className="pt-1.5 mt-1 border-t border-[#ECEEF2] space-y-1">
                    <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Min (Compact)</span>
                      <span className="text-[11px] font-mono-tech text-slate-700">
                        {busMetrics.compactLength} px
                      </span>
                    </div>
                    <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Connected Ports</span>
                      <span className="text-[11px] font-mono-tech text-slate-700">
                        {busMetrics.attachedPorts}
                      </span>
                    </div>
                    <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Data Width</span>
                      <span className="text-[11px] font-mono-tech text-slate-700">32-bit</span>
                    </div>
                    <div className="grid grid-cols-[106px_1fr] items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Address Space</span>
                      <span className="text-[11px] font-mono-tech text-slate-700">4.0 GiB</span>
                    </div>
                  </div>
                </div>
              </div>
            ) : selectedNet ? (
              <div className="space-y-2.5">
                <div className="px-2 py-1.5 border border-[#D8DCE3] rounded-[4px] bg-[#FAFAFC] text-[11.5px] flex items-center gap-1.5">
                  <span className="text-slate-500">Wire:</span>
                  <span className="font-semibold text-slate-900 font-mono-tech truncate">
                    {selectedNet.name || selectedNet.id}
                  </span>
                </div>
                <div className="space-y-1.5 text-[11.5px]">
                  <div className="grid grid-cols-[96px_1fr] items-center gap-1.5">
                    <span className="text-slate-500">Net Type</span>
                    <span className="font-mono-tech text-slate-800 uppercase">
                      {selectedNet.netType}
                    </span>
                  </div>
                  <div className="grid grid-cols-[96px_1fr] items-center gap-1.5">
                    <span className="text-slate-500">From</span>
                    <span className="font-mono-tech text-slate-800 truncate" title={`${selectedFromBlock?.instanceName ?? selectedNet.fromBlockId}.${selectedNet.fromPortId}`}>
                      {selectedFromBlock?.instanceName ?? selectedNet.fromBlockId}.{selectedNet.fromPortId}
                    </span>
                  </div>
                  <div className="grid grid-cols-[96px_1fr] items-center gap-1.5">
                    <span className="text-slate-500">To</span>
                    <span className="font-mono-tech text-slate-800 truncate" title={`${selectedToBlock?.instanceName ?? selectedNet.toBlockId}.${selectedNet.toPortId}`}>
                      {selectedToBlock?.instanceName ?? selectedNet.toBlockId}.{selectedNet.toPortId}
                    </span>
                  </div>
                  <div className="grid grid-cols-[96px_1fr] items-center gap-1.5">
                    <span className="text-slate-500">Net ID</span>
                    <span className="font-mono-tech text-slate-500 truncate">
                      {selectedNet.id}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-[11.5px] text-slate-400 py-8 text-center leading-relaxed">
                Select any block, wire, or the Wishbone bus line on the schematic canvas to inspect and edit its properties.
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
