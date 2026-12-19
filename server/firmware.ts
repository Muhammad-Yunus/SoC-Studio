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
  romBaseHex: string;
  uartBaseHex: string;
  timerBaseHex: string;
  ledBaseHex: string;
  ledInstName: string;
  ledWidth: number;
  ledActiveLow: boolean;
  pwmBaseHex: string | null;
}

export function extractSoCParams(
  project: Project,
  blocks: SchematicBlock[],
  _pinMappings: PinMapping[],
): FirmwareSoCParams {
  const safeSlug = sanitizeIdentifier(project.slug, 'litex_tang_nano9k_picorv');
  const cpuBlock = blocks.find((b) => b.blockType === 'picorv32' || b.blockType === 'vexriscv');
  const cpuType = cpuBlock?.blockType === 'vexriscv' ? 'vexriscv' : 'picorv32';
  // PicoRV32 standard on LiteX Tang Nano 9K is rv32im / rv32i (no compressed unless imc).
  // rv32i is universally safe across both PicoRV32 and VexRiscv LiteX variants.
  const march = 'rv32i';

  const crgBlock = blocks.find((b) => b.blockType === 'crg_pll');
  const sysClkMHz = Math.max(1, Number(crgBlock?.properties['Sys Clock (MHz)'] ?? Math.round(project.sysClkHz / 1_000_000)) || 27);
  const sysClkHz = sysClkMHz * 1_000_000;

  const memMapBlock = blocks.find((b) => b.blockType === 'memory_map');
  const romBlock = blocks.find((b) => b.blockType === 'integrated_rom');
  const sramBlock = blocks.find((b) => b.blockType === 'integrated_sram');
  const romSizeBytes = romBlock
    ? parseSizeBytes(romBlock.properties['Size (Bytes)'], 32768)
    : parseSizeBytes(memMapBlock?.properties['ROM Size'], 32768);
  const sramSizeBytes = sramBlock
    ? parseSizeBytes(sramBlock.properties['Size (Bytes)'], 16384)
    : parseSizeBytes(memMapBlock?.properties['SRAM Size'], 16384);

  const uartBlock = blocks.find((b) => b.blockType === 'uart');
  const baudRate = Math.max(1200, Number(uartBlock?.properties['Baud Rate'] ?? 115200) || 115200);
  const uartBaseHex = sanitizeHexAddress(uartBlock?.properties['Base Address'], '0xF0001000');

  const timerBlock = blocks.find((b) => b.blockType === 'timer');
  const timerBaseHex = sanitizeHexAddress(timerBlock?.properties['Base Address'], '0xF0002000');

  const ledBlock = blocks.find((b) => b.blockType === 'gpio_out');
  const ledBaseHex = sanitizeHexAddress(ledBlock?.properties['Base Address'], '0xF0004000');
  const ledInstName = sanitizeIdentifier(ledBlock?.instanceName ?? 'led_gpio', 'led_gpio').toLowerCase();
  const ledWidth = Math.max(1, Math.min(8, Math.round(Number(ledBlock?.properties['Width (Bits)'] ?? 3) || 3)));
  const polarityRaw = String(ledBlock?.properties['Active Polarity'] ?? ledBlock?.properties['Polarity'] ?? 'Active-Low');
  const ledActiveLow = /low/i.test(polarityRaw);

  const pwmBlock = blocks.find((b) => b.blockType === 'pwm');
  const pwmBaseHex = pwmBlock ? sanitizeHexAddress(pwmBlock.properties['Base Address'], '0xF0003000') : null;

  return {
    safeSlug,
    cpuType,
    march,
    sysClkHz,
    sysClkMHz,
    baudRate,
    romSizeBytes,
    sramSizeBytes,
    sramBaseHex: '0x10000000',
    romBaseHex: '0x00000000',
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

/* Default peripheral base addresses (overridden automatically when real LiteX csr.h exists) */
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

#define CSR_BASE 0xf0000000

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

#define CSR_BASE               0xF0000000UL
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
  const sramHex = `0x${params.sramSizeBytes.toString(16)}`;
  return `/* Bare-metal SRAM linker script for ${params.safeSlug} (${Math.round(params.sramSizeBytes / 1024)} KiB SRAM) */
OUTPUT_FORMAT("elf32-littleriscv")
OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY
{
    sram : ORIGIN = ${params.sramBaseHex}, LENGTH = ${sramHex}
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

    PROVIDE(_fstack = ORIGIN(sram) + LENGTH(sram) - 4);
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
 *   litex_term --serial-boot --kernel firmware.bin --kernel-adr ${params.sramBaseHex} COM10 --speed ${params.baudRate}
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

    uart_puts("\\n========================================\\n");
    uart_puts("  SoC Studio Bare-Metal Firmware Boot!\\n");
    uart_puts("  Project: " SOC_PROJECT_NAME "\\n");
    uart_puts("  CPU:     " SOC_CPU_TYPE " @ ${params.sysClkMHz} MHz\\n");
    uart_puts("========================================\\n\\n");

    while (1) {
        uint32_t pattern = 1U << (tick % SOC_LED_WIDTH);
        leds_write(pattern);

        uart_puts("[tick ");
        uart_print_hex(tick);
        uart_puts("] LED pattern = ");
        uart_print_hex(pattern);
        uart_puts("\\n");

        tick++;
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
\tlitex_term --serial-boot --kernel $< --kernel-adr ${params.sramBaseHex} COM10 --speed ${params.baudRate}

clean:
\trm -rf build
`;
}

export function generateDefaultFirmwareFiles(
  project: Project,
  blocks: SchematicBlock[],
  pinMappings: PinMapping[],
  realGeneratedHeaders?: Record<string, string> | null,
): FirmwareFile[] {
  const params = extractSoCParams(project, blocks, pinMappings);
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
