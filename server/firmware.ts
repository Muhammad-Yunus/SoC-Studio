import { parseSizeBytes } from '../src/lib/defaultProject.ts';
import type {
  FirmwareDiagnostic,
  FirmwareFile,
  FirmwareLanguage,
  FirmwareMemoryUsage,
  PinMapping,
  Project,
  SchematicBlock,
} from '../src/types/soc.ts';
import { sanitizeHexAddress, sanitizeIdentifier } from './codegen.ts';

const SAFE_FW_PATH_RE = /^[a-zA-Z0-9._-]+(\/[a-zA-Z0-9._-]+)*$/;

export function validateFirmwarePath(rawPath: string): string | null {
  const normalized = rawPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.length > 160) return null;
  if (normalized.includes('..') || normalized.includes('//')) return null;
  if (!SAFE_FW_PATH_RE.test(normalized)) return null;
  const base = normalized.split('/').pop() ?? '';
  if (!base || base === '.' || base === '..') return null;
  return normalized;
}

export function detectFirmwareLanguage(filePath: string): FirmwareLanguage {
  const lower = filePath.toLowerCase();
  const base = lower.split('/').pop() ?? lower;
  if (base === 'makefile' || lower.endsWith('.mk')) return 'makefile';
  if (lower.endsWith('.h')) return 'header';
  if (lower.endsWith('.c')) return 'c';
  if (lower.endsWith('.s') || lower.endsWith('.asm')) return 'asm';
  if (lower.endsWith('.ld')) return 'ld';
  return 'text';
}

export interface ParsedLitexMemoryMap {
  romBaseHex?: string;
  romSizeBytes?: number;
  sramBaseHex?: string;
  sramSizeBytes?: number;
  csrBaseHex?: string;
  csrBases: Record<string, string>;
}

function normalizeHex8(raw: string): string {
  const cleaned = raw.trim().replace(/[uUlL]+$/g, '');
  const val = parseInt(cleaned, 16);
  if (!Number.isFinite(val) || val < 0) return cleaned;
  return `0x${val.toString(16).toUpperCase().padStart(8, '0')}`;
}

function parseHexOrDec(raw: string): number | undefined {
  const cleaned = raw.trim().replace(/[uUlL]+$/g, '');
  if (/^0x[0-9a-fA-F]+$/.test(cleaned)) {
    const v = parseInt(cleaned, 16);
    return Number.isFinite(v) ? v : undefined;
  }
  if (/^[0-9]+$/.test(cleaned)) {
    const v = parseInt(cleaned, 10);
    return Number.isFinite(v) ? v : undefined;
  }
  return undefined;
}

/**
 * Parses real LiteX build outputs (mem.h, csr.h, regions.ld, csr.json) into a
 * normalized memory & CSR address map so UI, codegen, linker.ld, and litex_term
 * share one single source of truth.
 */
