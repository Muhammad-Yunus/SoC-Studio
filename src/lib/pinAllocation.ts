import type { PinMapping, SchematicBlock } from '../types/soc.ts';
import { TANG_NANO_9K_BTN_POOL, TANG_NANO_9K_LED_POOL } from './defaultProject.ts';
import { TANG_NANO_9K_LVCMOS18_PINS } from './propertyOptions.ts';

/**
 * Free 3.3V header GPIOs on Sipeed Tang Nano 9K (GW1NR-LV9QN88PC6/I5).
 * Excludes clk27 (52), reset S1 (3), onboard BL702 UART (17, 18),
 * onboard LEDs (10,11,13,14,15,16), button S2 (4), and SPI Flash (59-62).
 */
export const TANG_NANO_9K_HEADER_POOL: ReadonlyArray<string> = [
  '25', '26', '27', '28', '29', '30', '31', '32',
  '33', '34', '35', '36', '37', '38', '39', '40',
  '41', '42', '48', '49', '51', '53', '54', '55',
  '56', '57', '68', '69', '70', '71', '72', '73',
  '74', '75', '76', '77',
];

function extractPkgDigits(pkg: string): string {
  return String(pkg).replace(/[^0-9]/g, '');
}

function pinIoStandard(pin: string): 'LVCMOS18' | 'LVCMOS33' {
  return TANG_NANO_9K_LVCMOS18_PINS.has(pin) ? 'LVCMOS18' : 'LVCMOS33';
}

function cleanLabelPrefix(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_]/g, '_').replace(/_+/g, '_') || 'io';
}

function getUsedPinNumbers(existingPins: PinMapping[]): Set<string> {
  const used = new Set<string>();
  for (const p of existingPins) {
    const d = extractPkgDigits(p.packagePin);
    if (d) used.add(d);
  }
  return used;
}

function pickFreePins(
  used: Set<string>,
  count: number,
  preferred: ReadonlyArray<string> = [],
  allowFallbackFromPool: ReadonlyArray<string> = TANG_NANO_9K_HEADER_POOL,
): string[] {
  const picked: string[] = [];
  for (const candidate of preferred) {
    if (picked.length >= count) break;
    if (!used.has(candidate)) {
      used.add(candidate);
      picked.push(candidate);
    }
  }
  for (const candidate of allowFallbackFromPool) {
    if (picked.length >= count) break;
    if (!used.has(candidate)) {
      used.add(candidate);
      picked.push(candidate);
    }
  }
  // Last-resort reuse from end of header pool if user exhausted all 36 header pins
  let fallbackIdx = 0;
  while (picked.length < count) {
    const candidate = TANG_NANO_9K_HEADER_POOL[fallbackIdx % TANG_NANO_9K_HEADER_POOL.length];
    picked.push(candidate);
    fallbackIdx += 1;
  }
  return picked;
}

function pickWidth(blk: SchematicBlock, fallback: number, max: number): number {
  const raw = Number(blk.properties['Width (Bits)'] ?? blk.properties['Width'] ?? fallback);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(1, Math.min(max, Math.round(raw)));
}

function makePin(
  projectId: number,
  blockId: string,
  id: string,
  signalName: string,
  pinLabel: string,
  pkgDigits: string,
  direction: PinMapping['direction'],
  side: PinMapping['side'],
  boardY: number,
  iconKind: PinMapping['iconKind'],
): PinMapping {
  return {
    id,
    projectId,
    blockId,
    signalName,
    pinLabel,
    gpioName: `GPIO${pkgDigits}`,
    packagePin: `P${pkgDigits}`,
    ioStandard: pinIoStandard(pkgDigits),
    direction,
    side,
    boardY: Math.max(24, Math.min(88, Math.round(boardY))),
    iconKind,
  };
}

/**
 * Generates physical PinMapping entries for any I/O-capable LiteX block,
 * picking non-conflicting Tang Nano 9K package pins.
 */
