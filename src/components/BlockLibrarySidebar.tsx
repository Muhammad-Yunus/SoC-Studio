import React, { useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowRightLeft,
  ArrowRightToLine,
  Bell,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Cpu,
  Database,
  FileCheck2,
  FileSpreadsheet,
  Fingerprint,
  Gauge,
  Grid2x2,
  HardDrive,
  Hash,
  Lightbulb,
  MemoryStick,
  Monitor,
  MoveHorizontal,
  Music,
  Network,
  Palette,
  PanelLeftClose,
  Plug,
  Radio,
  Repeat,
  RotateCw,
  Search,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Tablet,
  Tag,
  Timer,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import { BLOCK_CATALOG, BLOCK_LIBRARY_CATEGORIES } from '../lib/defaultProject.ts';
import type { BlockType, LibraryCatalogItem } from '../types/soc.ts';

interface BlockLibrarySidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  onAddBlock: (item: LibraryCatalogItem, x?: number, y?: number) => void;
}

export function renderCatalogIcon(blockType: BlockType, className = 'w-3.5 h-3.5'): React.ReactNode {
  switch (blockType) {
    case 'picorv32':
    case 'vexriscv':
    case 'serv':
    case 'femtorv':
      return <Cpu className={`${className} text-[#2563EB]`} />;
    case 'crg_pll':
      return <Activity className={`${className} text-[#D97706]`} />;
    case 'wishbone_bus':
      return <Network className={`${className} text-[#2563EB]`} />;
    case 'identifier':
      return <Tag className={`${className} text-[#D97706]`} />;
    case 'watchdog':
      return <ShieldAlert className={`${className} text-[#D97706]`} />;
    case 'integrated_rom':
    case 'memory_map':
      return <Database className={`${className} text-[#7C3AED]`} />;
    case 'integrated_sram':
      return <MemoryStick className={`${className} text-[#7C3AED]`} />;
    case 'spi_flash_xip':
    case 'hyperram':
    case 'spi_sdcard':
      return <HardDrive className={`${className} text-[#7C3AED]`} />;
    case 'uart':
    case 'uart_aux':
      return <ArrowLeftRight className={`${className} text-[#059669]`} />;
    case 'timer':
      return <Timer className={`${className} text-[#059669]`} />;
    case 'pwm':
      return <Waves className={`${className} text-[#059669]`} />;
    case 'gpio_out':
      return <ArrowRightToLine className={`${className} text-[#059669]`} />;
    case 'gpio_in':
      return <ArrowLeftToLine className={`${className} text-[#059669]`} />;
    case 'gpio_bidir':
      return <MoveHorizontal className={`${className} text-[#059669]`} />;
    case 'spi_master':
    case 'spi_slave':
      return <ArrowRightLeft className={`${className} text-[#059669]`} />;
    case 'i2c_master':
    case 'i2c_slave':
      return <Repeat className={`${className} text-[#059669]`} />;
    case 'i2s_audio':
      return <Music className={`${className} text-[#059669]`} />;
    case 'hdmi_video':
      return <Monitor className={`${className} text-[#059669]`} />;
    case 'rgb_lcd_40pin':
      return <Tablet className={`${className} text-[#059669]`} />;
    case 'spi_lcd_st7789':
      return <Smartphone className={`${className} text-[#059669]`} />;
    case 'ws2812':
      return <Sparkles className={`${className} text-[#059669]`} />;
    case 'rgb_led':
      return <Palette className={`${className} text-[#059669]`} />;
    case 'encoder':
      return <RotateCw className={`${className} text-[#059669]`} />;
    case 'freq_meter':
      return <Gauge className={`${className} text-[#059669]`} />;
    case 'buzzer':
      return <Volume2 className={`${className} text-[#059669]`} />;
    case 'servo':
      return <Activity className={`${className} text-[#059669]`} />;
    case 'csr_storage':
      return <FileSpreadsheet className={`${className} text-[#D97706]`} />;
    case 'csr_status':
      return <FileCheck2 className={`${className} text-[#D97706]`} />;
    case 'csr_event':
      return <Bell className={`${className} text-[#D97706]`} />;
    case 'dna_id':
      return <Fingerprint className={`${className} text-[#D97706]`} />;
    case 'jtagbone':
      return <Plug className={`${className} text-[#EA580C]`} />;
    case 'tang_nano_pin':
      return <Hash className={`${className} text-[#EA580C]`} />;
    case 'led':
      return <Lightbulb className={`${className} text-[#EA580C]`} />;
    case 'button':
      return <CircleDot className={`${className} text-[#EA580C]`} />;
    case 'pmod_8':
      return <Grid2x2 className={`${className} text-[#EA580C]`} />;
    case 'uart_bridge':
      return <Radio className={`${className} text-[#EA580C]`} />;
    default:
      return <Cpu className={`${className} text-slate-600`} />;
  }
}

