import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Lightbulb, Waves, Cpu, Zap } from 'lucide-react';
import type { PinMapping, SchematicBlock } from '../types/soc.ts';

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

function renderPinRowIcon(kind: PinMapping['iconKind']): React.ReactNode {
  switch (kind) {
    case 'uart':
      return <Lightbulb className="w-3.5 h-3.5 text-[#059669]" />;
    case 'pwm':
      return <Waves className="w-3.5 h-3.5 text-[#059669]" />;
    case 'led':
      return <Zap className="w-3.5 h-3.5 text-[#D97706]" />;
    default:
      return <Cpu className="w-3.5 h-3.5 text-[#059669]" />;
  }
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

  const leftPins = pinMappings.filter((p) => p.side === 'left');
  const rightPins = pinMappings.filter((p) => p.side === 'right');

  return (
    <aside className="w-[276px] bg-white border-l border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Top Section: Board View */}
      <div className="flex flex-col border-b border-[#E2E4E8] overflow-hidden">
        <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#ECEEF2] shrink-0">
          <span className="text-[12.5px] font-semibold text-slate-800">Board View</span>
          <span className="px-1.5 py-0.5 text-[10.5px] font-medium bg-[#FEF2F2] text-[#C43E3E] border border-[#F5C2C2] rounded-[3px] tabular-nums">
            {pinMappings.length} active pins
          </span>
        </div>

        {/* Real Top-Down Sipeed Tang Nano 9K Hardware Photo + Aligned Pin Callout Overlay */}
        <div className="px-2 pt-2 pb-1.5 bg-white flex justify-center relative">
          <div className="relative w-[260px] h-[202px] flex items-center justify-center">
            {!imgError ? (
              <img
                src={TANG_NANO_9K_IMG}
                alt="Sipeed Tang Nano 9K GW1NR-9C top-down PCB"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-[192px] h-[78px] max-w-none object-contain -rotate-90 pointer-events-none select-none"
              />
            ) : (
              <div className="w-[78px] h-[192px] bg-[#181A1F] border border-slate-600 rounded-[4px] flex flex-col items-center justify-center text-[10px] text-slate-300 font-mono-tech">
                <span>Tang Nano 9K</span>
                <span className="text-[9px] text-slate-400">GW1NR-9C</span>
              </div>
            )}

            {/* Pin Header Callout Overlay aligned to real PCB gold pin rails */}
            <svg
              width="260"
              height="202"
              viewBox="0 0 260 202"
              className="absolute inset-0 pointer-events-auto"
              role="img"
              aria-label="Tang Nano 9K active pin callouts"
            >
              {/* Left Pin Callouts */}
              {leftPins.slice(0, 4).map((pin, idx) => {
                const py = idx === 0 ? 64 : idx === 1 ? 77 : idx === 2 ? 128 : 146;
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
                      x1="68"
                      y1={py}
                      x2="94"
                      y2={py}
                      stroke={isActive ? '#CE3B34' : color}
                      strokeWidth={isActive ? 1.6 : 1.1}
                      strokeDasharray="2 1.5"
                    />
                    <circle
                      cx="97"
                      cy={py}
                      r={isActive ? 4 : 3.2}
                      fill={color}
                      stroke="#FFFFFF"
                      strokeWidth="1"
                    />
                    <text
                      x="64"
                      y={py + 3}
                      textAnchor="end"
                      fill={isActive ? '#CE3B34' : '#1E293B'}
                      fontSize="9"
                      fontWeight={isActive ? '700' : '500'}
                      fontFamily="var(--font-mono)"
                    >
                      {pin.gpioName} ({shortTag})
                    </text>
                  </g>
                );
              })}

              {/* Right Pin Callouts */}
              {rightPins.slice(0, 4).map((pin, idx) => {
                const py = idx === 0 ? 64 : idx === 1 ? 77 : idx === 2 ? 128 : 146;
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
                      x1="166"
                      y1={py}
                      x2="192"
                      y2={py}
                      stroke={isActive ? '#CE3B34' : color}
                      strokeWidth={isActive ? 1.6 : 1.1}
                      strokeDasharray="2 1.5"
                    />
                    <circle
                      cx="163"
                      cy={py}
                      r={isActive ? 4 : 3.2}
                      fill={color}
                      stroke="#FFFFFF"
                      strokeWidth="1"
                    />
                    <text
                      x="196"
                      y={py + 3}
                      textAnchor="start"
                      fill={isActive ? '#CE3B34' : '#1E293B'}
                      fontSize="9"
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

        {/* Active Pin List */}
        <div className="max-h-[154px] overflow-y-auto divide-y divide-[#F1F3F5] border-t border-[#ECEEF2]">
          {pinMappings.map((pin) => {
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
                  <span className="shrink-0">{renderPinRowIcon(pin.iconKind)}</span>
                  <span className="font-semibold text-slate-800 font-mono-tech shrink-0">
                    {pin.gpioName}
                  </span>
                  <span className="text-slate-600 truncate">{pin.pinLabel}</span>
                </div>

                {isEditing ? (
                  <input
                    type="text"
                    defaultValue={pin.packagePin}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      onUpdatePinPackage(pin.id, e.target.value);
                      setEditingPinId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        onUpdatePinPackage(pin.id, (e.target as HTMLInputElement).value);
                        setEditingPinId(null);
                      }
                    }}
                    className="w-[46px] px-1 py-0.5 text-[11px] font-mono-tech border border-[#CE3B34] rounded-[2px] text-right"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingPinId(pin.id);
                    }}
                    title="Click to edit physical package pin"
                    className="text-[11px] font-mono-tech text-slate-500 hover:text-[#C43E3E] shrink-0"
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
          className="h-[34px] px-3 flex items-center justify-between border-b border-[#ECEEF2] bg-white hover:bg-slate-50 shrink-0"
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
          <div className="flex-1 overflow-y-auto p-3">
            {selectedBlock ? (
              <div className="space-y-2.5">
                <div className="px-2.5 py-1.5 border border-[#D8DCE3] rounded-[4px] bg-[#FAFAFC] text-[12px] flex items-center gap-1.5">
                  <span className="text-slate-500">Name:</span>
                  <span className="font-semibold text-slate-900 truncate">
                    {String(selectedBlock.properties['Instance Name'] ?? selectedBlock.instanceName)} [LiteX {selectedBlock.title}]
                  </span>
                </div>

                <div className="space-y-2">
                  {Object.entries(selectedBlock.properties).map(([key, val]) => (
                    <div key={key} className="grid grid-cols-[105px_1fr] items-center gap-2">
                      <label className="text-[11.5px] text-slate-600 truncate" title={key}>
                        {key}
                      </label>
                      {typeof val === 'boolean' ? (
                        <button
                          type="button"
                          onClick={() => onUpdateBlockProperty(selectedBlock.id, key, !val)}
                          className={`h-[26px] px-2 text-left text-[11.5px] font-mono-tech border rounded-[3px] ${
                            val
                              ? 'bg-[#D1FAE5] border-[#6EE7B7] text-[#065F46]'
                              : 'bg-white border-[#D8DCE3] text-slate-600'
                          }`}
                        >
                          {val ? 'true' : 'false'}
                        </button>
                      ) : (
                        <input
                          type="text"
                          value={String(val)}
                          onChange={(e) =>
                            onUpdateBlockProperty(
                              selectedBlock.id,
                              key,
                              typeof val === 'number' && /^\d+$/.test(e.target.value)
                                ? Number(e.target.value)
                                : e.target.value,
                            )
                          }
                          className="h-[26px] px-2 text-[11.5px] font-mono-tech bg-white border border-[#D8DCE3] rounded-[3px] text-slate-800 focus:outline-none focus:border-[#CE3B34]"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-[12px] text-slate-400 py-6 text-center">
                Select any block on the schematic canvas to inspect and edit its LiteX CSR parameters.
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