export function allocatePinsForBlock(
  blk: SchematicBlock,
  existingPins: PinMapping[],
  projectId: number,
): PinMapping[] {
  const used = getUsedPinNumbers(existingPins);
  const inst = cleanLabelPrefix(blk.instanceName || blk.blockType);
  const idPrefix = `pin_${blk.id}`;

  switch (blk.blockType) {
    case 'uart': {
      const hasDefaultUartPins = existingPins.some((p) => p.pinLabel === 'Pin_UART_TX');
      const [tx, rx] = hasDefaultUartPins
        ? pickFreePins(used, 2, ['29', '30'])
        : pickFreePins(used, 2, ['17', '18']);
      return [
        makePin(
          projectId, blk.id,
          hasDefaultUartPins ? `${idPrefix}_tx` : 'pin_uart_tx',
          'tx',
          hasDefaultUartPins ? `Pin_${inst}_TX` : 'Pin_UART_TX',
          tx, 'out', 'left', 36, 'uart',
        ),
        makePin(
          projectId, blk.id,
          hasDefaultUartPins ? `${idPrefix}_rx` : 'pin_uart_rx',
          'rx',
          hasDefaultUartPins ? `Pin_${inst}_RX` : 'Pin_UART_RX',
          rx, 'in', 'left', 46, 'uart',
        ),
      ];
    }

    case 'uart_bridge': {
      const [tx, rx] = pickFreePins(used, 2, ['76', '77']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_tx`, 'tx', `Pin_${inst}_TX`, tx, 'out', 'left', 58, 'uart'),
        makePin(projectId, blk.id, `${idPrefix}_rx`, 'rx', `Pin_${inst}_RX`, rx, 'in', 'left', 66, 'uart'),
      ];
    }

    case 'pwm': {
      const [pin] = pickFreePins(used, 1, ['25', '26', '27', '28']);
      const isFirst = !existingPins.some((p) => p.pinLabel === 'Pin_PWM_0');
      return [
        makePin(
          projectId, blk.id,
          isFirst ? 'pin_pwm_0' : `${idPrefix}_out`,
          'pwm_out',
          isFirst ? 'Pin_PWM_0' : `Pin_${inst}_OUT`,
          pin, 'out', 'left', 70, 'pwm',
        ),
      ];
    }

    case 'servo': {
      const [pin] = pickFreePins(used, 1, ['26', '27', '28', '29']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_servo`, 'servo_out', `Pin_${inst}`, pin, 'out', 'left', 72, 'pwm'),
      ];
    }

    case 'buzzer': {
      const [pin] = pickFreePins(used, 1, ['31', '32', '33']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_buz`, 'buz_out', `Pin_${inst}`, pin, 'out', 'left', 74, 'pwm'),
      ];
    }

    case 'gpio_out': {
      const width = pickWidth(blk, 3, 8);
      const preferred = TANG_NANO_9K_LED_POOL.map((p) => p.pin);
      const pins = pickFreePins(used, width, preferred);
      const hasDefaultLeds = existingPins.some((p) => p.pinLabel === 'Pin_LED_0');
      return pins.map((pkg, i) =>
        makePin(
          projectId, blk.id,
          hasDefaultLeds ? `${idPrefix}_out_${i}` : `pin_led_${i}`,
          `out[${i}]`,
          hasDefaultLeds ? `Pin_${inst}_${i}` : `Pin_LED_${i}`,
          pkg, 'out', 'right', Math.min(86, 36 + i * 9), 'led',
        ),
      );
    }

    case 'gpio_in': {
      const width = pickWidth(blk, 2, 6);
      const preferred = TANG_NANO_9K_BTN_POOL.map((p) => p.pin);
      const pins = pickFreePins(used, width, preferred);
      return pins.map((pkg, i) =>
        makePin(
          projectId, blk.id,
          `${idPrefix}_in_${i}`,
          `in[${i}]`,
          `Pin_${inst}_${i}`,
          pkg, 'in', 'left', Math.min(86, 52 + i * 9), 'gpio',
        ),
      );
    }

    case 'gpio_bidir': {
      const width = pickWidth(blk, 4, 8);
      const pins = pickFreePins(used, width, ['40', '41', '42', '48', '49', '51', '53', '54']);
      return pins.map((pkg, i) =>
        makePin(
          projectId, blk.id,
          `${idPrefix}_io_${i}`,
          `io[${i}]`,
          `Pin_${inst}_${i}`,
          pkg, 'inout', 'right', Math.min(86, 40 + i * 7), 'gpio',
        ),
      );
    }

    case 'spi_master': {
      // Standard safe header pins for Tang Nano 9K SPI (MOSI, MISO, SCLK, CS_N)
      const [mosi, miso, sclk, csn] = pickFreePins(used, 4, ['28', '29', '27', '26']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_mosi`, 'mosi', `Pin_${inst}_MOSI`, mosi, 'out', 'right', 56, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_miso`, 'miso', `Pin_${inst}_MISO`, miso, 'in', 'right', 64, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_sclk`, 'sclk', `Pin_${inst}_SCLK`, sclk, 'out', 'right', 72, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_cs_n`, 'cs_n', `Pin_${inst}_CS`, csn, 'out', 'right', 80, 'spi'),
      ];
    }

    case 'spi_slave': {
      const [sclk, mosi, miso, csn] = pickFreePins(used, 4, ['48', '49', '51', '53']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_sclk`, 'sclk', `Pin_${inst}_SCLK`, sclk, 'in', 'left', 56, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_mosi`, 'mosi', `Pin_${inst}_MOSI`, mosi, 'in', 'left', 64, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_miso`, 'miso', `Pin_${inst}_MISO`, miso, 'out', 'left', 72, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_cs_n`, 'cs_n', `Pin_${inst}_CS`, csn, 'in', 'left', 80, 'spi'),
      ];
    }

    case 'i2c_master': {
      const [scl, sda] = pickFreePins(used, 2, ['32', '33', '34', '35']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_scl`, 'scl', `Pin_${inst}_SCL`, scl, 'inout', 'left', 60, 'i2c'),
        makePin(projectId, blk.id, `${idPrefix}_sda`, 'sda', `Pin_${inst}_SDA`, sda, 'inout', 'left', 68, 'i2c'),
      ];
    }

    case 'i2c_slave': {
      const [scl, sda] = pickFreePins(used, 2, ['54', '55', '56', '57']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_scl`, 'scl', `Pin_${inst}_SCL`, scl, 'in', 'left', 62, 'i2c'),
        makePin(projectId, blk.id, `${idPrefix}_sda`, 'sda', `Pin_${inst}_SDA`, sda, 'inout', 'left', 70, 'i2c'),
      ];
    }

    case 'uart_aux': {
      const [tx, rx] = pickFreePins(used, 2, ['30', '31', '32', '33']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_tx`, 'tx', `Pin_${inst}_TX`, tx, 'out', 'right', 56, 'uart'),
        makePin(projectId, blk.id, `${idPrefix}_rx`, 'rx', `Pin_${inst}_RX`, rx, 'in', 'right', 64, 'uart'),
      ];
    }

    case 'i2s_audio': {
      const [bclk, lrclk, sdata] = pickFreePins(used, 3, ['40', '41', '42', '48']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_bclk`, 'bclk', `Pin_${inst}_BCLK`, bclk, 'out', 'right', 56, 'pwm'),
        makePin(projectId, blk.id, `${idPrefix}_lrclk`, 'lrclk', `Pin_${inst}_LRCLK`, lrclk, 'out', 'right', 64, 'pwm'),
        makePin(projectId, blk.id, `${idPrefix}_sdata`, 'sdata', `Pin_${inst}_SDAT`, sdata, 'out', 'right', 72, 'pwm'),
      ];
    }

    case 'spi_sdcard': {
      // Official Sipeed Tang Nano 9K onboard MicroSD (TF) slot pins from litex-boards
      const [clk, mosi, csn, miso] = ['36', '37', '38', '39'];
      return [
        makePin(projectId, blk.id, `${idPrefix}_clk`, 'clk', `Pin_${inst}_CLK`, clk, 'out', 'right', 54, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_mosi`, 'mosi', `Pin_${inst}_MOSI`, mosi, 'out', 'right', 62, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_cs_n`, 'cs_n', `Pin_${inst}_CS`, csn, 'out', 'right', 70, 'spi'),
        makePin(projectId, blk.id, `${idPrefix}_miso`, 'miso', `Pin_${inst}_MISO`, miso, 'in', 'right', 78, 'spi'),
      ];
    }

    case 'hdmi_video': {
      // Official Sipeed Tang Nano 9K onboard HDMI TMDS pairs from litex-boards
      return [
        makePin(projectId, blk.id, `${idPrefix}_clk_p`, 'clk_p', `Pin_${inst}_CKP`, '69', 'out', 'right', 30, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_clk_n`, 'clk_n', `Pin_${inst}_CKN`, '68', 'out', 'right', 38, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_d0_p`, 'data0_p', `Pin_${inst}_D0P`, '71', 'out', 'right', 46, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_d0_n`, 'data0_n', `Pin_${inst}_D0N`, '70', 'out', 'right', 54, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_d1_p`, 'data1_p', `Pin_${inst}_D1P`, '73', 'out', 'right', 62, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_d1_n`, 'data1_n', `Pin_${inst}_D1N`, '72', 'out', 'right', 70, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_d2_p`, 'data2_p', `Pin_${inst}_D2P`, '75', 'out', 'right', 78, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_d2_n`, 'data2_n', `Pin_${inst}_D2N`, '74', 'out', 'right', 86, 'gpio'),
      ];
    }

    case 'ws2812': {
      const [dout] = pickFreePins(used, 1, ['34', '35', '33']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_dout`, 'dout', `Pin_${inst}_DIN`, dout, 'out', 'right', 66, 'led'),
      ];
    }

    case 'rgb_led': {
      const [r, g, b] = pickFreePins(used, 3, ['33', '34', '35']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_r`, 'r', `Pin_${inst}_R`, r, 'out', 'right', 54, 'pwm'),
        makePin(projectId, blk.id, `${idPrefix}_g`, 'g', `Pin_${inst}_G`, g, 'out', 'right', 62, 'pwm'),
        makePin(projectId, blk.id, `${idPrefix}_b`, 'b', `Pin_${inst}_B`, b, 'out', 'right', 70, 'pwm'),
      ];
    }

    case 'encoder': {
      const [a, b] = pickFreePins(used, 2, ['40', '41', '42', '48']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_a`, 'a', `Pin_${inst}_A`, a, 'in', 'left', 62, 'gpio'),
        makePin(projectId, blk.id, `${idPrefix}_b`, 'b', `Pin_${inst}_B`, b, 'in', 'left', 70, 'gpio'),
      ];
    }

    case 'freq_meter': {
      const [sig] = pickFreePins(used, 1, ['40', '41', '42']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_sig`, 'sig_in', `Pin_${inst}_IN`, sig, 'in', 'left', 66, 'irq'),
      ];
    }

    case 'csr_event': {
      const [irqIn] = pickFreePins(used, 1, ['42', '48', '49']);
      return [
        makePin(projectId, blk.id, `${idPrefix}_irq_in`, 'irq_in', `Pin_${inst}_IRQ`, irqIn, 'in', 'left', 76, 'irq'),
      ];
    }

    case 'pmod_8': {
      const pins = pickFreePins(used, 8, ['48', '49', '51', '53', '54', '55', '56', '57']);
      return pins.map((pkg, i) =>
        makePin(
          projectId, blk.id,
          `${idPrefix}_p_${i}`,
          `pmod[${i}]`,
          `Pin_${inst}_${i}`,
          pkg, 'inout', 'right', Math.min(88, 34 + i * 7), 'gpio',
        ),
      );
    }

    case 'tang_nano_pin': {
      const req = extractPkgDigits(String(blk.properties['Package Pin'] ?? '25')) || '25';
      const dirRaw = String(blk.properties['Direction'] ?? 'inout').toLowerCase();
      const dir: PinMapping['direction'] = dirRaw === 'in' ? 'in' : dirRaw === 'out' ? 'out' : 'inout';
      return [
        makePin(projectId, blk.id, idPrefix, 'pad', inst, req, dir, dir === 'in' ? 'left' : 'right', 78, 'gpio'),
      ];
    }

    case 'led': {
      const preferred = extractPkgDigits(String(blk.properties['Package Pin'] ?? '14')) || '14';
      const [pkg] = used.has(preferred)
        ? pickFreePins(used, 1, TANG_NANO_9K_LED_POOL.map((p) => p.pin))
        : (used.add(preferred), [preferred]);
      return [
        makePin(projectId, blk.id, idPrefix, 'led_in', inst, pkg, 'out', 'right', 78, 'led'),
      ];
    }

    case 'button': {
      const preferred = extractPkgDigits(String(blk.properties['Package Pin'] ?? '4')) || '4';
      const [pkg] = used.has(preferred)
        ? pickFreePins(used, 1, TANG_NANO_9K_BTN_POOL.map((p) => p.pin))
        : (used.add(preferred), [preferred]);
      return [
        makePin(projectId, blk.id, idPrefix, 'btn_out', inst, pkg, 'in', 'left', 78, 'gpio'),
      ];
    }

    default:
      return [];
  }
}