function renderCategoryIcon(categoryId: string): React.ReactNode {
  switch (categoryId) {
    case 'core':
      return <Cpu className="w-3.5 h-3.5 text-[#2563EB]" />;
    case 'memory':
      return <Database className="w-3.5 h-3.5 text-[#7C3AED]" />;
    case 'peripheral':
      return <ArrowRightLeft className="w-3.5 h-3.5 text-[#059669]" />;
    case 'custom_csr':
      return <FileSpreadsheet className="w-3.5 h-3.5 text-[#D97706]" />;
    case 'io':
      return <Hash className="w-3.5 h-3.5 text-[#EA580C]" />;
    default:
      return null;
  }
}

export const BlockLibrarySidebar: React.FC<BlockLibrarySidebarProps> = ({
  collapsed,
  onToggleCollapse,
  onAddBlock,
}) => {
  const [filterText, setFilterText] = useState('');
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({
    core: true,
    memory: true,
    peripheral: true,
    custom_csr: true,
    io: true,
  });

  if (collapsed) {
    return (
      <aside className="w-[36px] bg-white border-r border-[#E2E4E8] flex flex-col items-center py-2.5 shrink-0 select-none">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Expand LiteX Block Library"
          className="p-1.5 rounded-[4px] text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  const normalizedFilter = filterText.trim().toLowerCase();

  return (
    <aside className="w-[228px] bg-white border-r border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Header */}
      <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#ECEEF2] shrink-0">
        <span className="text-[12.5px] font-semibold text-slate-800 whitespace-nowrap">
          LiteX Block Library
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse sidebar"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Close sidebar"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Filter input */}
      <div className="px-2 py-1.5 border-b border-[#F1F3F5] shrink-0">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter blocks..."
            className="w-full h-[26px] pl-7 pr-2 text-[11.5px] bg-[#FAFAFC] border border-[#D8DCE3] rounded-[4px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#CE3B34]"
          />
        </div>
      </div>

      {/* Category Tree */}
      <div className="flex-1 overflow-y-auto py-1 px-1">
        {BLOCK_LIBRARY_CATEGORIES.map((cat) => {
          const items = BLOCK_CATALOG.filter(
            (item) =>
              item.category === cat.id &&
              (!normalizedFilter ||
                item.label.toLowerCase().includes(normalizedFilter) ||
                item.blockType.toLowerCase().includes(normalizedFilter) ||
                item.description.toLowerCase().includes(normalizedFilter)),
          );
          if (normalizedFilter && items.length === 0) return null;

          const isOpen = normalizedFilter ? true : openCategories[cat.id];

          return (
            <div key={cat.id} className="mb-0.5">
              <button
                type="button"
                onClick={() =>
                  setOpenCategories((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                }
                className="w-full flex items-center gap-1.5 px-1.5 py-[3px] text-[11.5px] font-medium text-slate-800 hover:bg-slate-50 rounded-[3px]"
              >
                {isOpen ? (
                  <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                )}
                {renderCategoryIcon(cat.id)}
                <span className="truncate">{cat.label}</span>
              </button>

              {isOpen && (
                <div className="mt-0.5 space-y-[1px]">
                  {items.map((item) => (
                    <button
                      key={item.blockType}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-litex-block', item.blockType);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => onAddBlock(item)}
                      title={`${item.description} (Click or drag to canvas)`}
                      style={{ paddingLeft: '36px' }}
                      className="w-full flex items-center gap-2 pr-2 py-[2.5px] text-[11.5px] text-slate-700 hover:bg-[#FEF2F2] hover:text-[#C43E3E] rounded-[3px] transition-colors text-left group cursor-grab active:cursor-grabbing"
                    >
                      <span className="shrink-0">{renderCatalogIcon(item.blockType, 'w-3.5 h-3.5')}</span>
                      <span className="truncate flex-1">{item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
};