export function parseLitexMemoryMap(
  headers?: Record<string, string> | null,
  extras?: { regionsLd?: string | null; csrJson?: string | null },
): ParsedLitexMemoryMap {
  const result: ParsedLitexMemoryMap = { csrBases: {} };
  const memH = headers?.['mem.h'] ?? '';
  const csrH = headers?.['csr.h'] ?? '';

  if (memH) {
    const mRomBase = /#define\s+ROM_BASE\s+(0x[0-9a-fA-F]+)[uUlL]*/.exec(memH);
    const mRomSize = /#define\s+ROM_SIZE\s+(0x[0-9a-fA-F]+|[0-9]+)[uUlL]*/.exec(memH);
    const mSramBase = /#define\s+SRAM_BASE\s+(0x[0-9a-fA-F]+)[uUlL]*/.exec(memH);
    const mSramSize = /#define\s+SRAM_SIZE\s+(0x[0-9a-fA-F]+|[0-9]+)[uUlL]*/.exec(memH);
    const mCsrBase = /#define\s+CSR_BASE\s+(0x[0-9a-fA-F]+)[uUlL]*/.exec(memH);
    if (mRomBase) result.romBaseHex = normalizeHex8(mRomBase[1]);
    if (mRomSize) result.romSizeBytes = parseHexOrDec(mRomSize[1]);
    if (mSramBase) result.sramBaseHex = normalizeHex8(mSramBase[1]);
    if (mSramSize) result.sramSizeBytes = parseHexOrDec(mSramSize[1]);
    if (mCsrBase) result.csrBaseHex = normalizeHex8(mCsrBase[1]);
  }

  if (extras?.regionsLd) {
    const reSram = /\bsram\s*:\s*ORIGIN\s*=\s*(0x[0-9a-fA-F]+)\s*,\s*LENGTH\s*=\s*(0x[0-9a-fA-F]+|[0-9]+)/i.exec(
      extras.regionsLd,
    );
    if (reSram) {
      if (!result.sramBaseHex) result.sramBaseHex = normalizeHex8(reSram[1]);
      if (!result.sramSizeBytes) result.sramSizeBytes = parseHexOrDec(reSram[2]);
    }
    const reRom = /\brom\s*:\s*ORIGIN\s*=\s*(0x[0-9a-fA-F]+)\s*,\s*LENGTH\s*=\s*(0x[0-9a-fA-F]+|[0-9]+)/i.exec(
      extras.regionsLd,
    );
    if (reRom) {
      if (!result.romBaseHex) result.romBaseHex = normalizeHex8(reRom[1]);
      if (!result.romSizeBytes) result.romSizeBytes = parseHexOrDec(reRom[2]);
    }
  }

  if (extras?.csrJson) {
    try {
      const parsed = JSON.parse(extras.csrJson) as {
        memories?: {
          rom?: { base?: number | string; size?: number };
          sram?: { base?: number | string; size?: number };
          csr?: { base?: number | string };
        };
        csr_bases?: Record<string, number | string>;
      };
      const toHex8 = (v: number | string | undefined) => {
        if (typeof v === 'number' && Number.isFinite(v)) {
          return `0x${v.toString(16).toUpperCase().padStart(8, '0')}`;
        }
        if (typeof v === 'string' && /^0x[0-9a-fA-F]+$/i.test(v.trim())) {
          return normalizeHex8(v);
        }
        return undefined;
      };
      if (!result.romBaseHex && parsed.memories?.rom?.base !== undefined) {
        result.romBaseHex = toHex8(parsed.memories.rom.base);
      }
      if (!result.romSizeBytes && typeof parsed.memories?.rom?.size === 'number') {
        result.romSizeBytes = parsed.memories.rom.size;
      }
      if (!result.sramBaseHex && parsed.memories?.sram?.base !== undefined) {
        result.sramBaseHex = toHex8(parsed.memories.sram.base);
      }
      if (!result.sramSizeBytes && typeof parsed.memories?.sram?.size === 'number') {
        result.sramSizeBytes = parsed.memories.sram.size;
      }
      if (!result.csrBaseHex && parsed.memories?.csr?.base !== undefined) {
        result.csrBaseHex = toHex8(parsed.memories.csr.base);
      }
      if (parsed.csr_bases && typeof parsed.csr_bases === 'object') {
        for (const [k, v] of Object.entries(parsed.csr_bases)) {
          const hex = toHex8(v);
          if (hex) result.csrBases[k.toLowerCase()] = hex;
        }
      }
    } catch {
      // ignore malformed csr.json
    }
  }

  if (csrH) {
    const mCsrBase = /#define\s+CSR_BASE\s+\(?\s*(0x[0-9a-fA-F]+)[uUlL]*\s*\)?/.exec(csrH);
    if (!result.csrBaseHex && mCsrBase) {
      result.csrBaseHex = normalizeHex8(mCsrBase[1]);
    }
    const baseNum = result.csrBaseHex ? parseInt(result.csrBaseHex, 16) : NaN;
    const reAbs = /#define\s+CSR_([A-Z0-9_]+)_BASE\s+\(?\s*(0x[0-9a-fA-F]+)[uUlL]*\s*\)?/g;
    let m: RegExpExecArray | null;
    while ((m = reAbs.exec(csrH)) !== null) {
      result.csrBases[m[1].toLowerCase()] = normalizeHex8(m[2]);
    }
    if (Number.isFinite(baseNum)) {
      const reRel = /#define\s+CSR_([A-Z0-9_]+)_BASE\s+\(\s*CSR_BASE\s*\+\s*(0x[0-9a-fA-F]+)[uUlL]*\s*\)/g;
      while ((m = reRel.exec(csrH)) !== null) {
        const off = parseInt(m[2], 16);
        if (Number.isFinite(off)) {
          result.csrBases[m[1].toLowerCase()] = `0x${(baseNum + off).toString(16).toUpperCase().padStart(8, '0')}`;
        }
      }
    }
  }

  return result;
}

export interface FirmwareSoCParams {
  safeSlug: string;
  cpuType: 'picorv32' | 'vexriscv';
  march: string;
  sysClkHz: number;
  sysClkMHz: number;
  baudRate: number;
  romSizeBytes: number;
  sramSizeBytes: number;
  sramBaseHex: string;
  sramBaseNum: number;
  fwLoadAddrHex: string;
  fwLoadAddrNum: number;
  fwMaxSizeBytes: number;
  biosSramEndHex: string | null;
  biosSramEndNum: number | null;
  romBaseHex: string;
  csrBaseHex: string;
  uartBaseHex: string;
  timerBaseHex: string;
  ledBaseHex: string;
  ledInstName: string;
  ledWidth: number;
  ledActiveLow: boolean;
  pwmBaseHex: string | null;
}

function alignUp(val: number, align: number): number {
  return Math.ceil(val / align) * align;
}

function alignDown(val: number, align: number): number {
  return Math.floor(val / align) * align;
}

function formatHex8(val: number): string {
  return `0x${(val >>> 0).toString(16).padStart(8, '0')}`;
}

/** Read ELF32 e_entry (returns null if buffer is not a valid little-endian ELF32). */
export function readElf32Entry(buf: Buffer): number | null {
  if (
    buf.length < 52 ||
    buf[0] !== 0x7f ||
    buf[1] !== 0x45 ||
    buf[2] !== 0x4c ||
    buf[3] !== 0x46 ||
    buf[4] !== 1 ||
    buf[5] !== 1
  ) {
    return null;
  }
  return buf.readUInt32LE(24) >>> 0;
}