/**
 * Ensures every existing block in a loaded project has its expected ports (e.g. cs_n on older spi_master)
 * and physical pin mappings (backfilling missing pins cleanly without overwriting user edits).
 */
export function reconcileBlocksAndPins(
  blocks: SchematicBlock[],
  existingPins: PinMapping[],
  projectId: number,
): { blocks: SchematicBlock[]; pinMappings: PinMapping[]; changed: boolean } {
  let changed = false;

  const nextBlocks = blocks.map((blk) => {
    if (blk.blockType === 'spi_master' && !blk.ports.some((p) => p.id === 'cs_n')) {
      changed = true;
      return {
        ...blk,
        height: Math.max(blk.height, 136),
        ports: [...blk.ports, { id: 'cs_n', name: 'cs_n', side: 'right' as const, kind: 'io' as const }],
      };
    }
    return blk;
  });

  const nextPins: PinMapping[] = [...existingPins];
  for (const blk of nextBlocks) {
    const blockPins = nextPins.filter((p) => p.blockId === blk.id);
    if (blockPins.length === 0) {
      const allocated = allocatePinsForBlock(blk, nextPins, projectId);
      if (allocated.length > 0) {
        nextPins.push(...allocated);
        changed = true;
      }
    } else if (blk.blockType === 'spi_master' && !blockPins.some((p) => p.signalName === 'cs_n')) {
      const used = getUsedPinNumbers(nextPins);
      const [csn] = pickFreePins(used, 1, ['26', '30', '31']);
      const inst = cleanLabelPrefix(blk.instanceName || 'spi');
      nextPins.push(
        makePin(projectId, blk.id, `pin_${blk.id}_cs_n`, 'cs_n', `Pin_${inst}_CS`, csn, 'out', 'right', 80, 'spi'),
      );
      changed = true;
    }
  }

  return { blocks: nextBlocks, pinMappings: nextPins, changed };
}
