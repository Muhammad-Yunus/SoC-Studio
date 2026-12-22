import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  Cpu,
  Lightbulb,
  MapPin,
  Repeat,
  SlidersHorizontal,
  Zap,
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
  getPropertySelectSchema,
} from '../lib/propertyOptions.ts';
import { MAX_BUS_PADDING } from '../lib/wishboneBus.ts';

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

const TANG_NANO_9K_IMG = '/src/assets/images/tang_nano_9k_official.png';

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

function computePinCalloutY(idx: number, count: number): number {
  if (count <= 3) {
    return idx === 0 ? 60 : idx === 1 ? 73 : 124;
  }
  const minY = 26;
  const maxY = 172;
  return Math.round(minY + ((maxY - minY) / Math.max(1, count - 1)) * idx);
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
  if (pin.pinLabel.startsWith('Pin_LED_')) return pin.pinLabel.replace('Pin_', '').replace('_', '');
  return pin.signalName.slice(0, 6);
}

function getPinCalloutColor(pin: PinMapping): string {
  switch (pin.iconKind) {
    case 'spi':
      return '#2563EB';
    case 'i2c':
      return '#7C3AED';
    case 'irq':
      return '#D97706';
    case 'led':
      return '#22C55E';
    default:
      return '#059669';
  }
}