/**
 * Scan a LiteX BIOS ELF32 for writable SHF_ALLOC|SHF_WRITE sections (or PT_LOAD PF_W
 * segments as fallback) located inside [sramBase, sramBase + sramSize).
 * Returns the highest occupied byte address (exclusive), or null if none found.
 */
export function readElf32SramEnd(buf: Buffer, sramBase: number, sramSize: number): number | null {
  if (readElf32Entry(buf) === null) return null;
  const sramEndLimit = (sramBase + sramSize) >>> 0;
  let maxEnd: number | null = null;

  const shOff = buf.readUInt32LE(32);
  const shEntSize = buf.readUInt16LE(46);
  const shNum = buf.readUInt16LE(48);
  const SHF_WRITE = 0x1;
  const SHF_ALLOC = 0x2;

  if (shOff > 0 && shEntSize >= 40 && shNum > 0) {
    for (let i = 0; i < shNum; i++) {
      const off = shOff + i * shEntSize;
      if (off + 24 > buf.length) break;
      const shFlags = buf.readUInt32LE(off + 8);
      const shAddr = buf.readUInt32LE(off + 12) >>> 0;
      const shSize = buf.readUInt32LE(off + 20) >>> 0;
      if (shSize === 0) continue;
      if ((shFlags & (SHF_WRITE | SHF_ALLOC)) !== (SHF_WRITE | SHF_ALLOC)) continue;
      if (shAddr >= sramBase && shAddr < sramEndLimit) {
        const end = Math.min(sramEndLimit, (shAddr + shSize) >>> 0);
        if (maxEnd === null || end > maxEnd) maxEnd = end;
      }
    }
  }

  if (maxEnd !== null) return maxEnd;

  // Fallback to writable PT_LOAD segments (useful if section headers were stripped)
  const phOff = buf.readUInt32LE(28);
  const phEntSize = buf.readUInt16LE(42);
  const phNum = buf.readUInt16LE(44);
  const PT_LOAD = 1;
  const PF_W = 0x2;
  if (phOff > 0 && phEntSize >= 32 && phNum > 0) {
    for (let i = 0; i < phNum; i++) {
      const off = phOff + i * phEntSize;
      if (off + 28 > buf.length) break;
      const pType = buf.readUInt32LE(off);
      const pVaddr = buf.readUInt32LE(off + 8) >>> 0;
      const pMemSz = buf.readUInt32LE(off + 20) >>> 0;
      const pFlags = buf.readUInt32LE(off + 24);
      if (pType !== PT_LOAD || pMemSz === 0 || (pFlags & PF_W) === 0) continue;
      if (pVaddr >= sramBase && pVaddr < sramEndLimit) {
        const end = Math.min(sramEndLimit, (pVaddr + pMemSz) >>> 0);
        if (maxEnd === null || end > maxEnd) maxEnd = end;
      }
    }
  }
  return maxEnd;
}

/**
 * Compute a safe SRAM load window for LiteX serialboot when running without DRAM.
 * LiteX BIOS places its live .data/.bss at the bottom of SRAM (0x01000000+) and its
 * stack at the top of SRAM downward. Uploading firmware.bin directly to 0x01000000
 * overwrites live BIOS globals mid-transfer and crashes serialboot (~byte 256 / 40-46%).
 */
export function computeSafeFirmwareLoadRegion(
  sramBase: number,
  sramSize: number,
  biosSramEnd: number | null,
): { loadAddr: number; maxSizeBytes: number } {
  const sramEnd = (sramBase + sramSize) >>> 0;
  // Large external RAM (>= 1 MiB) does not host BIOS globals
  if (sramSize >= 0x100000 && biosSramEnd === null) {
    return { loadAddr: sramBase >>> 0, maxSizeBytes: sramSize };
  }
  const stackGuard = Math.min(0x800, Math.max(0x400, Math.floor(sramSize / 8)));
  let loadOffset: number;
  if (biosSramEnd !== null && biosSramEnd > sramBase && biosSramEnd < sramEnd) {
    loadOffset = alignUp((biosSramEnd - sramBase) + 0x400, 0x100);
    loadOffset = Math.max(0x800, loadOffset);
  } else {
    // Safe fallback when bios.elf isn't available yet: reserve lower half (up to 8 KiB) for BIOS
    loadOffset = alignDown(Math.min(0x2000, Math.floor(sramSize / 2)), 0x100);
  }

  let loadAddr = (sramBase + loadOffset) >>> 0;
  let maxSizeBytes = sramEnd - stackGuard - loadAddr;

  // Gracefully tighten guard margins if SRAM is tiny or BIOS .bss is unusually large
  if (maxSizeBytes < 0x800 && biosSramEnd !== null && biosSramEnd > sramBase && biosSramEnd < sramEnd) {
    const tightOffset = alignUp((biosSramEnd - sramBase) + 0x200, 0x100);
    loadAddr = (sramBase + tightOffset) >>> 0;
    maxSizeBytes = sramEnd - 0x200 - loadAddr;
  }
  if (maxSizeBytes < 0x400) {
    loadAddr = sramBase >>> 0;
    maxSizeBytes = sramSize;
  }
  return { loadAddr, maxSizeBytes };
}

