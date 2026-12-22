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
import { reconcileBlocksAndPins } from '../src/lib/pinAllocation.ts';
import type { ParsedLitexMemoryMap } from './firmware.ts';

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

function getPinStd(pin: PinMapping | undefined, fallback: 'LVCMOS18' | 'LVCMOS33' = 'LVCMOS33'): 'LVCMOS18' | 'LVCMOS33' {
  if (!pin) return fallback;
  return pin.ioStandard === 'LVCMOS18' ? 'LVCMOS18' : 'LVCMOS33';
}

function sanitizePyString(raw: string | number | boolean | undefined, fallback: string): string {
  const cleaned = String(raw ?? fallback).replace(/["'\\\r\n]/g, '').trim().slice(0, 64);
  return cleaned || fallback;
}

export function generateSoCArtifacts(
  project: Project,
  rawBlocks: SchematicBlock[],
  _nets: SchematicNet[],
  rawPinMappings: PinMapping[],
  realMap?: ParsedLitexMemoryMap | null,
): GeneratedFile[] {
  const safeSlug = sanitizeIdentifier(project.slug, 'litex_tang_nano9k_picorv');

  // Reconcile any legacy blocks (e.g. SPIMaster/I2CMaster/GPIO/PWM saved without physical pins)
  const reconciled = reconcileBlocksAndPins(rawBlocks, rawPinMappings, project.id);
  const blocks = reconciled.blocks;
  const pinMappings = reconciled.pinMappings;

  // CPU properties
  const cpuBlock = blocks.find(
    (b) =>
      b.blockType === 'picorv32' ||
      b.blockType === 'vexriscv' ||
      b.blockType === 'serv' ||
      b.blockType === 'femtorv',
  );
  const cpuType =
    cpuBlock?.blockType === 'vexriscv'
      ? 'vexriscv'
      : cpuBlock?.blockType === 'serv'
      ? 'serv'
      : cpuBlock?.blockType === 'femtorv'
      ? 'femtorv'
      : 'picorv32';
  const cpuVariant = sanitizeIdentifier(
    String(cpuBlock?.properties['CPU Variant'] ?? (cpuType === 'femtorv' ? 'quark' : 'standard')),
    cpuType === 'femtorv' ? 'quark' : 'standard',
  );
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
  const csrBaseHex = realMap?.csrBaseHex ?? '0x82000000';
  const memMapFlashRaw = String(memMapBlock?.properties['SPI Flash XIP'] ?? '4 MB @ 0x20000000');
  const flashSizeBytes = flashBlock
    ? parseSizeBytes(flashBlock.properties['Flash Size'], 4194304)
    : /disabled/i.test(memMapFlashRaw)
    ? 0
    : parseSizeBytes(memMapFlashRaw, 4194304);

  // UART / Timer properties (use >= 128 byte FIFO so litex_term --safe does not stall on PicoRV32 @ 27 MHz)
  const uartBlock = blocks.find((b) => b.blockType === 'uart');
  const withUart = Boolean(uartBlock);
  const baudRate = Math.max(1200, Number(uartBlock?.properties['Baud Rate'] ?? 115200) || 115200);
  const rawFifoDepth = parseFirstInt(uartBlock?.properties['FIFO Depth'], 128);
  const uartFifoDepth = cpuType === 'picorv32' ? Math.max(128, rawFifoDepth) : Math.max(32, rawFifoDepth);
  const uartIrq = parseFirstInt(uartBlock?.properties['Interrupt Line'], 0);

  const timerBlock = blocks.find((b) => b.blockType === 'timer');
  const withTimer = Boolean(timerBlock);
  const timerWidthBits = parseFirstInt(
    timerBlock?.properties['Counter Width'] ?? timerBlock?.properties['Width'],
    32,
  );
  const timerIrq = parseFirstInt(timerBlock?.properties['Interrupt Line'], 1);

  const identifierBlocks = blocks.filter((b) => b.blockType === 'identifier');
  const watchdogBlocks = blocks.filter((b) => b.blockType === 'watchdog');
  const pwmBlocks = blocks.filter((b) => b.blockType === 'pwm');
  const gpioOutBlocks = blocks.filter((b) => b.blockType === 'gpio_out');
  const gpioInBlocks = blocks.filter((b) => b.blockType === 'gpio_in');
  const gpioBidirBlocks = blocks.filter((b) => b.blockType === 'gpio_bidir');
  const spiBlocks = blocks.filter((b) => b.blockType === 'spi_master');
  const spiSlaveBlocks = blocks.filter((b) => b.blockType === 'spi_slave');
  const i2cBlocks = blocks.filter((b) => b.blockType === 'i2c_master');
  const i2cSlaveBlocks = blocks.filter((b) => b.blockType === 'i2c_slave');
  const uartAuxBlocks = blocks.filter((b) => b.blockType === 'uart_aux');
  const i2sAudioBlocks = blocks.filter((b) => b.blockType === 'i2s_audio');
  const sdcardBlocks = blocks.filter((b) => b.blockType === 'spi_sdcard');
  const hdmiBlocks = blocks.filter((b) => b.blockType === 'hdmi_video');
  const ws2812Blocks = blocks.filter((b) => b.blockType === 'ws2812');
  const rgbLedBlocks = blocks.filter((b) => b.blockType === 'rgb_led');
  const encoderBlocks = blocks.filter((b) => b.blockType === 'encoder');
  const freqMeterBlocks = blocks.filter((b) => b.blockType === 'freq_meter');
  const buzzerBlocks = blocks.filter((b) => b.blockType === 'buzzer');
  const servoBlocks = blocks.filter((b) => b.blockType === 'servo');
  const csrBlocks = blocks.filter((b) => b.blockType === 'csr_storage' || b.blockType === 'csr_status');
  const eventBlocks = blocks.filter((b) => b.blockType === 'csr_event');
  const dnaBlocks = blocks.filter((b) => b.blockType === 'dna_id');
  const jtagboneBlocks = blocks.filter((b) => b.blockType === 'jtagbone');
  const pmodBlocks = blocks.filter((b) => b.blockType === 'pmod_8');
  const uartBridgeBlocks = blocks.filter((b) => b.blockType === 'uart_bridge');
  const standaloneIoBlocks = blocks.filter(
    (b) => b.blockType === 'tang_nano_pin' || b.blockType === 'led' || b.blockType === 'button',
  );

  const uartTxPin = pinMappings.find((p) => p.pinLabel === 'Pin_UART_TX');
  const uartRxPin = pinMappings.find((p) => p.pinLabel === 'Pin_UART_RX');
  const txPkg = sanitizePinNumber(uartTxPin?.packagePin ?? '17');
  const rxPkg = sanitizePinNumber(uartRxPin?.packagePin ?? '18');
  const useCustomUart = txPkg !== '17' || rxPkg !== '18';

  // Build _studio_io entries strictly from real block properties + reconciled pinMappings
  const ioEntries: string[] = [];
  const effectiveCstPins: PinMapping[] = [...pinMappings];

  if (withUart && useCustomUart) {
    ioEntries.push(
      '    ("studio_serial", 0,',
      `        Subsignal("tx", Pins("${txPkg}"), IOStandard("${getPinStd(uartTxPin)}")),`,
      `        Subsignal("rx", Pins("${rxPkg}"), IOStandard("${getPinStd(uartRxPin)}")),`,
      '    ),',
    );
  }

  // Exact GPIOOut pin specs per block matching Width (Bits)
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
          ioStandard: getPinStd(mapped, 'LVCMOS18'),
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
          ioStandard: getPinStd(mapped, 'LVCMOS18'),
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

  // GPIOTristate (bidirectional)
  const gpioBidirConfigs = gpioBidirBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `BIO_GPIO_${idx}`);
    const blockPins = pinMappings.filter((p) => p.blockId === blk.id);
    const width = Math.max(1, Math.min(8, Math.round(Number(blk.properties['Width (Bits)'] ?? blockPins.length) || 4)));
    const pullRaw = String(blk.properties['Pull Mode'] ?? 'NONE').toUpperCase();
    const pullMode = pullRaw.includes('DOWN') ? 'DOWN' : pullRaw.includes('UP') ? 'UP' : 'NONE';
    const pkgs = blockPins.slice(0, width).map((p) => sanitizePinNumber(p.packagePin));
    const ioStd = blockPins.every((p) => p.ioStandard === 'LVCMOS18') ? 'LVCMOS18' : 'LVCMOS33';
    const resName = `studio_gpio_io_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0, Pins("${pkgs.join(' ')}"), IOStandard("${ioStd}"), Misc("PULL_MODE=${pullMode}")),`,
    );
    return { blk, inst, width: pkgs.length, pullMode, resName, pkgs };
  });

  // PWM — emit exact pin per block (never out-of-range!)
  const pwmConfigs = pwmBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `PWM_${idx}`);
    const pin = pinMappings.find((p) => p.blockId === blk.id);
    const pkg = sanitizePinNumber(pin?.packagePin ?? String(25 + idx));
    const std = getPinStd(pin, 'LVCMOS33');
    const resName = `studio_pwm_${idx}`;
    ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${std}")),`);
    return { blk, inst, pkg, std, resName };
  });

  // SPIMaster — real Subsignal("clk", "mosi", "miso", "cs_n") pads
  const spiConfigs = spiBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `spi_master_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const mosi = bPins.find((p) => p.signalName === 'mosi') ?? bPins[0];
    const miso = bPins.find((p) => p.signalName === 'miso') ?? bPins[1];
    const sclk = bPins.find((p) => p.signalName === 'sclk') ?? bPins[2];
    const csn = bPins.find((p) => p.signalName === 'cs_n') ?? bPins[3];
    const resName = `studio_spi_${idx}`;
    const dataW = Math.max(8, Math.min(32, parseFirstInt(blk.properties['Data Width'], 8)));
    const clkMhz = Math.max(0.1, Number(blk.properties['Max Clock (MHz)'] ?? 13.5) || 13.5);
    const spiModeStr = String(blk.properties['SPI Mode'] ?? 'Mode 0');
    const modeNum = parseFirstInt(spiModeStr, 0);
    const cpol = modeNum >= 2 ? 1 : 0;
    const cpha = modeNum % 2 === 1 ? 1 : 0;

    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("clk",  Pins("${sanitizePinNumber(sclk?.packagePin ?? '27')}"), IOStandard("${getPinStd(sclk)}")),`,
      `        Subsignal("mosi", Pins("${sanitizePinNumber(mosi?.packagePin ?? '28')}"), IOStandard("${getPinStd(mosi)}")),`,
      `        Subsignal("miso", Pins("${sanitizePinNumber(miso?.packagePin ?? '29')}"), IOStandard("${getPinStd(miso)}")),`,
      `        Subsignal("cs_n", Pins("${sanitizePinNumber(csn?.packagePin ?? '26')}"), IOStandard("${getPinStd(csn)}")),`,
      '    ),',
    );
    return {
      blk,
      inst,
      resName,
      dataW,
      clkMhz,
      cpol,
      cpha,
      pins: {
        mosi: sanitizePinNumber(mosi?.packagePin ?? '28'),
        miso: sanitizePinNumber(miso?.packagePin ?? '29'),
        sclk: sanitizePinNumber(sclk?.packagePin ?? '27'),
        cs_n: sanitizePinNumber(csn?.packagePin ?? '26'),
      },
    };
  });

  // I2CMaster — real Subsignal("scl", "sda") pads
  const i2cConfigs = i2cBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `i2c_master_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const scl = bPins.find((p) => p.signalName === 'scl') ?? bPins[0];
    const sda = bPins.find((p) => p.signalName === 'sda') ?? bPins[1];
    const resName = `studio_i2c_${idx}`;
    const busSpeed = String(blk.properties['Bus Speed'] ?? '400 kHz');
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("scl", Pins("${sanitizePinNumber(scl?.packagePin ?? '32')}"), IOStandard("${getPinStd(scl)}")),`,
      `        Subsignal("sda", Pins("${sanitizePinNumber(sda?.packagePin ?? '33')}"), IOStandard("${getPinStd(sda)}")),`,
      '    ),',
    );
    return {
      blk,
      inst,
      resName,
      busSpeed,
      pins: {
        scl: sanitizePinNumber(scl?.packagePin ?? '32'),
        sda: sanitizePinNumber(sda?.packagePin ?? '33'),
      },
    };
  });

  // WS2812 / NeoPixel
  const ws2812Configs = ws2812Blocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `ws2812_${idx}`);
    const pin = pinMappings.find((p) => p.blockId === blk.id);
    const pkg = sanitizePinNumber(pin?.packagePin ?? '34');
    const resName = `studio_ws2812_${idx}`;
    const ledCount = Math.max(1, Math.min(256, parseFirstInt(blk.properties['LED Count'], 8)));
    const colorOrder = sanitizePyString(blk.properties['Color Order'], 'GRB');
    ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${getPinStd(pin)}")),`);
    return { blk, inst, resName, pkg, ledCount, colorOrder };
  });

  // RGB LED (3x PWM)
  const rgbLedConfigs = rgbLedBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `rgb_led_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const rPin = bPins.find((p) => p.signalName === 'r') ?? bPins[0];
    const gPin = bPins.find((p) => p.signalName === 'g') ?? bPins[1];
    const bPin = bPins.find((p) => p.signalName === 'b') ?? bPins[2];
    const resName = `studio_rgb_${idx}`;
    const periodBits = Math.max(8, Math.min(16, parseFirstInt(blk.properties['Period Width'], 12)));
    const activeLow = /low/i.test(String(blk.properties['Active Polarity'] ?? 'Active-High'));
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("r", Pins("${sanitizePinNumber(rPin?.packagePin ?? '35')}"), IOStandard("${getPinStd(rPin)}")),`,
      `        Subsignal("g", Pins("${sanitizePinNumber(gPin?.packagePin ?? '36')}"), IOStandard("${getPinStd(gPin)}")),`,
      `        Subsignal("b", Pins("${sanitizePinNumber(bPin?.packagePin ?? '37')}"), IOStandard("${getPinStd(bPin)}")),`,
      '    ),',
    );
    return { blk, inst, resName, periodBits, activeLow };
  });

  // Rotary Encoder
  const encoderConfigs = encoderBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `encoder_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const aPin = bPins.find((p) => p.signalName === 'a') ?? bPins[0];
    const bPin = bPins.find((p) => p.signalName === 'b') ?? bPins[1];
    const pullRaw = String(blk.properties['Pull Mode'] ?? 'UP').toUpperCase();
    const pullMode = pullRaw.includes('DOWN') ? 'DOWN' : pullRaw.includes('NONE') ? 'NONE' : 'UP';
    const counterBits = Math.max(16, Math.min(32, parseFirstInt(blk.properties['Counter Width'], 32)));
    const resName = `studio_encoder_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("a", Pins("${sanitizePinNumber(aPin?.packagePin ?? '40')}"), IOStandard("${getPinStd(aPin)}"), Misc("PULL_MODE=${pullMode}")),`,
      `        Subsignal("b", Pins("${sanitizePinNumber(bPin?.packagePin ?? '41')}"), IOStandard("${getPinStd(bPin)}"), Misc("PULL_MODE=${pullMode}")),`,
      '    ),',
    );
    return { blk, inst, resName, counterBits, pullMode };
  });

  // FreqMeter
  const freqConfigs = freqMeterBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `freq_meter_${idx}`);
    const pin = pinMappings.find((p) => p.blockId === blk.id);
    const pkg = sanitizePinNumber(pin?.packagePin ?? '38');
    const gateRaw = String(blk.properties['Gate Period'] ?? '1 s');
    const gateDiv = gateRaw.includes('10 ms') ? 100 : gateRaw.includes('100 ms') ? 10 : 1;
    const resName = `studio_freq_${idx}`;
    ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${getPinStd(pin)}")),`);
    return { blk, inst, resName, pkg, gateRaw, gateDiv };
  });

  // Buzzer (PWM)
  const buzzerConfigs = buzzerBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `buzzer_${idx}`);
    const pin = pinMappings.find((p) => p.blockId === blk.id);
    const pkg = sanitizePinNumber(pin?.packagePin ?? '31');
    const freqHz = Math.max(20, Math.min(20000, parseFirstInt(blk.properties['Default Freq (Hz)'], 440)));
    const dutyPct = Math.max(0, Math.min(100, parseFirstInt(blk.properties['Default Duty'], 50)));
    const resName = `studio_buzzer_${idx}`;
    ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${getPinStd(pin)}")),`);
    return { blk, inst, resName, pkg, freqHz, dutyPct };
  });

  // Servo (PWM)
  const servoConfigs = servoBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `servo_${idx}`);
    const pin = pinMappings.find((p) => p.blockId === blk.id);
    const pkg = sanitizePinNumber(pin?.packagePin ?? '26');
    const frameHz = Math.max(20, Math.min(400, parseFirstInt(blk.properties['Frame Rate'], 50)));
    const angleDeg = Math.max(0, Math.min(180, parseFirstInt(blk.properties['Initial Angle'], 90)));
    const resName = `studio_servo_${idx}`;
    ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${getPinStd(pin)}")),`);
    return { blk, inst, resName, pkg, frameHz, angleDeg };
  });

  // EventManager (IRQ)
  const eventConfigs = eventBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `ext_ev_${idx}`);
    const pin = pinMappings.find((p) => p.blockId === blk.id);
    const pkg = sanitizePinNumber(pin?.packagePin ?? '42');
    const edge = /fall/i.test(String(blk.properties['Edge Mode'] ?? 'Rising')) ? 'falling' : 'rising';
    const irqLine = parseFirstInt(blk.properties['Interrupt Line'], 2);
    const resName = `studio_event_${idx}`;
    ioEntries.push(`    ("${resName}", 0, Pins("${pkg}"), IOStandard("${getPinStd(pin)}")),`);
    return { blk, inst, resName, pkg, edge, irqLine };
  });

  // PMOD 8-pin header
  const pmodConfigs = pmodBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `pmod_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const width = Math.max(1, Math.min(8, Math.round(Number(blk.properties['Width (Bits)'] ?? bPins.length) || 8)));
    const dirRaw = String(blk.properties['Direction'] ?? 'inout').toLowerCase();
    const dir = dirRaw === 'in' ? 'in' : dirRaw === 'out' ? 'out' : 'inout';
    const pkgs = bPins.slice(0, width).map((p) => sanitizePinNumber(p.packagePin));
    const resName = `studio_pmod_${idx}`;
    ioEntries.push(`    ("${resName}", 0, Pins("${pkgs.join(' ')}"), IOStandard("LVCMOS33")),`);
    return { blk, inst, resName, width: pkgs.length, dir, pkgs };
  });

  // UARTBone Bridge
  const uartBridgeConfigs = uartBridgeBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `uartbone_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const tx = bPins.find((p) => p.signalName === 'tx') ?? bPins[0];
    const rx = bPins.find((p) => p.signalName === 'rx') ?? bPins[1];
    const baud = Math.max(9600, parseFirstInt(blk.properties['Baud Rate'], 115200));
    const resName = `studio_uartbone_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("tx", Pins("${sanitizePinNumber(tx?.packagePin ?? '68')}"), IOStandard("${getPinStd(tx)}")),`,
      `        Subsignal("rx", Pins("${sanitizePinNumber(rx?.packagePin ?? '69')}"), IOStandard("${getPinStd(rx)}")),`,
      '    ),',
    );
    return { blk, inst, resName, baud };
  });

  // Aux UART (header GPIOs)
  const uartAuxConfigs = uartAuxBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `uart_aux_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const tx = bPins.find((p) => p.signalName === 'tx') ?? bPins[0];
    const rx = bPins.find((p) => p.signalName === 'rx') ?? bPins[1];
    const baud = Math.max(1200, parseFirstInt(blk.properties['Baud Rate'], 115200));
    const resName = `studio_uart_aux_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("tx", Pins("${sanitizePinNumber(tx?.packagePin ?? '30')}"), IOStandard("${getPinStd(tx)}")),`,
      `        Subsignal("rx", Pins("${sanitizePinNumber(rx?.packagePin ?? '31')}"), IOStandard("${getPinStd(rx)}")),`,
      '    ),',
    );
    return { blk, inst, resName, baud, pins: { tx: sanitizePinNumber(tx?.packagePin ?? '30'), rx: sanitizePinNumber(rx?.packagePin ?? '31') } };
  });

  // SPISlave
  const spiSlaveConfigs = spiSlaveBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `spi_slave_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const sclk = bPins.find((p) => p.signalName === 'sclk') ?? bPins[0];
    const mosi = bPins.find((p) => p.signalName === 'mosi') ?? bPins[1];
    const miso = bPins.find((p) => p.signalName === 'miso') ?? bPins[2];
    const csn = bPins.find((p) => p.signalName === 'cs_n') ?? bPins[3];
    const dataW = Math.max(8, Math.min(32, parseFirstInt(blk.properties['Data Width'], 8)));
    const resName = `studio_spi_slave_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("sclk", Pins("${sanitizePinNumber(sclk?.packagePin ?? '48')}"), IOStandard("${getPinStd(sclk)}")),`,
      `        Subsignal("mosi", Pins("${sanitizePinNumber(mosi?.packagePin ?? '49')}"), IOStandard("${getPinStd(mosi)}")),`,
      `        Subsignal("miso", Pins("${sanitizePinNumber(miso?.packagePin ?? '51')}"), IOStandard("${getPinStd(miso)}")),`,
      `        Subsignal("cs_n", Pins("${sanitizePinNumber(csn?.packagePin ?? '53')}"), IOStandard("${getPinStd(csn)}")),`,
      '    ),',
    );
    return { blk, inst, resName, dataW };
  });

  // I2CSlave
  const i2cSlaveConfigs = i2cSlaveBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `i2c_slave_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const scl = bPins.find((p) => p.signalName === 'scl') ?? bPins[0];
    const sda = bPins.find((p) => p.signalName === 'sda') ?? bPins[1];
    const slaveAddr = sanitizeHexAddress(blk.properties['Slave Address'], '0x42');
    const resName = `studio_i2c_slave_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("scl", Pins("${sanitizePinNumber(scl?.packagePin ?? '54')}"), IOStandard("${getPinStd(scl)}")),`,
      `        Subsignal("sda", Pins("${sanitizePinNumber(sda?.packagePin ?? '55')}"), IOStandard("${getPinStd(sda)}")),`,
      '    ),',
    );
    return { blk, inst, resName, slaveAddr };
  });

  // I2S Audio TX
  const i2sAudioConfigs = i2sAudioBlocks.map((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `i2s_tx_${idx}`);
    const bPins = pinMappings.filter((p) => p.blockId === blk.id);
    const bclk = bPins.find((p) => p.signalName === 'bclk') ?? bPins[0];
    const lrclk = bPins.find((p) => p.signalName === 'lrclk') ?? bPins[1];
    const sdata = bPins.find((p) => p.signalName === 'sdata') ?? bPins[2];
    const sampleRateRaw = String(blk.properties['Sample Rate'] ?? '48 kHz');
    const sampleRateHz = Math.max(8000, Math.round((parseFloat(sampleRateRaw) || 48) * 1000));
    const resName = `studio_i2s_tx_${idx}`;
    ioEntries.push(
      `    ("${resName}", 0,`,
      `        Subsignal("bclk",  Pins("${sanitizePinNumber(bclk?.packagePin ?? '40')}"), IOStandard("${getPinStd(bclk)}")),`,
      `        Subsignal("lrclk", Pins("${sanitizePinNumber(lrclk?.packagePin ?? '41')}"), IOStandard("${getPinStd(lrclk)}")),`,
      `        Subsignal("sdata", Pins("${sanitizePinNumber(sdata?.packagePin ?? '42')}"), IOStandard("${getPinStd(sdata)}")),`,
      '    ),',
    );
    return { blk, inst, resName, sampleRateHz };
  });

  // Native onboard Tang Nano 9K HDMI & MicroSD (do NOT duplicate in _studio_io!)
  const hasSdcard = sdcardBlocks.length > 0;
  const sdcardBlk = sdcardBlocks[0];
  const hdmiBlk = hdmiBlocks[0];
  const hasHdmi = Boolean(hdmiBlk);
  const hdmiMode = /colorbar/i.test(String(hdmiBlk?.properties['Mode'] ?? 'Text Terminal')) ? 'colorbars' : 'terminal';
  const hdmiTimings = String(hdmiBlk?.properties['Timings'] ?? '640x480@60Hz').includes('800x600')
    ? '800x600@60Hz'
    : '640x480@60Hz';
  const hdmiPixClkHz = hdmiTimings === '800x600@60Hz' ? 40_000_000 : 25_000_000;
  const nativeOnboardBlockIds = new Set<string>([
    ...sdcardBlocks.map((b) => b.id),
    ...hdmiBlocks.map((b) => b.id),
  ]);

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
    'from litex.soc.interconnect.csr_eventmanager import EventManager, EventSourceProcess',
    'from litex.soc.cores.gpio import GPIOOut, GPIOIn, GPIOTristate',
    'from litex.soc.cores.pwm import PWM',
    'from litex.soc.cores.spi import SPIMaster',
    'from litex.soc.cores.bitbang import I2CMaster',
    ...(freqConfigs.length > 0 ? ['from litex.soc.cores.freqmeter import FreqMeter'] : []),
    ...(identifierBlocks.length > 0 ? ['from litex.soc.cores.identifier import Identifier'] : []),
    ...(uartAuxConfigs.length > 0 ? ['from litex.soc.cores.uart import UARTPHY, UART'] : []),
    ...(hasHdmi ? ['from litex.soc.cores.video import VideoGowinHDMIPHY'] : []),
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
    ...(hasHdmi
      ? [
          '        self.cd_hdmi   = ClockDomain()',
          '        self.cd_hdmi5x = ClockDomain()',
        ]
      : []),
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
    ...(hasHdmi
      ? [
          '',
          `        # Dedicated Gowin Video PLL for onboard HDMI (${hdmiTimings})`,
          '        self.video_pll = video_pll = GW1NPLL(devicename=platform.devicename, device=platform.device)',
          '        self.comb += video_pll.reset.eq(pll.reset)',
          `        video_pll.register_clkin(clk_in, ${inputOscMHz}e6)`,
          `        video_pll.create_clkout(self.cd_hdmi5x, 5 * ${hdmiPixClkHz})`,
          '        self.specials += Instance("CLKDIV",',
          '            p_DIV_MODE = "5",',
          '            i_RESETN   = ~self.rst,',
          '            i_CALIB    = 0,',
          '            i_HCLKIN   = self.cd_hdmi5x.clk,',
          '            o_CLKOUT   = self.cd_hdmi.clk,',
          '        )',
        ]
      : []),
    '',
  ];

  // Emit inline helper LiteXModules only when used (zero external ImportError risk)
  if (watchdogBlocks.length > 0) {
    pyLines.push(
      'class _StudioWatchdog(LiteXModule):',
      '    def __init__(self, timeout_cycles):',
      '        self.enable = CSRStorage(1, reset=0, description="Enable watchdog countdown")',
      '        self.kick   = CSRStorage(1, description="Write 1 to reload watchdog timer")',
      '        self.expired = CSRStatus(1, description="1 when timeout has elapsed")',
      '        self.wdt_rst = Signal()',
      '        cnt = Signal(32, reset=timeout_cycles)',
      '        self.sync += [',
      '            If(self.kick.storage | ~self.enable.storage,',
      '                cnt.eq(timeout_cycles),',
      '                self.expired.status.eq(0),',
      '            ).Elif(cnt == 0,',
      '                self.expired.status.eq(1),',
      '            ).Else(',
      '                cnt.eq(cnt - 1),',
      '            )',
      '        ]',
      '        self.comb += self.wdt_rst.eq(self.expired.status & self.enable.storage)',
      '',
    );
  }

  if (ws2812Configs.length > 0) {
    pyLines.push(
      'class _StudioWS2812(LiteXModule):',
      '    """Compact CSR-driven WS2812B/SK6812 1-wire RGB driver (write 24-bit color + trigger)."""',
      '    def __init__(self, pad, sys_clk_freq):',
      '        self.color   = CSRStorage(24, description="24-bit pixel color word")',
      '        self.trigger = CSRStorage(1,  description="Pulse 1 to shift out 24-bit frame")',
      '        self.busy    = CSRStatus(1,   description="1 while transmitting")',
      '        t0h = max(1, int(sys_clk_freq * 0.40e-6))',
      '        t1h = max(1, int(sys_clk_freq * 0.80e-6))',
      '        tbit = max(2, int(sys_clk_freq * 1.25e-6))',
      '        shift = Signal(24)',
      '        bit_idx = Signal(5)',
      '        cyc = Signal(8)',
      '        active = Signal()',
      '        self.comb += self.busy.status.eq(active)',
      '        self.sync += [',
      '            If(~active,',
      '                pad.eq(0),',
      '                If(self.trigger.re & self.trigger.storage,',
      '                    shift.eq(self.color.storage),',
      '                    bit_idx.eq(0),',
      '                    cyc.eq(0),',
      '                    active.eq(1),',
      '                )',
      '            ).Else(',
      '                pad.eq(Mux(shift[23], cyc < t1h, cyc < t0h)),',
      '                If(cyc >= tbit - 1,',
      '                    cyc.eq(0),',
      '                    shift.eq(shift << 1),',
      '                    If(bit_idx == 23, active.eq(0)).Else(bit_idx.eq(bit_idx + 1)),',
      '                ).Else(cyc.eq(cyc + 1)),',
      '            )',
      '        ]',
      '',
    );
  }

  if (encoderConfigs.length > 0) {
    pyLines.push(
      'class _StudioQuadratureEncoder(LiteXModule):',
      '    def __init__(self, pads, width=32):',
      '        self.count = CSRStatus(width, description="Signed quadrature position counter")',
      '        self.clear = CSRStorage(1, description="Write 1 to reset counter to 0")',
      '        a_prev = Signal()',
      '        b_prev = Signal()',
      '        self.sync += [',
      '            a_prev.eq(pads.a),',
      '            b_prev.eq(pads.b),',
      '            If(self.clear.re & self.clear.storage,',
      '                self.count.status.eq(0),',
      '            ).Elif((pads.a ^ a_prev) | (pads.b ^ b_prev),',
      '                If(a_prev ^ pads.b,',
      '                    self.count.status.eq(self.count.status + 1),',
      '                ).Else(',
      '                    self.count.status.eq(self.count.status - 1),',
      '                )',
      '            )',
      '        ]',
      '',
    );
  }

  if (eventConfigs.length > 0) {
    pyLines.push(
      'class _StudioExternalEvent(LiteXModule):',
      '    def __init__(self, pad, edge="rising"):',
      '        self.submodules.ev = EventManager()',
      '        self.ev.ext = EventSourceProcess(edge=edge)',
      '        self.ev.finalize()',
      '        self.comb += self.ev.ext.trigger.eq(pad)',
      '',
    );
  }

  if (spiSlaveConfigs.length > 0) {
    pyLines.push(
      'class _StudioSPISlave(LiteXModule):',
      '    """Compact CSR-backed SPI Slave (Mode 0) for external MCU -> FPGA transfers."""',
      '    def __init__(self, pads, data_width=8):',
      '        self.tx_data  = CSRStorage(data_width, description="Byte/word shifted out on MISO")',
      '        self.rx_data  = CSRStatus(data_width,  description="Last word received on MOSI")',
      '        self.rx_valid = CSRStatus(1,           description="Toggles/sets high when frame finishes")',
      '        self.clear    = CSRStorage(1,          description="Write 1 to clear rx_valid")',
      '        sclk_d = Signal(3)',
      '        cs_d   = Signal(3, reset=0b111)',
      '        mosi_d = Signal(2)',
      '        sh_in  = Signal(data_width)',
      '        sh_out = Signal(data_width)',
      '        self.sync += [',
      '            sclk_d.eq(Cat(pads.sclk, sclk_d[:2])),',
      '            cs_d.eq(Cat(pads.cs_n, cs_d[:2])),',
      '            mosi_d.eq(Cat(pads.mosi, mosi_d[0])),',
      '            If(self.clear.re & self.clear.storage, self.rx_valid.status.eq(0)),',
      '            If(cs_d[1],',
      '                sh_out.eq(self.tx_data.storage),',
      '                If(~cs_d[2],',
      '                    self.rx_data.status.eq(sh_in),',
      '                    self.rx_valid.status.eq(1),',
      '                ),',
      '            ).Else(',
      '                If(sclk_d[1] & ~sclk_d[2], sh_in.eq(Cat(mosi_d[1], sh_in[:-1]))),',
      '                If(~sclk_d[1] & sclk_d[2], sh_out.eq(sh_out << 1)),',
      '            ),',
      '        ]',
      '        self.comb += pads.miso.eq(sh_out[data_width - 1])',
      '',
    );
  }

  if (i2cSlaveConfigs.length > 0) {
    pyLines.push(
      'class _StudioI2CSlave(LiteXModule):',
      '    """Lightweight CSR I2C Slave listener with open-drain SDA support."""',
      '    def __init__(self, pads, slave_addr=0x42):',
      '        self.addr     = CSRStorage(7, reset=slave_addr, description="7-bit I2C slave address")',
      '        self.rx_byte  = CSRStatus(8,  description="Last byte received on SDA")',
      '        self.tx_byte  = CSRStorage(8, description="Reply byte for future read transfers")',
      '        self.activity = CSRStatus(1,  description="High when START condition observed")',
      '        sda_t = TSTriple(1)',
      '        self.specials += sda_t.get_tristate(pads.sda)',
      '        self.comb += [sda_t.oe.eq(0), sda_t.o.eq(0)]',
      '        scl_d = Signal(2)',
      '        sda_d = Signal(2)',
      '        sh    = Signal(8)',
      '        self.sync += [',
      '            scl_d.eq(Cat(pads.scl, scl_d[0])),',
      '            sda_d.eq(Cat(sda_t.i, sda_d[0])),',
      '            If(scl_d[1] & ~sda_d[0] & sda_d[1], self.activity.status.eq(1)),',
      '            If(scl_d[1] & sda_d[0] & ~sda_d[1],',
      '                self.rx_byte.status.eq(sh),',
      '                self.activity.status.eq(0),',
      '            ),',
      '            If(scl_d[0] & ~scl_d[1], sh.eq(Cat(sda_d[1], sh[:-1]))),',
      '        ]',
      '',
    );
  }

  if (i2sAudioConfigs.length > 0) {
    pyLines.push(
      'class _StudioI2STX(LiteXModule):',
      '    """Compact stereo 16-bit I2S audio transmitter for external DACs (MAX98357A/PCM5102A)."""',
      '    def __init__(self, pads, sys_clk_freq, sample_rate=48000):',
      '        self.enable = CSRStorage(1,  reset=0, description="Enable I2S clock & frame stream")',
      '        self.left   = CSRStorage(16, description="Left 16-bit PCM sample")',
      '        self.right  = CSRStorage(16, description="Right 16-bit PCM sample")',
      '        bclk_div = max(1, int(sys_clk_freq // (sample_rate * 32 * 2)))',
      '        div_cnt  = Signal(16)',
      '        bit_cnt  = Signal(5)',
      '        frame    = Signal(32)',
      '        bclk_sig = Signal()',
      '        self.comb += [',
      '            pads.bclk.eq(bclk_sig & self.enable.storage),',
      '            pads.lrclk.eq(bit_cnt[4]),',
      '            pads.sdata.eq(frame[31] & self.enable.storage),',
      '        ]',
      '        self.sync += [',
      '            If(~self.enable.storage,',
      '                div_cnt.eq(0), bit_cnt.eq(0), bclk_sig.eq(0),',
      '            ).Elif(div_cnt >= bclk_div - 1,',
      '                div_cnt.eq(0),',
      '                bclk_sig.eq(~bclk_sig),',
      '                If(bclk_sig,',
      '                    bit_cnt.eq(bit_cnt + 1),',
      '                    If(bit_cnt == 31,',
      '                        frame.eq(Cat(self.right.storage, self.left.storage)),',
      '                    ).Else(',
      '                        frame.eq(frame << 1),',
      '                    ),',
      '                ),',
      '            ).Else(div_cnt.eq(div_cnt + 1)),',
      '        ]',
      '',
    );
  }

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

  const resolveCsrAddr = (instName: string, fallback: string, blockProp?: string | number | boolean) => {
    const key = instName.toLowerCase();
    return realMap?.csrBases[key] ?? sanitizeHexAddress(blockProp, fallback);
  };

  identifierBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `sys_ident_${idx}`);
    const idStr = sanitizePyString(blk.properties['ID String'], 'SoC Studio Tang9K');
    pyLines.push('');
    pyLines.push(`        # Identifier (SysID): ${inst}`);
    pyLines.push(`        self.${inst.toLowerCase()} = Identifier("${idStr}")`);
  });

  watchdogBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `watchdog_${idx}`);
    const timeoutMs = Math.max(10, Math.min(60000, parseFirstInt(blk.properties['Timeout (ms)'], 1000)));
    const resetMode = /reset/i.test(String(blk.properties['Action'] ?? 'System Reset'));
    pyLines.push('');
    pyLines.push(`        # Watchdog Timer: ${inst} (timeout=${timeoutMs} ms, action=${resetMode ? 'reset' : 'irq'})`);
    pyLines.push(`        self.${inst.toLowerCase()} = _StudioWatchdog(int(sys_clk_freq * ${timeoutMs} / 1000))`);
    if (resetMode) {
      pyLines.push(`        self.comb += self.crg.rst.eq(self.${inst.toLowerCase()}.wdt_rst)`);
    }
  });

  gpioOutConfigs.forEach((cfg) => {
    const baseAddr =
      realMap?.csrBases[cfg.inst.toLowerCase()] ??
      realMap?.csrBases['led_gpio'] ??
      sanitizeHexAddress(cfg.blk.properties['Base Address'], '0x82001800');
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
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82001000', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # GPIOIn: ${cfg.inst} (width=${cfg.width}, pull=${cfg.pullMode}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = GPIOIn(platform.request("${cfg.resName}"))`);
  });

  gpioBidirConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82001400', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # GPIOTristate: ${cfg.inst} (width=${cfg.width}, pins=${cfg.pkgs.join(',')}, pull=${cfg.pullMode}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = GPIOTristate(platform.request("${cfg.resName}"))`);
  });

  pwmConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82002800', cfg.blk.properties['Base Address']);
    const periodBits = Math.max(
      4,
      Math.min(32, parseFirstInt(cfg.blk.properties['Period Width'] ?? cfg.blk.properties['Resolution'], 16)),
    );
    const dutyPct = Math.max(0, Math.min(100, parseFirstInt(cfg.blk.properties['Default Duty'], 50)));
    const defaultPeriod = Math.pow(2, periodBits) - 1;
    const defaultWidth = Math.round((defaultPeriod * dutyPct) / 100);
    pyLines.push('');
    pyLines.push(
      `        # PWM: ${cfg.inst} (Pin ${cfg.pkg}, ${periodBits}-bit, default duty=${dutyPct}%) @ ${baseAddr}`,
    );
    pyLines.push(
      `        self.${cfg.inst.toLowerCase()} = PWM(platform.request("${cfg.resName}"), default_enable=1, default_width=${defaultWidth}, default_period=${defaultPeriod})`,
    );
  });

  spiConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82000800', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(
      `        # SPIMaster: ${cfg.inst} (${cfg.dataW}-bit, ${cfg.clkMhz} MHz, CPOL=${cfg.cpol}, CPHA=${cfg.cpha}) @ ${baseAddr}`,
    );
    pyLines.push(
      `        # Pins: SCLK=${cfg.pins.sclk}, MOSI=${cfg.pins.mosi}, MISO=${cfg.pins.miso}, CS_N=${cfg.pins.cs_n}`,
    );
    pyLines.push(
      `        self.${cfg.inst.toLowerCase()} = SPIMaster(platform.request("${cfg.resName}"), data_width=${cfg.dataW}, sys_clk_freq=sys_clk_freq, spi_clk_freq=${cfg.clkMhz}e6)`,
    );
  });

  i2cConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82000C00', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # I2CMaster: ${cfg.inst} (${cfg.busSpeed}) — SCL=${cfg.pins.scl}, SDA=${cfg.pins.sda} @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = I2CMaster(platform.request("${cfg.resName}"))`);
  });

  if (hasSdcard) {
    const sdName = sanitizeIdentifier(sdcardBlk?.instanceName ?? 'sdcard_0', 'sdcard_0');
    pyLines.push('');
    pyLines.push(`        # MicroSD (SPI): ${sdName} — Onboard Tang Nano 9K TF slot (P36 CLK, P37 MOSI, P38 CS_N, P39 MISO)`);
    pyLines.push(`        self.add_spi_sdcard()`);
  }

  if (hasHdmi) {
    const hdmiName = sanitizeIdentifier(hdmiBlk?.instanceName ?? 'hdmi_0', 'hdmi_0');
    pyLines.push('');
    pyLines.push(`        # HDMI Video (Gowin): ${hdmiName} — Onboard TMDS (P68–P75), ${hdmiTimings}, mode=${hdmiMode}`);
    pyLines.push(`        self.videophy = VideoGowinHDMIPHY(platform.request("hdmi"), clock_domain="hdmi")`);
    if (hdmiMode === 'colorbars') {
      pyLines.push(`        self.add_video_colorbars(phy=self.videophy, timings="${hdmiTimings}", clock_domain="hdmi")`);
    } else {
      pyLines.push(`        self.add_video_terminal(phy=self.videophy, timings="${hdmiTimings}", clock_domain="hdmi")`);
    }
  }

  uartAuxConfigs.forEach((cfg) => {
    const low = cfg.inst.toLowerCase();
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82007C00', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # Aux UART: ${cfg.inst} (${cfg.baud} baud) — TX=${cfg.pins.tx}, RX=${cfg.pins.rx} @ ${baseAddr}`);
    pyLines.push(`        self.${low}_phy = UARTPHY(platform.request("${cfg.resName}"), clk_freq=sys_clk_freq, baudrate=${cfg.baud})`);
    pyLines.push(`        self.${low} = UART(self.${low}_phy, tx_fifo_depth=32, rx_fifo_depth=32)`);
  });

  spiSlaveConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82008000', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # SPISlave: ${cfg.inst} (${cfg.dataW}-bit) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = _StudioSPISlave(platform.request("${cfg.resName}"), data_width=${cfg.dataW})`);
  });

  i2cSlaveConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82008400', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # I2CSlave: ${cfg.inst} (addr=${cfg.slaveAddr}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = _StudioI2CSlave(platform.request("${cfg.resName}"), slave_addr=${cfg.slaveAddr})`);
  });

  i2sAudioConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82008800', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # I2S Audio TX: ${cfg.inst} (${cfg.sampleRateHz} Hz stereo 16-bit) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = _StudioI2STX(platform.request("${cfg.resName}"), sys_clk_freq, sample_rate=${cfg.sampleRateHz})`);
  });

  ws2812Configs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82005800', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # WS2812 / NeoPixel: ${cfg.inst} (Pin ${cfg.pkg}, ${cfg.ledCount} LEDs, ${cfg.colorOrder}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = _StudioWS2812(platform.request("${cfg.resName}"), sys_clk_freq)`);
  });

  rgbLedConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82005C00', cfg.blk.properties['Base Address']);
    const defaultPeriod = Math.pow(2, cfg.periodBits) - 1;
    const low = cfg.inst.toLowerCase();
    pyLines.push('');
    pyLines.push(`        # RGB LED (3x PWM): ${cfg.inst} (${cfg.periodBits}-bit, ${cfg.activeLow ? 'active-low' : 'active-high'}) @ ${baseAddr}`);
    pyLines.push(`        ${low}_pads = platform.request("${cfg.resName}")`);
    if (cfg.activeLow) {
      pyLines.push(`        ${low}_r_sig, ${low}_g_sig, ${low}_b_sig = Signal(), Signal(), Signal()`);
      pyLines.push(`        self.${low}_r = PWM(${low}_r_sig, default_enable=1, default_width=0, default_period=${defaultPeriod})`);
      pyLines.push(`        self.${low}_g = PWM(${low}_g_sig, default_enable=1, default_width=0, default_period=${defaultPeriod})`);
      pyLines.push(`        self.${low}_b = PWM(${low}_b_sig, default_enable=1, default_width=0, default_period=${defaultPeriod})`);
      pyLines.push(`        self.comb += [${low}_pads.r.eq(~${low}_r_sig), ${low}_pads.g.eq(~${low}_g_sig), ${low}_pads.b.eq(~${low}_b_sig)]`);
    } else {
      pyLines.push(`        self.${low}_r = PWM(${low}_pads.r, default_enable=1, default_width=0, default_period=${defaultPeriod})`);
      pyLines.push(`        self.${low}_g = PWM(${low}_pads.g, default_enable=1, default_width=0, default_period=${defaultPeriod})`);
      pyLines.push(`        self.${low}_b = PWM(${low}_pads.b, default_enable=1, default_width=0, default_period=${defaultPeriod})`);
    }
  });

  encoderConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82006000', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # Rotary Encoder: ${cfg.inst} (${cfg.counterBits}-bit, pull=${cfg.pullMode}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = _StudioQuadratureEncoder(platform.request("${cfg.resName}"), width=${cfg.counterBits})`);
  });

  freqConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82006400', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # FreqMeter: ${cfg.inst} (Pin ${cfg.pkg}, gate=${cfg.gateRaw}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = FreqMeter(period=int(sys_clk_freq // ${cfg.gateDiv}), clk=platform.request("${cfg.resName}"))`);
  });

  buzzerConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82006800', cfg.blk.properties['Base Address']);
    const period = Math.max(100, Math.round((sysClkMHz * 1_000_000) / cfg.freqHz));
    const width = Math.round((period * cfg.dutyPct) / 100);
    pyLines.push('');
    pyLines.push(`        # Tone / Buzzer (PWM): ${cfg.inst} (Pin ${cfg.pkg}, ${cfg.freqHz} Hz, duty=${cfg.dutyPct}%) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = PWM(platform.request("${cfg.resName}"), default_enable=0, default_width=${width}, default_period=${period})`);
  });

  servoConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82006C00', cfg.blk.properties['Base Address']);
    const period = Math.round((sysClkMHz * 1_000_000) / cfg.frameHz);
    const pulseUs = 1000 + (cfg.angleDeg / 180) * 1000;
    const width = Math.round((sysClkMHz * 1_000_000 * pulseUs) / 1_000_000);
    pyLines.push('');
    pyLines.push(`        # Servo PWM: ${cfg.inst} (Pin ${cfg.pkg}, ${cfg.frameHz} Hz, init=${cfg.angleDeg} deg) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = PWM(platform.request("${cfg.resName}"), default_enable=1, default_width=${width}, default_period=${period})`);
  });

  csrBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `csr_regs_${idx}`);
    const baseAddr = resolveCsrAddr(inst, '0x82004000', blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # Custom CSR: ${inst} @ ${baseAddr}`);
    pyLines.push(`        self.${inst.toLowerCase()} = CustomCSR_${inst}()`);
  });

  eventConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82004800', cfg.blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # EventManager (IRQ): ${cfg.inst} (Pin ${cfg.pkg}, edge=${cfg.edge}, IRQ ${cfg.irqLine}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = _StudioExternalEvent(platform.request("${cfg.resName}"), edge="${cfg.edge}")`);
    pyLines.push(`        if hasattr(self.irq, "add"):`);
    pyLines.push(`            self.irq.add("${cfg.inst.toLowerCase()}", use_loc_if_exists=True)`);
  });

  dnaBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `hw_ver_${idx}`);
    const magic = sanitizeHexAddress(blk.properties['Magic Value'], '0x20260001');
    const baseAddr = resolveCsrAddr(inst, '0x82004C00', blk.properties['Base Address']);
    pyLines.push('');
    pyLines.push(`        # Version / Magic CSR: ${inst} (${magic}) @ ${baseAddr}`);
    pyLines.push(`        self.${inst.toLowerCase()} = CSRStatus(32, reset=${magic}, description="Hardware version/magic ID")`);
  });

  pmodConfigs.forEach((cfg) => {
    const baseAddr = resolveCsrAddr(cfg.inst, '0x82007000', cfg.blk.properties['Base Address']);
    const ctor = cfg.dir === 'out' ? 'GPIOOut' : cfg.dir === 'in' ? 'GPIOIn' : 'GPIOTristate';
    pyLines.push('');
    pyLines.push(`        # PMOD Header: ${cfg.inst} (${cfg.width}-pin ${cfg.dir}, pins=${cfg.pkgs.join(',')}) @ ${baseAddr}`);
    pyLines.push(`        self.${cfg.inst.toLowerCase()} = ${ctor}(platform.request("${cfg.resName}"))`);
  });

  uartBridgeConfigs.forEach((cfg) => {
    pyLines.push('');
    pyLines.push(`        # UARTBone Debug Bridge: ${cfg.inst} (${cfg.baud} baud)`);
    pyLines.push(`        self.add_uartbone(name="${cfg.resName}", baudrate=${cfg.baud})`);
  });

  jtagboneBlocks.forEach((blk, idx) => {
    const inst = sanitizeIdentifier(blk.instanceName, `jtagbone_${idx}`);
    const chain = Math.max(1, Math.min(2, parseFirstInt(blk.properties['Chain'], 1)));
    pyLines.push('');
    pyLines.push(`        # JTAGBone Debug Bridge: ${inst} (onboard Tang Nano 9K USB-JTAG, chain=${chain})`);
    pyLines.push(`        self.add_jtagbone(chain=${chain})`);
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
    if (nativeOnboardBlockIds.has(pin.blockId)) {
      cstLines.push(`// Onboard native resource (defined in sipeed_tang_nano_9k.py): ${label} -> P${pkg} (${pin.signalName})`);
      continue;
    }
    cstLines.push(`IO_LOC "${label}" ${pkg}; // ${pin.gpioName} -> ${pin.signalName}`);
    cstLines.push(`IO_PORT "${label}" IO_TYPE=${std} PULL_MODE=NONE;`);
  }

  // 3. generated/csr.h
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
    '/* Wishbone & CSR Base Addresses (synced with LiteX build output when available) */',
    `#define ROM_BASE           ${romBaseHex}UL`,
    `#define SRAM_BASE          ${sramBaseHex}UL`,
    `#define CSR_BASE           ${csrBaseHex}UL`,
  ];
  const resolvedCsrBases: Record<string, string> = {};
  blocks.forEach((b) => {
    const instKey = sanitizeIdentifier(b.instanceName, b.blockType).toLowerCase();
    const mappedAddr =
      b.blockType === 'uart'
        ? realMap?.csrBases['uart']
        : b.blockType === 'timer'
        ? realMap?.csrBases['timer0']
        : b.blockType === 'gpio_out'
        ? (realMap?.csrBases[instKey] ?? realMap?.csrBases['led_gpio'])
        : b.blockType === 'integrated_rom'
        ? romBaseHex
        : b.blockType === 'integrated_sram'
        ? sramBaseHex
        : realMap?.csrBases[instKey];
    const addr = mappedAddr ?? sanitizeHexAddress(b.properties['Base Address'], '');
    if (addr) {
      const macro = sanitizeIdentifier(b.instanceName, b.blockType).toUpperCase();
      csrHeaderLines.push(`#define CSR_${macro}_BASE    ${addr}UL`);
      resolvedCsrBases[instKey] = addr;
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

  // 4. generated/csr.json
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
      rom: { base: romBaseHex, size: romSizeBytes },
      sram: { base: sramBaseHex, size: sramSizeBytes },
      csr: { base: csrBaseHex, size: 65536 },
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
      gpio_tristate: gpioBidirConfigs.map((c) => ({
        name: c.inst,
        width: c.width,
        pull_mode: c.pullMode,
        pins: c.pkgs,
      })),
      spi_master: spiConfigs.map((c) => ({
        name: c.inst,
        data_width: c.dataW,
        max_clk_mhz: c.clkMhz,
        pins: c.pins,
      })),
      i2c_master: i2cConfigs.map((c) => ({
        name: c.inst,
        bus_speed: c.busSpeed,
        pins: c.pins,
      })),
      pwm: pwmConfigs.map((c) => ({ name: c.inst, pin: c.pkg })),
      ws2812: ws2812Configs.map((c) => ({ name: c.inst, pin: c.pkg, led_count: c.ledCount })),
      encoder: encoderConfigs.map((c) => ({ name: c.inst, width: c.counterBits })),
      freq_meter: freqConfigs.map((c) => ({ name: c.inst, pin: c.pkg, gate: c.gateRaw })),
      buzzer: buzzerConfigs.map((c) => ({ name: c.inst, pin: c.pkg, freq_hz: c.freqHz })),
      servo: servoConfigs.map((c) => ({ name: c.inst, pin: c.pkg, frame_hz: c.frameHz })),
      spi_sdcard: hasSdcard ? { onboard_pins: ['36', '37', '38', '39'] } : null,
      hdmi_video: hasHdmi ? { mode: hdmiMode, timings: hdmiTimings, onboard_pins: ['68', '69', '70', '71', '72', '73', '74', '75'] } : null,
      uart_aux: uartAuxConfigs.map((c) => ({ name: c.inst, baudrate: c.baud, pins: c.pins })),
      spi_slave: spiSlaveConfigs.map((c) => ({ name: c.inst, data_width: c.dataW })),
      i2c_slave: i2cSlaveConfigs.map((c) => ({ name: c.inst, slave_addr: c.slaveAddr })),
      i2s_audio: i2sAudioConfigs.map((c) => ({ name: c.inst, sample_rate_hz: c.sampleRateHz })),
      jtagbone: jtagboneBlocks.length > 0,
      pmod: pmodConfigs.map((c) => ({ name: c.inst, dir: c.dir, pins: c.pkgs })),
    },
    csr_bases: {
      ...resolvedCsrBases,
      ...(realMap?.csrBases ?? {}),
    },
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