function renderPinRowIcon(pin: PinMapping): React.ReactNode {
  if (pin.pinLabel === 'Pin_LED_0' || pin.pinLabel === 'Pin_LED_1') {
    return <Zap className="w-3.5 h-3.5 text-[#D97706]" />;
  }
  if (pin.iconKind === 'spi') {
    return <ArrowRightLeft className="w-3.5 h-3.5 text-[#2563EB]" />;
  }
  if (pin.iconKind === 'i2c') {
    return <Repeat className="w-3.5 h-3.5 text-[#7C3AED]" />;
  }
  if (pin.iconKind === 'irq') {
    return <Bell className="w-3.5 h-3.5 text-[#D97706]" />;
  }
  if (pin.iconKind === 'uart' || pin.iconKind === 'pwm' || pin.pinLabel === 'Pin_LED_2') {
    return <MapPin className="w-3.5 h-3.5 text-[#059669]" />;
  }
  if (pin.iconKind === 'led') {
    return <Lightbulb className="w-3.5 h-3.5 text-[#D97706]" />;
  }
  return <Cpu className="w-3.5 h-3.5 text-[#059669]" />;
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

  const orderedPins = [...pinMappings].sort(
    (a, b) => (PIN_DISPLAY_ORDER[a.id] ?? 99) - (PIN_DISPLAY_ORDER[b.id] ?? 99),
  );
  const leftPins = orderedPins.filter((p) => p.side === 'left');
  const rightPins = orderedPins.filter((p) => p.side === 'right');

  const selectedFromBlock = selectedNet
    ? blocks.find((b) => b.id === selectedNet.fromBlockId)
    : undefined;
  const selectedToBlock = selectedNet
    ? blocks.find((b) => b.id === selectedNet.toBlockId)
    : undefined;

  return (
    <aside className="w-[280px] bg-white border-l border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-hidden">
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
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Real Top-Down Sipeed Tang Nano 9K Hardware Photo (intrinsic ratio locked) + Aligned Callouts */}
          <div className="px-1 py-2 bg-white flex justify-center relative shrink-0">
          <div className="relative w-[268px] h-[196px] flex items-center justify-center">
            {!imgError ? (
              <img
                src={TANG_NANO_9K_IMG}
                alt="Sipeed Tang Nano 9K GW1NR-9C top-down PCB"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-[186px] h-auto max-w-none -rotate-90 pointer-events-none select-none"
              />
            ) : (
              <div className="w-[75px] h-[186px] bg-[#181A1F] border border-slate-600 rounded-[4px] flex flex-col items-center justify-center text-[10px] text-slate-300 font-mono-tech">
                <span>Tang Nano 9K</span>
                <span className="text-[9px] text-slate-400">GW1NR-9C</span>
              </div>
            )}

            {/* Pin Header Callout Overlay sized so NO labels ever clip at left or right edges */}
            <svg
              width="268"
              height="196"
              viewBox="0 0 268 196"
              className="absolute inset-0 pointer-events-auto"
              role="img"
              aria-label="Tang Nano 9K active pin callouts"
            >
              {/* Left Pin Callouts */}
              {leftPins.slice(0, 10).map((pin, idx) => {
                const count = Math.min(10, leftPins.length);
                const py = computePinCalloutY(idx, count);
                const isActive = highlightedPinId === pin.id;
                const color = getPinCalloutColor(pin);
                const shortTag = getPinCalloutTag(pin);

                return (
                  <g
                    key={pin.id}
                    className="cursor-pointer"
                    onClick={() => onSelectPin(pin)}
                  >
                    <line
                      x1="78"
                      y1={py}
                      x2="99"
                      y2={py}
                      stroke={isActive ? '#CE3B34' : color}
                      strokeWidth={isActive ? 1.6 : 1.1}
                      strokeDasharray="2 1.5"
                    />
                    <circle
                      cx="102"
                      cy={py}
                      r={isActive ? 3.8 : 3}
                      fill={color}
                      stroke="#FFFFFF"
                      strokeWidth="0.9"
                    />
                    <text
                      x="75"
                      y={py + 3}
                      textAnchor="end"
                      fill={isActive ? '#CE3B34' : '#1E293B'}
                      fontSize="8.2"
                      fontWeight={isActive ? '700' : '500'}
                      fontFamily="var(--font-mono)"
                    >
                      {pin.gpioName} ({shortTag})
                    </text>
                  </g>
                );
              })}

              {/* Right Pin Callouts */}
              {rightPins.slice(0, 10).map((pin, idx) => {
                const count = Math.min(10, rightPins.length);
                const py = computePinCalloutY(idx, count);
                const isActive = highlightedPinId === pin.id;
                const color = getPinCalloutColor(pin);
                const shortTag = getPinCalloutTag(pin);

                return (
                  <g
                    key={pin.id}
                    className="cursor-pointer"
                    onClick={() => onSelectPin(pin)}
                  >
                    <line
                      x1="169"
                      y1={py}
                      x2="190"
                      y2={py}
                      stroke={isActive ? '#CE3B34' : color}
                      strokeWidth={isActive ? 1.6 : 1.1}
                      strokeDasharray="2 1.5"
                    />
                    <circle
                      cx="166"
                      cy={py}
                      r={isActive ? 3.8 : 3}
                      fill={color}
                      stroke="#FFFFFF"
                      strokeWidth="0.9"
                    />
                    <text
                      x="193"
                      y={py + 3}
                      textAnchor="start"
                      fill={isActive ? '#CE3B34' : '#1E293B'}
                      fontSize="8.2"
                      fontWeight={isActive ? '700' : '500'}
                      fontFamily="var(--font-mono)"
                    >
                      {pin.gpioName} ({shortTag})
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

          {/* Active Pin Rows — full remaining sidebar height with clean scrolling */}
          <div className="px-3 py-1.5 bg-[#FAFAFC] border-t border-b border-[#ECEEF2] flex items-center justify-between text-[11px] shrink-0">
            <span className="font-semibold text-slate-700">Active Pinout</span>
            <span className="font-mono-tech text-[10.5px] text-slate-500">
              {orderedPins.length} pins · click [Pxx] to edit
            </span>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F1F3F5]">
            {orderedPins.map((pin) => {
              const isHighlighted = highlightedPinId === pin.id;
              const isEditing = editingPinId === pin.id;
              return (
                <div
                  key={pin.id}
                  onClick={() => onSelectPin(pin)}
                  className={`px-3 py-1.5 flex items-center justify-between text-[11.5px] cursor-pointer transition-colors ${
                    isHighlighted ? 'bg-[#FEF2F2]' : 'hover:bg-slate-50'
                  }`}
                >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="shrink-0">{renderPinRowIcon(pin)}</span>
                  <span className="font-semibold text-slate-800 font-mono-tech shrink-0">
                    {pin.gpioName}
                  </span>
                  <span className="text-slate-600 truncate">{pin.pinLabel}</span>
                </div>

                {isEditing ? (
                  <select
                    value={pin.packagePin.replace(/[^0-9]/g, '') || '10'}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onBlur={() => setEditingPinId(null)}
                    onChange={(e) => {
                      onUpdatePinPackage(pin.id, e.target.value);
                      setEditingPinId(null);
                    }}
                    className="w-[64px] h-[20px] px-0.5 text-[10px] font-mono-tech border border-[#CE3B34] rounded-[2px] bg-white text-slate-800 focus:outline-none"
                  >
                    {TANG_NANO_9K_ALL_PINS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        P{opt.value}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingPinId(pin.id);
                    }}
                    title="Click to edit physical package pin"
                    className="text-[10.5px] font-mono-tech text-slate-500 hover:text-[#C43E3E] shrink-0"
                  >
                    [{pin.packagePin}]
                  </button>
                )}
              </div>
            );
          })}
          </div>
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