export function extractSoCParams(
  project: Project,
  blocks: SchematicBlock[],
  _pinMappings: PinMapping[],
  realMap?: ParsedLitexMemoryMap | null,
  biosSramEndNum: number | null = null,
): FirmwareSoCParams {
  const safeSlug = sanitizeIdentifier(project.slug, 'litex_tang_nano9k_picorv');
  const cpuBlock = blocks.find((b) => b.blockType === 'picorv32' || b.blockType === 'vexriscv');
  const cpuType = cpuBlock?.blockType === 'vexriscv' ? 'vexriscv' : 'picorv32';
  // PicoRV32 standard on LiteX Tang Nano 9K is rv32i (no compressed or standard CSR instructions).
  const march = 'rv32i';

  const crgBlock = blocks.find((b) => b.blockType === 'crg_pll');
  const sysClkMHz = Math.max(1, Number(crgBlock?.properties['Sys Clock (MHz)'] ?? Math.round(project.sysClkHz / 1_000_000)) || 27);
  const sysClkHz = sysClkMHz * 1_000_000;

  const memMapBlock = blocks.find((b) => b.blockType === 'memory_map');
  const romBlock = blocks.find((b) => b.blockType === 'integrated_rom');
  const sramBlock = blocks.find((b) => b.blockType === 'integrated_sram');
  const romSizeBytes =
    realMap?.romSizeBytes ??
    (romBlock
      ? parseSizeBytes(romBlock.properties['Size (Bytes)'], 32768)
      : parseSizeBytes(memMapBlock?.properties['ROM Size'], 32768));
  const sramSizeBytes =
    realMap?.sramSizeBytes ??
    (sramBlock
      ? parseSizeBytes(sramBlock.properties['Size (Bytes)'], 16384)
      : parseSizeBytes(memMapBlock?.properties['SRAM Size'], 16384));

  const romBaseHex =
    realMap?.romBaseHex ?? sanitizeHexAddress(romBlock?.properties['Base Address'], '0x00000000');
  const sramBaseHex =
    realMap?.sramBaseHex ?? sanitizeHexAddress(sramBlock?.properties['Base Address'], '0x01000000');
  const sramBaseNum = (parseInt(sramBaseHex, 16) || 0x01000000) >>> 0;
  const safeBiosEnd =
    biosSramEndNum !== null && biosSramEndNum > sramBaseNum && biosSramEndNum < sramBaseNum + sramSizeBytes
      ? biosSramEndNum
      : null;
  const { loadAddr: fwLoadAddrNum, maxSizeBytes: fwMaxSizeBytes } = computeSafeFirmwareLoadRegion(
    sramBaseNum,
    sramSizeBytes,
    safeBiosEnd,
  );
  const fwLoadAddrHex = formatHex8(fwLoadAddrNum);
  const biosSramEndHex = safeBiosEnd !== null ? formatHex8(safeBiosEnd) : null;
  const csrBaseHex = realMap?.csrBaseHex ?? '0x82000000';

  const uartBlock = blocks.find((b) => b.blockType === 'uart');
  const baudRate = Math.max(1200, Number(uartBlock?.properties['Baud Rate'] ?? 115200) || 115200);
  const uartBaseHex =
    realMap?.csrBases['uart'] ?? sanitizeHexAddress(uartBlock?.properties['Base Address'], '0x82003000');

  const timerBlock = blocks.find((b) => b.blockType === 'timer');
  const timerBaseHex =
    realMap?.csrBases['timer0'] ?? sanitizeHexAddress(timerBlock?.properties['Base Address'], '0x82002000');

  const ledBlock = blocks.find((b) => b.blockType === 'gpio_out');
  const ledInstName = sanitizeIdentifier(ledBlock?.instanceName ?? 'led_gpio', 'led_gpio').toLowerCase();
  const ledBaseHex =
    realMap?.csrBases[ledInstName] ??
    realMap?.csrBases['led_gpio'] ??
    sanitizeHexAddress(ledBlock?.properties['Base Address'], '0x82001800');
  const ledWidth = Math.max(1, Math.min(8, Math.round(Number(ledBlock?.properties['Width (Bits)'] ?? 3) || 3)));
  const polarityRaw = String(ledBlock?.properties['Active Polarity'] ?? ledBlock?.properties['Polarity'] ?? 'Active-Low');
  const ledActiveLow = /low/i.test(polarityRaw);

  const pwmBlock = blocks.find((b) => b.blockType === 'pwm');
  const pwmInstName = pwmBlock ? sanitizeIdentifier(pwmBlock.instanceName, 'pwm_0').toLowerCase() : '';
  const pwmBaseHex = pwmBlock
    ? (realMap?.csrBases[pwmInstName] ??
        realMap?.csrBases['pwm_0'] ??
        sanitizeHexAddress(pwmBlock.properties['Base Address'], '0x82002800'))
    : null;

  return {
    safeSlug,
    cpuType,
    march,
    sysClkHz,
    sysClkMHz,
    baudRate,
    romSizeBytes,
    sramSizeBytes,
    sramBaseHex,
    sramBaseNum,
    fwLoadAddrHex,
    fwLoadAddrNum,
    fwMaxSizeBytes,
    biosSramEndHex,
    biosSramEndNum: safeBiosEnd,
    romBaseHex,
    csrBaseHex,
    uartBaseHex,
    timerBaseHex,
    ledBaseHex,
    ledInstName,
    ledWidth,
    ledActiveLow,
    pwmBaseHex,
  };
}

