import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lightbulb, MapPin, Cpu, Zap } from 'lucide-react';
import type { PinMapping, SchematicBlock } from '../types/soc.ts';
import {
  TANG_NANO_9K_ALL_PINS,
  getPropertySelectSchema,
} from '../lib/propertyOptions.ts';

interface RightBoardAndPropsSidebarProps {
  selectedBlock: SchematicBlock | null;
  pinMappings: PinMapping[];
  highlightedPinId: string | null;
  onSelectPin: (pin: PinMapping) => void;
  onUpdateBlockProperty: (
    blockId: string,
    key: string,
    value: string | number | boolean,
  ) => void;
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
  const minY = 34;
  const maxY = 166;
  return Math.round(minY + ((maxY - minY) / Math.max(1, count - 1)) * idx);
}

function renderPinRowIcon(pin: PinMapping): React.ReactNode {
  if (pin.pinLabel === 'Pin_LED_0' || pin.pinLabel === 'Pin_LED_1') {
    return <Zap className="w-3.5 h-3.5 text-[#D97706]" />;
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
  selectedBlock,
  pinMappings,
  highlightedPinId,
  onSelectPin,
  onUpdateBlockProperty,
  onUpdatePinPackage,
}) => {
  const [propsOpen, setPropsOpen] = useState(true);
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

  const orderedPins = [...pinMappings].sort(
    (a, b) => (PIN_DISPLAY_ORDER[a.id] ?? 99) - (PIN_DISPLAY_ORDER[b.id] ?? 99),
  );
  const leftPins = orderedPins.filter((p) => p.side === 'left');
  const rightPins = orderedPins.filter((p) => p.side === 'right');

  return (
    <aside className="w-[276px] bg-white border-l border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Top Section: Board View */}
      <div className="flex flex-col border-b border-[#E2E4E8] overflow-hidden shrink-0">
        <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#ECEEF2] shrink-0">
          <span className="text-[12.5px] font-semibold text-slate-800">Board View</span>
          <span className="px-1.5 py-0.5 text-[10.5px] font-medium bg-[#FEF2F2] text-[#C43E3E] border border-[#F5C2C2] rounded-[3px] tabular-nums">
            {orderedPins.length} active pins
          </span>
        </div>

        {/* Real Top-Down Sipeed Tang Nano 9K Hardware Photo (intrinsic ratio locked) + Aligned Callouts */}
        <div className="px-1 py-1.5 bg-white flex justify-center relative">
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
              {leftPins.slice(0, 8).map((pin, idx) => {
                const count = Math.min(8, leftPins.length);
                const py = computePinCalloutY(idx, count);
                const isActive = highlightedPinId === pin.id;
                const color = pin.iconKind === 'led' ? '#F59E0B' : '#22C55E';
                const shortTag = pin.pinLabel.includes('TX')
                  ? 'TX'
                  : pin.pinLabel.includes('RX')
                  ? 'RX'
                  : pin.pinLabel.includes('PWM')
                  ? 'PWM'
                  : pin.signalName;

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
                      fontSize="8.5"
                      fontWeight={isActive ? '700' : '500'}
                      fontFamily="var(--font-mono)"
                    >
                      {pin.gpioName} ({shortTag})
                    </text>
                  </g>
                );
              })}

              {/* Right Pin Callouts */}
              {rightPins.slice(0, 8).map((pin, idx) => {
                const count = Math.min(8, rightPins.length);
                const py = computePinCalloutY(idx, count);
                const isActive = highlightedPinId === pin.id;
                const color = pin.iconKind === 'led' ? '#22C55E' : '#F59E0B';
                const shortTag = pin.pinLabel.replace('Pin_', '').replace('_', '');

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
                      fontSize="8.5"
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

        {/* Active Pin Rows (all 6 default pins fit cleanly; scrolls when >6 pins) */}
        <div className={`divide-y divide-[#F1F3F5] border-t border-[#ECEEF2] ${orderedPins.length > 6 ? 'max-h-[150px] overflow-y-auto' : ''}`}>
          {orderedPins.map((pin) => {
            const isHighlighted = highlightedPinId === pin.id;
            const isEditing = editingPinId === pin.id;
            return (
              <div
                key={pin.id}
                onClick={() => onSelectPin(pin)}
                className={`px-3 py-[3.5px] flex items-center justify-between text-[11px] cursor-pointer transition-colors ${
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

      {/* Bottom Section: Component Properties Inspector */}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <button
          type="button"
          onClick={() => setPropsOpen((v) => !v)}
          className="h-[32px] px-3 flex items-center justify-between border-b border-[#ECEEF2] bg-white hover:bg-slate-50 shrink-0"
        >
          <span className="text-[12.5px] font-semibold text-slate-800">
            Component Properties
          </span>
          {propsOpen ? (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-500" />
          )}
        </button>

        {propsOpen && (
          <div className="flex-1 overflow-y-auto p-2.5">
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
            ) : (
              <div className="text-[11.5px] text-slate-400 py-5 text-center">
                Select any block on the schematic canvas to inspect and edit its LiteX CSR parameters.
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
