import type {
  GeneratedFile,
  PinMapping,
  Project,
  SchematicBlock,
  SchematicNet,
} from '../src/types/soc.ts';
import {
  TANG_NANO_9K_BTN_POOL,
  TANG_NANO_9K_LED_POOL,
  parseSizeBytes,
} from '../src/lib/defaultProject.ts';

const SAFE_IDENT_RE = /^[a-zA-Z0-9_-]+$/;
const SAFE_HEX_RE = /^0x[0-9a-fA-F]+$/;

export function sanitizeIdentifier(input: string, fallback: string): string {
  const cleaned = input.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned || !SAFE_IDENT_RE.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

export function validateIdentifierStrict(input: string, label: string): string {
  if (!SAFE_IDENT_RE.test(input)) {
    throw new Error(`Invalid ${label}: must match ^[a-zA-Z0-9_-]+$`);
  }
  return input;
}

export function sanitizeHexAddress(input: string | number | boolean | undefined, fallback: string): string {
  const str = String(input ?? '').trim();
  return SAFE_HEX_RE.test(str) ? str : fallback;
}

export function sanitizePinNumber(pin: string): string {
  const digits = pin.replace(/[^0-9]/g, '');
  return digits || '10';
}

function toHex(num: number): string {
  return `0x${Math.max(0, Math.round(num)).toString(16)}`;
}

function parseFirstInt(raw: string | number | boolean | undefined, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const m = /[0-9]+/.exec(String(raw ?? ''));
  return m ? parseInt(m[0], 10) : fallback;
}

export function generateSoCArtifacts(
  project: Project,
  blocks: SchematicBlock[],
  _nets: SchematicNet[],
  pinMappings: PinMapping[],
): GeneratedFile[] {
  const safeSlug = sanitizeIdentifier(project.slug, 'litex_tang_nano9k_picorv');

  // CPU properties
  const cpuBlock = blocks.find((b) => b.blockType === 'picorv32' || b.blockType === 'vexriscv');
  const cpuType = cpuBlock?.blockType === 'vexriscv' ? 'vexriscv' : 'picorv32';
  const cpuVariant = sanitizeIdentifier(String(cpuBlock?.properties['CPU Variant'] ?? 'standard'), 'standard');
  const cpuResetAddr = sanitizeHexAddress(cpuBlock?.properties['Reset Vector'], '0x00000000');

  // CRG / GowinPLL properties
  const crgBlock = blocks.find((b) => b.blockType === 'crg_pll');
  const inputOscMHz = Math.max(1, Number(crgBlock?.properties['Input Osc (MHz)'] ?? 27) || 27);
  const sysClkMHz = Math.max(1, Number(crgBlock?.properties['Sys Clock (MHz)'] ?? 27) || 27);

  const crgResetSource = String(crgBlock?.properties['Reset Source'] ?? 'Pin 3 (S1)');
  const crgResetActive = String(crgBlock?.properties['Reset Active'] ?? 'Low (btn_s1)');
  const crgResetHigh = /^high$/i.test(crgResetActive.trim());

  // Memory Map / ROM / SRAM / Flash properties
  const memMapBlock = blocks.find((b) => b.blockType === 'memory_map');
  const romBlock = blocks.find((b) => b.blockType === 'integrated_rom');
  const sramBlock = blocks.find((b) => b.blockType === 'integrated_sram');
  const flashBlock = blocks.find((b) => b.blockType === 'spi_flash_xip');

  const romSizeBytes = romBlock
    ? parseSizeBytes(romBlock.properties['Size (Bytes)'], 32768)
    : parseSizeBytes(memMapBlock?.properties['ROM Size'], 32768);
  const sramSizeBytes = sramBlock
    ? parseSizeBytes(sramBlock.properties['Size (Bytes)'], 16384)
    : parseSizeBytes(memMapBlock?.properties['SRAM Size'], 16384);
  const memMapFlashRaw = String(memMapBlock?.properties['SPI Flash XIP'] ?? '4 MB @ 0x20000000');
  const flashSizeBytes = flashBlock
    ? parseSizeBytes(flashBlock.properties['Flash Size'], 4194304)
    : /disabled/i.test(memMapFlashRaw)
    ? 0
    : parseSizeBytes(memMapFlashRaw, 4194304);

  // UART / Timer properties
  const uartBlock = blocks.find((b) => b.blockType === 'uart');
  const withUart = Boolean(uartBlock);
  const baudRate = Math.max(1200, Number(uartBlock?.properties['Baud Rate'] ?? 115200) || 115200);
  const uartFifoDepth = Math.max(1, parseFirstInt(uartBlock?.properties['FIFO Depth'], 16));
  const uartIrq = parseFirstInt(uartBlock?.properties['Interrupt Line'], 0);

  const timerBlock = blocks.find((b) => b.blockType === 'timer');
  const withTimer = Boolean(timerBlock);
  const timerWidthBits = parseFirstInt(
    timerBlock?.properties['Counter Width'] ?? timerBlock?.properties['Width'],
    32,
  );
  const timerIrq = parseFirstInt(timerBlock?.properties['Interrupt Line'], 1);

  const pwmBlocks = blocks.filter((b) => b.blockType === 'pwm');
  const gpioOutBlocks = blocks.filter((b) => b.blockType === 'gpio_out');
  const gpioInBlocks = blocks.filter((b) => b.blockType === 'gpio_in');
  const csrBlocks = blocks.filter((b) => b.blockType === 'csr_storage' || b.blockType === 'csr_status');
  const spiBlocks = blocks.filter((b) => b.blockType === 'spi_master');
  const i2cBlocks = blocks.filter((b) => b.blockType === 'i2c_master');
  const standaloneIoBlocks = blocks.filter(
    (b) => b.blockType === 'tang_nano_pin' || b.blockType === 'led' || b.blockType === 'button',
  );

  const uartTxPin = pinMappings.find((p) => p.pinLabel === 'Pin_UART_TX');
  const uartRxPin = pinMappings.find((p) => p.pinLabel === 'Pin_UART_RX');
  const txPkg = sanitizePinNumber(uartTxPin?.packagePin ?? '17');
  const rxPkg = sanitizePinNumber(uartRxPin?.packagePin ?? '18');
  const useCustomUart = txPkg !== '17' || rxPkg !== '18';

  const pwmPins = pinMappings.filter((p) => p.iconKind === 'pwm');

  // Build _studio_io entries strictly from real block properties + pinMappings
  const ioEntries: string[] = [];
  if (withUart && useCustomUart) {
    ioEntries.push(
      '    ("studio_serial", 0,',
      `        Subsignal("tx", Pins("${txPkg}"), IOStandard("${uartTxPin?.ioStandard === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33'}")),`,
      `        Subsignal("rx", Pins("${rxPkg}"), IOStandard("${uartRxPin?.ioStandard === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33'}")),`,
      '    ),',
    );
  }

  // Exact GPIOOut pin specs per block matching Width (Bits)
  const effectiveCstPins: PinMapping[] = [...pinMappings];
  const gpioOutConfigs = gpioOutBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `LED_GPIO_${idx}`);
    const width = Math.max(1, Math.min(8, Math.round(Number(blk.properties['Width (Bits)'] ?? 3) || 3)));
    const polarityRaw = String(blk.properties['Active Polarity'] ?? blk.properties['Polarity'] ?? 'Active-Low');
    const isActiveLow = /low/i.test(polarityRaw);
    const blockPins = pinMappings.filter((p) => p.blockId === blk.id);

    const resolvedPins: Array<{ pkg: string; ioStandard: 'LVCMOS18' | 'LVCMOS33' }> = [];
    for (let i = 0; i < width; i++) {
      const mapped = blockPins[i];
      if (mapped) {
        resolvedPins.push({
          pkg: sanitizePinNumber(mapped.packagePin),
          ioStandard: mapped.ioStandard === 'LVCMOS33' ? 'LVCMOS33' : 'LVCMOS18',
        });
      } else {
        const spec = TANG_NANO_9K_LED_POOL[i] ?? { pin: String(26 + i), ioStandard: 'LVCMOS33' as const };
        resolvedPins.push({ pkg: spec.pin, ioStandard: spec.ioStandard });
        effectiveCstPins.push({
          id: `pin_auto_led_${idx}_${i}`,
          projectId: project.id,
          blockId: blk.id,
          signalName: `out[${i}]`,
          pinLabel: `Pin_LED_${i}`,
          gpioName: `GPIO${spec.pin}`,
          packagePin: `P${spec.pin}`,
          ioStandard: spec.ioStandard,
          direction: 'out',
          side: 'right',
          boardY: Math.min(86, 36 + i * 10),
          iconKind: 'led',
        });
      }
    }

    const resName = `studio_leds_${idx}`;
    const all18 = resolvedPins.every((p) => p.ioStandard === 'LVCMOS18');
    const ioStd = all18 ? 'LVCMOS18' : 'LVCMOS33';
    ioEntries.push(
      `    ("${resName}", 0, Pins("${resolvedPins.map((p) => p.pkg).join(' ')}"), IOStandard("${ioStd}")),`,
    );

    return { blk, inst, width, isActiveLow, resName, resolvedPins };
  });

  // Exact GPIOIn pin specs per block matching Width (Bits) and Pull Mode
  const gpioInConfigs = gpioInBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `BTN_GPIO_${idx}`);
    const width = Math.max(1, Math.min(6, Math.round(Number(blk.properties['Width (Bits)'] ?? 2) || 2)));
    const pullRaw = String(blk.properties['Pull Mode'] ?? 'UP').toUpperCase();
    const pullMode = pullRaw.includes('DOWN') ? 'DOWN' : pullRaw.includes('NONE') ? 'NONE' : 'UP';
    const blockPins = pinMappings.filter((p) => p.blockId === blk.id);

    const resolvedPins: Array<{ pkg: string; ioStandard: 'LVCMOS18' | 'LVCMOS33' }> = [];
    for (let i = 0; i < width; i++) {
      const mapped = blockPins[i];
      if (mapped) {
        resolvedPins.push({
          pkg: sanitizePinNumber(mapped.packagePin),
          ioStandard: mapped.ioStandard === 'LVCMOS33' ? 'LVCMOS33' : 'LVCMOS18',
        });
      } else {
        const spec = TANG_NANO_9K_BTN_POOL[i] ?? { pin: String(28 + i), ioStandard: 'LVCMOS33' as const };
        resolvedPins.push({ pkg: spec.pin, ioStandard: spec.ioStandard });
      }
    }

    const resName = `studio_gpio_in_${idx}`;
    const all18 = resolvedPins.every((p) => p.ioStandard === 'LVCMOS18');
    const ioStd = all18 ? 'LVCMOS18' : 'LVCMOS33';
    ioEntries.push(
      `    ("${resName}", 0, Pins("${resolvedPins.map((p) => p.pkg).join(' ')}"), IOStandard("${ioStd}"), Misc("PULL_MODE=${pullMode}")),`,
    );

    return { blk, inst, width, pullMode, resName, resolvedPins };
  });

  pwmPins.forEach((p, idx) => {
    const std = p.ioStandard === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33';
    ioEntries.push(`    ("studio_pwm", ${idx}, Pins("${sanitizePinNumber(p.packagePin)}"), IOStandard("${std}")),`);
  });

  // Standalone I/O blocks (tang_nano_pin, led, button)
  const standaloneConfigs = standaloneIoBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `${blk.blockType}_${idx}`);
    const pkg = sanitizePinNumber(String(blk.properties['Package Pin'] ?? (blk.blockType === 'button' ? '4' : '14')));
    const std = blk.properties['IO Standard'] === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33';
    const resName = `studio_io_${inst.toLowerCase()}`;
    const pullRaw = String(blk.properties['Pull Mode'] ?? 'UP').toUpperCase();
    const pullMode = pullRaw.includes('DOWN') ? 'DOWN' : pullRaw.includes('NONE') ? 'NONE' : 'UP';
    if (blk.blockType === 'button') {
      ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${std}"), Misc("PULL_MODE=${pullMode}")),`);
    } else {
      ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${std}")),`);
    }
    return { blk, inst, pkg, std, resName, pullMode };
  });

  // 1. target_tang_nano_9k.py
  const pyLines: string[] = [
    '#!/usr/bin/env python3',
    '#',
    `# Generated by SoC Studio — Project: ${safeSlug}`,
    `# Target Board: ${project.targetBoard} (${project.targetFpga})`,
    `# CPU: ${cpuType} (${cpuVariant}) | SysClk: ${sysClkMHz} MHz | ROM: ${romSizeBytes} B | SRAM: ${sramSizeBytes} B`,
    '#',
    '',
    'import os',
    'import argparse',
    'from migen import *',
    'from litex.gen import *',
    'from litex_boards.platforms import sipeed_tang_nano_9k',
    'from litex.soc.cores.clock.gowin_gw1n import GW1NPLL',
    'from litex.soc.integration.soc_core import *',
    'from litex.soc.integration.builder import *',
    'from litex.soc.interconnect.csr import *',
    'from litex.soc.cores.gpio import GPIOOut, GPIOIn',
    'from litex.soc.cores.pwm import PWM',
    'from litex.soc.cores.spi import SPIMaster',
    'from litex.soc.cores.bitbang import I2CMaster',
    'from litex.build.generic_platform import Pins, IOStandard, Subsignal, Misc',
    '',
    '# Physical Pin Extensions (synced live from Canvas & Board View)',
    '_studio_io = [',
    ...ioEntries,
    ']',
    '',
    'class _CRG(LiteXModule):',
    `    def __init__(self, platform, sys_clk_freq=${sysClkMHz}_000_000):`,
    '        self.rst    = Signal()',
    '        self.cd_sys = ClockDomain()',
    '',
    '        clk_in = platform.request("clk27")',
    ...(crgResetSource.includes('POR')
      ? [
          '        # Internal POR reset selected',
          '        self.pll = pll = GW1NPLL(devicename=platform.devicename, device=platform.device)',
          '        self.comb += pll.reset.eq(self.rst)',
        ]
      : [
          `        rst_sig = platform.request("user_btn", ${crgResetSource.includes('S2') ? '1' : '0'})  # ${crgResetSource}`,
          '        self.pll = pll = GW1NPLL(devicename=platform.devicename, device=platform.device)',
          `        self.comb += pll.reset.eq(${crgResetHigh ? 'rst_sig' : '~rst_sig'} | self.rst)`,
        ]),
    `        pll.register_clkin(clk_in, ${inputOscMHz}e6)`,
    '        pll.create_clkout(self.cd_sys, sys_clk_freq)',
    '',
  ];

  // Emit custom CSR classes matching actual Register Width & Reset Value
  csrBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `csr_regs_${idx}`);
    const regWidth = Math.max(
      8,
      Math.min(64, parseFirstInt(blk.properties['Register Width'] ?? blk.properties['Width'], 32)),
    );
    const resetVal = sanitizeHexAddress(blk.properties['Reset Value'], '0x00000000');
    const clsName = `CustomCSR_${inst}`;
    pyLines.push(`class ${clsName}(LiteXModule):`);
    pyLines.push('    def __init__(self):');
    if (blk.blockType === 'csr_storage') {
      pyLines.push(`        self.ctrl_reg_0   = CSRStorage(${regWidth}, reset=${resetVal}, description="User Control Register 0")`);
      pyLines.push(`        self.status_reg_0 = CSRStatus(${regWidth}, description="User Hardware Status Register 0")`);
      pyLines.push(`        self.comb += self.status_reg_0.status.eq(self.ctrl_reg_0.storage)`);
    } else {
      pyLines.push(`        self.status_in = CSRStatus(${regWidth}, description="Read-only Hardware Status Register")`);
    }
    pyLines.push('');
  });

  pyLines.push('class TangNano9KStudioSoC(SoCCore):');
  pyLines.push(`    def __init__(self, sys_clk_freq=${sysClkMHz}_000_000, toolchain="apicula", **kwargs):`);
  pyLines.push('        platform = sipeed_tang_nano_9k.Platform(toolchain=toolchain)');
  if (ioEntries.length > 0) {
    pyLines.push('        platform.add_extension(_studio_io)');
  }
  pyLines.push('');
  pyLines.push('        self.crg = _CRG(platform, sys_clk_freq)');
  pyLines.push('');
  pyLines.push('        SoCCore.__init__(self, platform, sys_clk_freq,');
  pyLines.push(`            ident                = "SoC Studio (${safeSlug})",`);
  pyLines.push(`            cpu_type             = "${cpuType}",`);
  pyLines.push(`            cpu_variant          = "${cpuVariant}",`);
  pyLines.push(`            cpu_reset_address    = ${cpuResetAddr},`);
  pyLines.push(`            with_uart            = ${withUart ? 'True' : 'False'},`);
  if (withUart) {
    pyLines.push(`            uart_name            = "${useCustomUart ? 'studio_serial' : 'serial'}",`);
    pyLines.push(`            uart_baudrate        = ${baudRate},`);
    pyLines.push(`            uart_fifo_depth      = ${uartFifoDepth},  # IRQ ${uartIrq}`);
  }
  pyLines.push(`            with_timer           = ${withTimer ? 'True' : 'False'},${withTimer ? `  # ${timerWidthBits}-bit, IRQ ${timerIrq}` : ''}`);
  pyLines.push(`            integrated_rom_size  = ${toHex(romSizeBytes)},   # ${Math.round(romSizeBytes / 1024)} KB BRAM`);
  pyLines.push(`            integrated_sram_size = ${toHex(sramSizeBytes)},   # ${Math.round(sramSizeBytes / 1024)} KB BRAM`);
  pyLines.push('            **kwargs');
  pyLines.push('        )');

  gpioOutConfigs.forEach((cfg) => {
    const baseAddr = sanitizeHexAddress(cfg.blk.properties['Base Address'], '0xF0004000');
    pyLines.push('');
    pyLines.push(
      `        # GPIOOut: ${cfg.inst} (width=${cfg.width}, ${cfg.isActiveLow ? 'active-low' : 'active-high'}) @ ${baseAddr}`,
    );
    if (cfg.isActiveLow) {
      pyLines.push(`        ${cfg.inst.toLowerCase()}_pads = platform.request("${cfg.resName}")`);
      pyLines.push(`        ${cfg.inst.toLowerCase()}_sig  = Signal(${cfg.width})`);
      pyLines.push(`        self.${cfg.inst.toLowerCase()} = GPIOOut(pads=${cfg.inst.toLowerCase()}_sig)`);
      pyLines.push(`        self.comb += ${cfg.inst.toLowerCase()}_pads.eq(~${cfg.inst.toLowerCase()}_sig)`);
    } else {
      pyLines.push(`        self.${cfg.inst.toLowerCase()} = GPIOOut(platform.request("${cfg.resName}"))`);
    }
  });

  gpioInConfigs.forEach((cfg) => {
    const baseAddr = sanitizeHexAddress(cfg.blk.properties['Base Address'], '0xF0004800');
    pyLines.push('');
    pyLines.push(`        # GPIOIn: ${cfg.inst} (width=${cfg.width}, pull=${cfg.pullMode}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = GPIOIn(platform.request("${cfg.resName}"))`);
  });

  pwmBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `PWM_${idx}`);
    const baseAddr = sanitizeHexAddress(blk.properties['Base Address'], '0xF0003000');
    const periodBits = Math.max(
      4,
      Math.min(32, parseFirstInt(blk.properties['Period Width'] ?? blk.properties['Resolution'], 16)),
    );
    const dutyPct = Math.max(0, Math.min(100, parseFirstInt(blk.properties['Default Duty'], 50)));
    const defaultPeriod = Math.pow(2, periodBits) - 1;
    const defaultWidth = Math.round((defaultPeriod * dutyPct) / 100);
    pyLines.push('');
    pyLines.push(
      `        # PWM: ${inst} (${periodBits}-bit, default duty=${dutyPct}%) @ ${baseAddr}`,
    );
    pyLines.push(
      `        self.${inst.toLowerCase()} = PWM(platform.request("studio_pwm", ${idx}), default_enable=1, default_width=${defaultWidth}, default_period=${defaultPeriod})`,
    );
  });

  csrBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `csr_regs_${idx}`);
    const baseAddr = sanitizeHexAddress(blk.properties['Base Address'], '0xF0006000');
    pyLines.push('');
    pyLines.push(`        # Custom CSR: ${inst} @ ${baseAddr}`);
    pyLines.push(`        self.${inst.toLowerCase()} = CustomCSR_${inst}()`);
  });

  standaloneConfigs.forEach((cfg) => {
    if (cfg.blk.blockType === 'led') {
      const activeLow = Boolean(cfg.blk.properties['Active Low'] ?? true);
      const lowName = cfg.inst.toLowerCase();
      pyLines.push('');
      pyLines.push(`        # Standalone LED: ${cfg.inst} (Pin ${cfg.pkg}, ${cfg.std}, active_low=${activeLow})`);
      if (activeLow) {
        pyLines.push(`        ${lowName}_pad = platform.request("${cfg.resName}")`);
        pyLines.push(`        ${lowName}_sig = Signal()`);
        pyLines.push(`        self.${lowName} = GPIOOut(pads=${lowName}_sig)`);
        pyLines.push(`        self.comb += ${lowName}_pad.eq(~${lowName}_sig)`);
      } else {
        pyLines.push(`        self.${lowName} = GPIOOut(platform.request("${cfg.resName}"))`);
      }
    } else if (cfg.blk.blockType === 'button') {
      pyLines.push('');
      pyLines.push(`        # Standalone Button: ${cfg.inst} (Pin ${cfg.pkg}, ${cfg.std}, pull=${cfg.pullMode})`);
      pyLines.push(`        self.${cfg.inst.toLowerCase()} = GPIOIn(platform.request("${cfg.resName}"))`);
    }
  });

  spiBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `spi_${idx}`);
    const dataW = parseFirstInt(blk.properties['Data Width'], 8);
    const clkMhz = Number(blk.properties['Max Clock (MHz)'] ?? 13.5);
    pyLines.push('');
    pyLines.push(`        # SPIMaster: ${inst} (${dataW}-bit, max ${clkMhz} MHz) — assign physical pads before enabling`);
    pyLines.push(`        # self.${inst.toLowerCase()} = SPIMaster(..., data_width=${dataW}, spi_clk_freq=${clkMhz}e6)`);
  });

  i2cBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `i2c_${idx}`);
    const busSpeed = String(blk.properties['Bus Speed'] ?? '400 kHz');
    pyLines.push('');
    pyLines.push(`        # I2CMaster: ${inst} (${busSpeed}) — assign physical pads before enabling`);
    pyLines.push(`        # self.${inst.toLowerCase()} = I2CMaster(...)`);
  });

  pyLines.push('');
  pyLines.push('def main():');
  pyLines.push('    parser = argparse.ArgumentParser(description="LiteX SoC on Sipeed Tang Nano 9K")');
  pyLines.push('    parser.add_argument("--build", action="store_true", help="Build bitstream")');
  pyLines.push('    parser.add_argument("--load",  action="store_true", help="Load SRAM bitstream via openFPGALoader")');
  pyLines.push('    parser.add_argument("--flash", action="store_true", help="Flash bitstream to SPI Flash")');
  pyLines.push('    parser.add_argument("--toolchain", default="apicula", choices=["apicula", "gowin"], help="FPGA synthesis toolchain (default: apicula for OSS CAD Suite)")');
  pyLines.push('    builder_args(parser)');
  pyLines.push('    args = parser.parse_args()');
  pyLines.push('');
  pyLines.push('    soc = TangNano9KStudioSoC(toolchain=args.toolchain)');
  pyLines.push('    builder_kwargs = builder_argdict(args)');
  pyLines.push('    if not builder_kwargs.get("csr_json"):');
  pyLines.push('        builder_kwargs["csr_json"] = "generated/csr.json"');
  pyLines.push('    os.makedirs(os.path.dirname(builder_kwargs["csr_json"]) or ".", exist_ok=True)');
  pyLines.push('    builder = Builder(soc, **builder_kwargs)');
  pyLines.push('    if os.name == "nt":');
  pyLines.push('        # GNU Make / sh on Windows strips backslashes from unquoted paths like');
  pyLines.push('        # C:\\Users\\...\\litex\\soc\\software\\libc/stdio.c -> C:Users...libc/stdio.c.');
  pyLines.push('        # Convert Windows paths to forward slashes in generated variables.mak and make args.');
  pyLines.push('        import re as _re');
  pyLines.push('        import subprocess as _sp');
  pyLines.push('        def _win_normalize_mak(_vmak):');
  pyLines.push('            if not _vmak or not os.path.isfile(_vmak):');
  pyLines.push('                return');
  pyLines.push('            with open(_vmak, "r", encoding="utf-8", errors="replace") as _f:');
  pyLines.push('                _txt = _f.read()');
  pyLines.push('            _out = []');
  pyLines.push('            for _ln in _txt.splitlines(True):');
  pyLines.push('                if "=" in _ln and "\\\\" in _ln and not _ln.rstrip("\\r\\n").endswith("\\\\"):');
  pyLines.push('                    _k, _v = _ln.split("=", 1)');
  pyLines.push('                    if _re.search(r"(DIRECTORY|DIR|PATH|FILE|MAKEFILE|BUILD)", _k):');
  pyLines.push('                        _v = _v.replace("\\\\", "/")');
  pyLines.push('                    else:');
  pyLines.push('                        _v = _re.sub(r"([A-Za-z]:\\\\[^\\s\\"\']+)", lambda m: m.group(1).replace("\\\\", "/"), _v)');
  pyLines.push('                    _ln = _k + "=" + _v');
  pyLines.push('                _out.append(_ln)');
  pyLines.push('            with open(_vmak, "w", encoding="utf-8") as _f:');
  pyLines.push('                _f.writelines(_out)');
  pyLines.push('        def _win_vmak_path():');
  pyLines.push('            _inc = getattr(builder, "include_dir", None) or os.path.join(getattr(builder, "output_dir", ""), "software", "include")');
  pyLines.push('            return os.path.join(_inc, "generated", "variables.mak")');
  pyLines.push('        _orig_gen_includes = getattr(builder, "_generate_includes", None)');
  pyLines.push('        if _orig_gen_includes is not None:');
  pyLines.push('            def _win_posix_gen_includes(*_a, **_kw):');
  pyLines.push('                _res = _orig_gen_includes(*_a, **_kw)');
  pyLines.push('                _win_normalize_mak(_win_vmak_path())');
  pyLines.push('                return _res');
  pyLines.push('            builder._generate_includes = _win_posix_gen_includes');
  pyLines.push('        _orig_check_call = _sp.check_call');
  pyLines.push('        def _win_posix_check_call(cmd, *_a, **_kw):');
  pyLines.push('            if isinstance(cmd, (list, tuple)) and cmd and os.path.basename(str(cmd[0])).lower() in ("make", "make.exe"):');
  pyLines.push('                _win_normalize_mak(_win_vmak_path())');
  pyLines.push('                cmd = [x.replace("\\\\", "/") if (isinstance(x, str) and ":\\\\" in x) else x for x in cmd]');
  pyLines.push('                if not any(isinstance(x, str) and x.startswith("PYTHON=") for x in cmd):');
  pyLines.push('                    import sys as _sys');
  pyLines.push('                    cmd.append("PYTHON=" + _sys.executable.replace("\\\\", "/"))');
  pyLines.push('            return _orig_check_call(cmd, *_a, **_kw)');
  pyLines.push('        _sp.check_call = _win_posix_check_call');
  pyLines.push('    builder.build(run=args.build)');
  pyLines.push('');
  pyLines.push('    if args.load:');
  pyLines.push('        prog = soc.platform.create_programmer()');
  pyLines.push('        prog.load_bitstream(builder.get_bitstream_filename(mode="sram"))');
  pyLines.push('    if args.flash:');
  pyLines.push('        prog = soc.platform.create_programmer()');
  pyLines.push('        prog.flash(0, builder.get_bitstream_filename(mode="flash"))');
  pyLines.push('');
  pyLines.push('if __name__ == "__main__":');
  pyLines.push('    main()');
  pyLines.push('');

  // 2. tang_nano_9k.cst (Gowin Physical Constraints)
  const cstLines: string[] = [
    `// Gowin Physical Pin Constraints (.cst) — ${safeSlug}`,
    '// Device: GW1NR-LV9QN88PC6/I5 (Sipeed Tang Nano 9K)',
    '',
    'IO_LOC "clk27" 52;',
    'IO_PORT "clk27" IO_TYPE=LVCMOS33 PULL_MODE=UP;',
    'IO_LOC "user_btn0" 3;',
    'IO_PORT "user_btn0" IO_TYPE=LVCMOS18 PULL_MODE=UP;',
    '',
  ];
  for (const pin of effectiveCstPins) {
    const label = sanitizeIdentifier(pin.pinLabel, 'pin_io');
    const pkg = sanitizePinNumber(pin.packagePin);
    const std = pin.ioStandard === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33';
    cstLines.push(`IO_LOC "${label}" ${pkg}; // ${pin.gpioName} -> ${pin.signalName}`);
    cstLines.push(`IO_PORT "${label}" IO_TYPE=${std} PULL_MODE=NONE;`);
  }

  // 3. generated/csr.h (reflects actual clock, CPU, ROM/SRAM, baud, GPIO width, and base addresses)
  const csrHeaderLines: string[] = [
    '#ifndef __GENERATED_CSR_H',
    '#define __GENERATED_CSR_H',
    '#include <stdint.h>',
    '',
    `/* Generated by SoC Studio for ${safeSlug} */`,
    `#define CONFIG_CLOCK_FREQUENCY ${sysClkMHz * 1_000_000}`,
    `#define CONFIG_CPU_TYPE_${cpuType.toUpperCase()}`,
    `#define CONFIG_ROM_SIZE        ${toHex(romSizeBytes)}UL`,
    `#define CONFIG_SRAM_SIZE       ${toHex(sramSizeBytes)}UL`,
    ...(withUart ? [`#define UART_BAUDRATE          ${baudRate}`, `#define UART_FIFO_DEPTH        ${uartFifoDepth}`] : []),
    '',
    '/* Wishbone & CSR Base Addresses */',
    `#define CSR_BASE           0xF0000000UL`,
  ];
  blocks.forEach((b) => {
    const addr = sanitizeHexAddress(b.properties['Base Address'], '');
    if (addr) {
      const macro = sanitizeIdentifier(b.instanceName, b.blockType).toUpperCase();
      csrHeaderLines.push(`#define CSR_${macro}_BASE    ${addr}UL`);
    }
  });
  gpioOutConfigs.forEach((cfg) => {
    csrHeaderLines.push(`#define ${cfg.inst.toUpperCase()}_WIDTH    ${cfg.width}`);
    csrHeaderLines.push(`#define ${cfg.inst.toUpperCase()}_ACTIVE_LOW ${cfg.isActiveLow ? 1 : 0}`);
  });
  csrHeaderLines.push('');
  csrHeaderLines.push('static inline uint32_t csr_read_simple(unsigned long addr) {');
  csrHeaderLines.push('    return *((volatile uint32_t *)addr);');
  csrHeaderLines.push('}');
  csrHeaderLines.push('static inline void csr_write_simple(uint32_t val, unsigned long addr) {');
  csrHeaderLines.push('    *((volatile uint32_t *)addr) = val;');
  csrHeaderLines.push('}');
  csrHeaderLines.push('');
  csrHeaderLines.push('#endif /* __GENERATED_CSR_H */');

  // 4. generated/csr.json (reflects actual computed parameters)
  const csrJsonObj = {
    project: safeSlug,
    target: 'sipeed_tang_nano_9k',
    fpga: 'GW1NR-LV9QN88PC6/I5',
    cpu: {
      type: cpuType,
      variant: cpuVariant,
      reset_address: cpuResetAddr,
      input_osc_hz: inputOscMHz * 1_000_000,
      sys_clk_hz: sysClkMHz * 1_000_000,
    },
    memories: {
      rom: { base: '0x00000000', size: romSizeBytes },
      sram: { base: '0x10000000', size: sramSizeBytes },
      spiflash: flashSizeBytes > 0 ? { base: '0x20000000', size: flashSizeBytes } : null,
    },
    peripherals: {
      uart: withUart ? { baudrate: baudRate, fifo_depth: uartFifoDepth, irq: uartIrq, tx_pin: txPkg, rx_pin: rxPkg } : null,
      timer: withTimer ? { width_bits: timerWidthBits, irq: timerIrq } : false,
      gpio_out: gpioOutConfigs.map((c) => ({
        name: c.inst,
        width: c.width,
        active_low: c.isActiveLow,
        pins: c.resolvedPins.map((p) => p.pkg),
      })),
      gpio_in: gpioInConfigs.map((c) => ({
        name: c.inst,
        width: c.width,
        pull_mode: c.pullMode,
        pins: c.resolvedPins.map((p) => p.pkg),
      })),
    },
    csr_bases: Object.fromEntries(
      blocks
        .filter((b) => SAFE_HEX_RE.test(String(b.properties['Base Address'] ?? '')))
        .map((b) => [
          sanitizeIdentifier(b.instanceName, b.blockType).toLowerCase(),
          String(b.properties['Base Address']),
        ]),
    ),
    pins: effectiveCstPins.map((p) => ({
      label: p.pinLabel,
      gpio: p.gpioName,
      pin: sanitizePinNumber(p.packagePin),
      io_standard: p.ioStandard,
    })),
  };

  return [
    {
      path: 'target_tang_nano_9k.py',
      language: 'python',
      content: pyLines.join('\n'),
      description: 'LiteX SoCCore + GowinPLL target builder for Sipeed Tang Nano 9K',
    },
    {
      path: 'tang_nano_9k.cst',
      language: 'cst',
      content: cstLines.join('\n'),
      description: 'Gowin physical pin constraint file (.cst) synced with Board View',
    },
    {
      path: 'generated/csr.h',
      language: 'c',
      content: csrHeaderLines.join('\n'),
      description: 'C hardware CSR register address map header',
    },
    {
      path: 'generated/csr.json',
      language: 'json',
      content: JSON.stringify(csrJsonObj, null, 2),
      description: 'LiteX machine-readable CSR & memory map descriptor',
    },
  ];
}