export function generateSocConfigHeader(params: FirmwareSoCParams): string {
  const sramHex = `0x${params.sramSizeBytes.toString(16).toUpperCase()}`;
  const romHex = `0x${params.romSizeBytes.toString(16).toUpperCase()}`;
  const ledMask = `0x${((1 << params.ledWidth) - 1).toString(16).toUpperCase()}`;

  return `/* Auto-synced from SoC Design (${params.safeSlug}) — edit hardware in SoC Design view */
#ifndef __SOC_CONFIG_H
#define __SOC_CONFIG_H

#include <stdint.h>

#define SOC_PROJECT_NAME    "${params.safeSlug}"
#define SOC_CPU_TYPE        "${params.cpuType}"
#define SOC_SYS_CLK_HZ      ${params.sysClkHz}UL
#define SOC_UART_BAUDRATE   ${params.baudRate}UL

#define SOC_ROM_BASE        ${params.romBaseHex}UL
#define SOC_ROM_SIZE        ${romHex}UL
#define SOC_SRAM_BASE       ${params.sramBaseHex}UL
#define SOC_SRAM_SIZE       ${sramHex}UL
#define SOC_FW_LOAD_BASE    ${params.fwLoadAddrHex}UL
#define SOC_FW_MAX_SIZE     0x${params.fwMaxSizeBytes.toString(16).toUpperCase()}UL
#define SOC_CSR_BASE        ${params.csrBaseHex}UL

/* Default peripheral base addresses (synced automatically from real LiteX mem.h / csr.h) */
#define SOC_UART_BASE       ${params.uartBaseHex}UL
#define SOC_TIMER0_BASE     ${params.timerBaseHex}UL
#define SOC_LED_BASE        ${params.ledBaseHex}UL
#define SOC_LED_WIDTH       ${params.ledWidth}
#define SOC_LED_MASK        ${ledMask}UL
#define SOC_LED_ACTIVE_LOW  ${params.ledActiveLow ? 1 : 0}
${params.pwmBaseHex ? `#define SOC_PWM_BASE        ${params.pwmBaseHex}UL\n` : ''}
static inline void mmio_write32(uint32_t addr, uint32_t val) {
    *((volatile uint32_t *)addr) = val;
}

static inline uint32_t mmio_read32(uint32_t addr) {
    return *((volatile uint32_t *)addr);
}

#endif /* __SOC_CONFIG_H */
`;
}

export function generateFallbackSocHeader(params: FirmwareSoCParams): string {
  return `/* Fallback generated SoC config for ${params.safeSlug}.
 * Synced automatically from LiteX software/include/generated/soc.h when available.
 */
#ifndef __GENERATED_SOC_H
#define __GENERATED_SOC_H

#define CONFIG_CLOCK_FREQUENCY ${params.sysClkHz}
#define CONFIG_CPU_TYPE_${params.cpuType.toUpperCase()}
#define CONFIG_CPU_HUMAN_NAME "${params.cpuType}"
#define CONFIG_CSR_DATA_WIDTH 32
#define CONFIG_CSR_ALIGNMENT 32
#define CONFIG_BUS_STANDARD "wishbone"
#define CONFIG_BUS_DATA_WIDTH 32
#define CONFIG_BUS_ADDRESS_WIDTH 32

#endif /* __GENERATED_SOC_H */
`;
}

export function generateFallbackMemHeader(params: FirmwareSoCParams): string {
  const sramHex = `0x${params.sramSizeBytes.toString(16)}`;
  const romHex = `0x${params.romSizeBytes.toString(16)}`;
  return `/* Fallback generated memory map for ${params.safeSlug}.
 * Synced automatically from LiteX software/include/generated/mem.h when available.
 */
#ifndef __GENERATED_MEM_H
#define __GENERATED_MEM_H

#define ROM_BASE ${params.romBaseHex}
#define ROM_SIZE ${romHex}

#define SRAM_BASE ${params.sramBaseHex}
#define SRAM_SIZE ${sramHex}

#define CSR_BASE ${params.csrBaseHex}

#endif /* __GENERATED_MEM_H */
`;
}

export function generateLitexSystemHeader(): string {
  return `/* Minimal bare-metal LiteX system.h compatibility header (generated by SoC Studio) */
#ifndef __SOC_STUDIO_SYSTEM_H
#define __SOC_STUDIO_SYSTEM_H

#include <stdint.h>

#ifndef flush_cpu_icache
static inline void flush_cpu_icache(void) {}
#endif

#ifndef flush_cpu_dcache
static inline void flush_cpu_dcache(void) {}
#endif

#ifndef flush_l2_cache
static inline void flush_l2_cache(void) {}
#endif

#ifndef busy_wait
static inline void busy_wait(unsigned int ms) {
    volatile unsigned int count = ms * 2700U;
    while (count--) {
        __asm__ volatile ("nop");
    }
}
#endif

#ifndef busy_wait_us
static inline void busy_wait_us(unsigned int us) {
    volatile unsigned int count = us * 3U;
    while (count--) {
        __asm__ volatile ("nop");
    }
}
#endif

#endif /* __SOC_STUDIO_SYSTEM_H */
`;
}

export function generateLitexCommonHeader(): string {
  return `/* Minimal bare-metal LiteX hw/common.h compatibility header (generated by SoC Studio) */
#ifndef __HW_COMMON_H
#define __HW_COMMON_H

#include <stdint.h>
#include <stddef.h>
#include <generated/soc.h>
#include <system.h>

#ifndef MMPTR
#define MMPTR(x) (*((volatile uint32_t *)(x)))
#endif

#ifndef CONFIG_CSR_DATA_WIDTH
#define CONFIG_CSR_DATA_WIDTH 32
#endif

#ifndef CSR_MMPTR
#if CONFIG_CSR_DATA_WIDTH == 8
#define CSR_MMPTR(x) (*((volatile uint8_t *)(x)))
#elif CONFIG_CSR_DATA_WIDTH == 16
#define CSR_MMPTR(x) (*((volatile uint16_t *)(x)))
#elif CONFIG_CSR_DATA_WIDTH == 64
#define CSR_MMPTR(x) (*((volatile uint64_t *)(x)))
#else
#define CSR_MMPTR(x) (*((volatile uint32_t *)(x)))
#endif
#endif

#ifndef csr_io_fence
#define csr_io_fence() __asm__ volatile ("" ::: "memory")
#endif

#ifndef CSR_ACCESSORS_DEFINED
#define CSR_ACCESSORS_DEFINED

static inline void csr_write_simple(unsigned long v, unsigned long a) {
    CSR_MMPTR(a) = (uint32_t)v;
    csr_io_fence();
}

static inline unsigned long csr_read_simple(unsigned long a) {
    unsigned long r;
    csr_io_fence();
    r = (unsigned long)CSR_MMPTR(a);
    csr_io_fence();
    return r;
}

#endif /* CSR_ACCESSORS_DEFINED */

#ifndef csr_writel
static inline void csr_writel(uint32_t value, unsigned long addr) {
    *((volatile uint32_t *)addr) = value;
}
#endif

#ifndef csr_readl
static inline uint32_t csr_readl(unsigned long addr) {
    return *((volatile uint32_t *)addr);
}
#endif

#endif /* __HW_COMMON_H */
`;
}

export function generateFallbackCsrHeader(params: FirmwareSoCParams): string {
  return `/* Fallback generated CSR map for ${params.safeSlug}.
 * Click "Sync SoC Headers" after running Build SoC to pull the exact LiteX csr.h.
 */
#ifndef __GENERATED_CSR_H
#define __GENERATED_CSR_H

#include <stdint.h>
#include <generated/soc.h>
#include <system.h>
#ifndef CSR_ACCESSORS_DEFINED
#include <hw/common.h>
#endif

#define CSR_BASE               ${params.csrBaseHex}UL
#define CSR_UART_BASE          ${params.uartBaseHex}UL
#define CSR_UART_RXTX_ADDR     (CSR_UART_BASE + 0x00UL)
#define CSR_UART_TXFULL_ADDR   (CSR_UART_BASE + 0x04UL)
#define CSR_UART_RXEMPTY_ADDR  (CSR_UART_BASE + 0x08UL)
#define CSR_UART_EV_PENDING_ADDR (CSR_UART_BASE + 0x10UL)

#define CSR_${params.ledInstName.toUpperCase()}_BASE     ${params.ledBaseHex}UL
#define CSR_${params.ledInstName.toUpperCase()}_OUT_ADDR (CSR_${params.ledInstName.toUpperCase()}_BASE + 0x00UL)

#endif /* __GENERATED_CSR_H */
`;
}

export function generateLinkerScript(params: FirmwareSoCParams): string {
  const fwLenHex = `0x${params.fwMaxSizeBytes.toString(16)}`;
  const stackTopHex = formatHex8(params.sramBaseNum + params.sramSizeBytes - 4);
  const biosNote = params.biosSramEndHex
    ? `BIOS .data/.bss ends at ${params.biosSramEndHex}`
    : `lower ${Math.round((params.fwLoadAddrNum - params.sramBaseNum) / 1024)} KiB reserved for BIOS .data/.bss`;
  return `/* Bare-metal SRAM linker script for ${params.safeSlug} (${Math.round(params.sramSizeBytes / 1024)} KiB SRAM)
 * Safe serialboot load window: ${params.fwLoadAddrHex} (max ${Math.round(params.fwMaxSizeBytes / 1024)} KiB)
 * Leaves running LiteX BIOS untouched during SFL UART upload (${biosNote}).
 */
OUTPUT_FORMAT("elf32-littleriscv")
OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY
{
    sram : ORIGIN = ${params.fwLoadAddrHex}, LENGTH = ${fwLenHex}
}

SECTIONS
{
    .text : ALIGN(4)
    {
        KEEP(*(.text.start))
        *(.text*)
        *(.rodata*)
        . = ALIGN(4);
    } > sram

    .data : ALIGN(4)
    {
        _fdata = .;
        *(.data*)
        *(.sdata*)
        . = ALIGN(4);
        _edata = .;
    } > sram

    .bss (NOLOAD) : ALIGN(4)
    {
        _fbss = .;
        *(.bss*)
        *(.sbss*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
    } > sram

    /* After SFL_CMD_JUMP enters _start, firmware owns all of SRAM */
    PROVIDE(_fstack = ${stackTopHex});
}
`;
}

export function generateStartupAsm(): string {
  return `/* Minimal bare-metal RISC-V entry point for LiteX SRAM boot */
    .section .text.start
    .global _start
_start:
    /* Set stack pointer to top of SRAM */
    la sp, _fstack

    /* Clear .bss section */
    la t0, _fbss
    la t1, _ebss
1:
    bgeu t0, t1, 2f
    sw zero, 0(t0)
    addi t0, t0, 4
    j 1b
2:
    /* Jump into C main() */
    call main

    /* Park CPU safely if main() ever returns */
3:
    j 3b
`;
}

export function generateDefaultMainC(params: FirmwareSoCParams): string {
  const ledMacroPrefix = `CSR_${params.ledInstName.toUpperCase()}_OUT_ADDR`;
  return `/*
 * Bare-Metal C Firmware — ${params.safeSlug}
 * Target: Sipeed Tang Nano 9K (${params.cpuType.toUpperCase()} @ ${params.sysClkMHz} MHz, ${Math.round(params.sramSizeBytes / 1024)} KiB SRAM)
 *
 * Upload without re-synthesizing FPGA:
 *   litex_term --serial-boot --kernel firmware.bin --kernel-adr ${params.fwLoadAddrHex} --safe --speed ${params.baudRate} COM26
 */

#include <stdint.h>
#include "soc_config.h"

#ifdef __has_include
  #if __has_include("generated/csr.h")
    #include "generated/csr.h"
  #endif
#endif

/* UART0 register helpers (auto-adapted to LiteX csr.h when available) */
static void uart_putc(char c) {
#if defined(CSR_UART_TXFULL_ADDR) && defined(CSR_UART_RXTX_ADDR)
    while (csr_read_simple(CSR_UART_TXFULL_ADDR)) {
        /* wait for TX FIFO space */
    }
    csr_write_simple((uint32_t)(uint8_t)c, CSR_UART_RXTX_ADDR);
#else
    while (mmio_read32(SOC_UART_BASE + 0x04UL)) {
    }
    mmio_write32(SOC_UART_BASE + 0x00UL, (uint32_t)(uint8_t)c);
#endif
}

static void uart_puts(const char *s) {
    while (*s) {
        if (*s == '\\n') {
            uart_putc('\\r');
        }
        uart_putc(*s++);
    }
}

static void uart_print_hex(uint32_t val) {
    static const char hex[] = "0123456789ABCDEF";
    uart_puts("0x");
    for (int shift = 28; shift >= 0; shift -= 4) {
        uart_putc(hex[(val >> shift) & 0xFU]);
    }
}

static void leds_write(uint32_t pattern) {
    uint32_t value = pattern & SOC_LED_MASK;
#if defined(${ledMacroPrefix})
    csr_write_simple(value, ${ledMacroPrefix});
#elif defined(CSR_LED_GPIO_OUT_ADDR)
    csr_write_simple(value, CSR_LED_GPIO_OUT_ADDR);
#else
    mmio_write32(SOC_LED_BASE, value);
#endif
}

static void delay_cycles(volatile uint32_t count) {
    while (count--) {
        __asm__ volatile ("nop");
    }
}

int main(void) {
    uint32_t tick = 0;
    uint32_t shift = 0;

    uart_puts("\\n=== SoC Studio Firmware Boot ===\\n");
    uart_puts("Project: " SOC_PROJECT_NAME "\\n");
    uart_puts("CPU: " SOC_CPU_TYPE " @ ${params.sysClkMHz} MHz\\n\\n");

    while (1) {
        uint32_t pattern = 1U << shift;
        leds_write(pattern);

        uart_puts("[tick ");
        uart_print_hex(tick);
        uart_puts("] LED = ");
        uart_print_hex(pattern);
        uart_puts("\\n");

        tick++;
        if (++shift >= SOC_LED_WIDTH) {
            shift = 0;
        }
        delay_cycles(SOC_SYS_CLK_HZ / 12UL);
    }

    return 0;
}
`;
}

export function generateMakefile(params: FirmwareSoCParams): string {
  return `# Standalone bare-metal RISC-V Makefile for ${params.safeSlug}
CC      := riscv-none-elf-gcc
OBJCOPY := riscv-none-elf-objcopy
SIZE    := riscv-none-elf-size

ARCH    := ${params.march}
ABI     := ilp32
CFLAGS  := -march=$(ARCH) -mabi=$(ABI) -Os -Wall -Wextra -ffreestanding -nostdlib -nostartfiles -Iinclude -Iinclude/generated
LDFLAGS := -T linker.ld -nostdlib -nostartfiles -lgcc

SRCS    := src/startup.S src/main.c
TARGET  := build/firmware

.PHONY: all clean upload

all: $(TARGET).bin

$(TARGET).elf: $(SRCS) linker.ld
\t@mkdir -p build
\t$(CC) $(CFLAGS) $(SRCS) -o $@ $(LDFLAGS)
\t$(SIZE) $@

$(TARGET).bin: $(TARGET).elf
\t$(OBJCOPY) -O binary $< $@

upload: $(TARGET).bin
\tlitex_term --serial-boot --kernel $< --kernel-adr ${params.fwLoadAddrHex} --safe --speed ${params.baudRate} COM26

clean:
\trm -rf build
`;
}

export function generateDefaultFirmwareFiles(
  project: Project,
  blocks: SchematicBlock[],
  pinMappings: PinMapping[],
  realGeneratedHeaders?: Record<string, string> | null,
  realMap?: ParsedLitexMemoryMap | null,
  biosSramEndNum: number | null = null,
): FirmwareFile[] {
  const params = extractSoCParams(project, blocks, pinMappings, realMap, biosSramEndNum);
  const realCsr = realGeneratedHeaders?.['csr.h'];
  const realSoc = realGeneratedHeaders?.['soc.h'];
  const realMem = realGeneratedHeaders?.['mem.h'];

  const files: FirmwareFile[] = [
    {
      path: 'src/main.c',
      language: 'c',
      content: generateDefaultMainC(params),
      readonly: false,
    },
    {
      path: 'src/startup.S',
      language: 'asm',
      content: generateStartupAsm(),
      readonly: false,
    },
    {
      path: 'include/soc_config.h',
      language: 'header',
      content: generateSocConfigHeader(params),
      readonly: true,
    },
    {
      path: 'include/system.h',
      language: 'header',
      content: generateLitexSystemHeader(),
      readonly: true,
    },
    {
      path: 'include/hw/common.h',
      language: 'header',
      content: generateLitexCommonHeader(),
      readonly: true,
    },
    {
      path: 'include/generated/soc.h',
      language: 'header',
      content: realSoc ?? generateFallbackSocHeader(params),
      readonly: true,
    },
    {
      path: 'include/generated/mem.h',
      language: 'header',
      content: realMem ?? generateFallbackMemHeader(params),
      readonly: true,
    },
    {
      path: 'include/generated/csr.h',
      language: 'header',
      content: realCsr ?? generateFallbackCsrHeader(params),
      readonly: true,
    },
    {
      path: 'linker.ld',
      language: 'ld',
      content: generateLinkerScript(params),
      readonly: false,
    },
    {
      path: 'Makefile',
      language: 'makefile',
      content: generateMakefile(params),
      readonly: false,
    },
  ];

  if (realGeneratedHeaders) {
    for (const [name, content] of Object.entries(realGeneratedHeaders)) {
      if (name === 'csr.h' || name === 'soc.h' || name === 'mem.h') continue;
      if (!/^[a-zA-Z0-9._-]+\.h$/.test(name)) continue;
      files.push({
        path: `include/generated/${name}`,
        language: 'header',
        content,
        readonly: true,
      });
    }
  }

  return files;
}

export function parseGccDiagnostics(output: string): FirmwareDiagnostic[] {
  const diagnostics: FirmwareDiagnostic[] = [];
  const seen = new Set<string>();
  const re = /^(?:[A-Za-z]:)?([^:\r\n]+):(\d+):(?:(\d+):)?\s*(fatal error|error|warning|note):\s*(.+)$/i;

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = re.exec(line);
    if (!m) continue;
    const rawFile = m[1].replace(/\\/g, '/');
    const fwMarker = rawFile.lastIndexOf('/firmware/');
    const relFile = fwMarker >= 0 ? rawFile.slice(fwMarker + '/firmware/'.length) : rawFile;
    const lineNum = Math.max(1, parseInt(m[2], 10) || 1);
    const colNum = m[3] ? Math.max(1, parseInt(m[3], 10) || 1) : undefined;
    const sevRaw = m[4].toLowerCase();
    const severity: FirmwareDiagnostic['severity'] =
      sevRaw.includes('error') ? 'error' : sevRaw === 'warning' ? 'warning' : 'info';
    const message = m[5].trim();
    const key = `${relFile}:${lineNum}:${severity}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);

    diagnostics.push({
      severity,
      source: 'gcc',
      file: relFile,
      line: lineNum,
      column: colNum,
      code: severity === 'error' ? 'GCC-ERR' : severity === 'warning' ? 'GCC-WARN' : 'GCC-NOTE',
      message,
    });
  }
  return diagnostics;
}

export function parseSizeOutput(
  output: string,
  sramSize: number,
  binSize: number,
): FirmwareMemoryUsage | undefined {
  for (const rawLine of output.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+/.exec(rawLine);
    if (!m) continue;
    const text = parseInt(m[1], 10) || 0;
    const data = parseInt(m[2], 10) || 0;
    const bss = parseInt(m[3], 10) || 0;
    return {
      text,
      data,
      bss,
      totalUsed: text + data + bss,
      sramSize,
      binSize,
    };
  }
  return undefined;
}
