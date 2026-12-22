import type {
  BlockType,
  PinMapping,
  ProjectPresetId,
  ProjectPresetInfo,
  SchematicBlock,
  SchematicNet,
} from '../types/soc.ts';
import { BLOCK_CATALOG, createDefaultPresetCanvas } from './defaultProject.ts';
import { allocatePinsForBlock } from './pinAllocation.ts';

export const PROJECT_PRESETS: ReadonlyArray<ProjectPresetInfo> = [
  {
    id: 'picorv32',
    label: 'PicoRV32 Starter (Balanced)',
    shortLabel: 'PicoRV32 Starter',
    cpu: 'picorv32',
    sysClkHz: 27_000_000,
    description: 'Recommended default SoC with UART, Timer, PWM, LED GPIO, and Custom CSR.',
    highlights: ['picorv32', 'uart', 'timer', 'pwm', 'gpio_out', 'csr_storage'],
    suggestedSlug: 'litex_tang_nano9k_picorv',
  },
  {
    id: 'vexriscv',
    label: 'VexRiscv Performance (40 MHz)',
    shortLabel: 'VexRiscv 40MHz',
    cpu: 'vexriscv',
    sysClkHz: 40_000_000,
    description: 'Pipelined 40 MHz RISC-V core with standard UART, Timer, PWM, LEDs, and CSR.',
    highlights: ['vexriscv', 'uart', 'timer', 'pwm', 'gpio_out', 'csr_storage'],
    suggestedSlug: 'litex_tang_nano9k_vexriscv',
  },
  {
    id: 'hdmi_console',
    label: 'HDMI Video + MicroSD Console',
    shortLabel: 'HDMI + SDCard',
    cpu: 'femtorv',
    sysClkHz: 27_000_000,
    description: 'Compact FemtoRV core leaving LUT headroom for onboard HDMI TX and TF card slot.',
    highlights: ['femtorv', 'hdmi_video', 'spi_sdcard', 'spi_flash_xip', 'identifier', 'dna_id'],
    suggestedSlug: 'litex_tang9k_hdmi_console',
  },
  {
    id: 'maker_sensors',
    label: 'Sensor & Display Hub',
    shortLabel: 'Sensors + RGB',
    cpu: 'picorv32',
    sysClkHz: 27_000_000,
    description: 'I2C/SPI sensor bus paired with WS2812 NeoPixel, RGB PWM LED, buzzer, buttons, and LEDs.',
    highlights: ['i2c_master', 'spi_master', 'ws2812', 'rgb_led', 'buzzer', 'gpio_in'],
    suggestedSlug: 'litex_tang9k_sensor_hub',
  },
  {
    id: 'robotics_motion',
    label: 'Robotics & Motion Control',
    shortLabel: 'Robotics Motion',
    cpu: 'picorv32',
    sysClkHz: 27_000_000,
    description: 'Servo & PWM actuation, quadrature encoder, frequency meter, bidirectional GPIO, watchdog & IRQ.',
    highlights: ['servo', 'encoder', 'freq_meter', 'gpio_bidir', 'watchdog', 'csr_event'],
    suggestedSlug: 'litex_tang9k_robotics',
  },
  {
    id: 'audio_comms',
    label: 'Audio & Multi-MCU Bridge',
    shortLabel: 'Audio + Comms',
    cpu: 'picorv32',
    sysClkHz: 27_000_000,
    description: 'Stereo I2S audio TX with Aux UART, SPI Slave, I2C Slave, and status telemetry CSR.',
    highlights: ['i2s_audio', 'uart_aux', 'spi_slave', 'i2c_slave', 'csr_status'],
    suggestedSlug: 'litex_tang9k_audio_bridge',
  },
  {
    id: 'ultra_compact_serv',
    label: 'Ultra-Compact SERV + Debug',
    shortLabel: 'SERV + Debug',
    cpu: 'serv',
    sysClkHz: 27_000_000,
    description: 'Minimal bit-serial SERV CPU with JTAGBone, UARTBone, Wishbone bus, PMOD-8, and spare pin.',
    highlights: ['serv', 'wishbone_bus', 'jtagbone', 'uart_bridge', 'pmod_8', 'tang_nano_pin'],
    suggestedSlug: 'litex_tang9k_serv_debug',
  },
  {
    id: 'full_lab_vexriscv',
    label: 'Full Lab Workstation (PSRAM)',
    shortLabel: 'Full Lab PSRAM',
    cpu: 'vexriscv',
    sysClkHz: 40_000_000,
    description: 'High-capacity VexRiscv workstation combining PSRAM, XIP Flash, SDCard, I2C/SPI, PWM, and JTAGBone.',
    highlights: ['vexriscv', 'hyperram', 'spi_flash_xip', 'spi_sdcard', 'i2c_master', 'jtagbone'],
    suggestedSlug: 'litex_tang9k_full_lab',
  },
];

export function isValidPresetId(value: unknown): value is ProjectPresetId {
  return (
    typeof value === 'string' &&
    PROJECT_PRESETS.some((p) => p.id === value)
  );
}

export function getPresetInfo(presetId: ProjectPresetId): ProjectPresetInfo {
  return PROJECT_PRESETS.find((p) => p.id === presetId) ?? PROJECT_PRESETS[0];
}

export function inferPresetFromBlocks(blocks: SchematicBlock[]): ProjectPresetId {
  if (blocks.some((b) => b.blockType === 'hdmi_video')) return 'hdmi_console';
  if (blocks.some((b) => b.blockType === 'hyperram')) return 'full_lab_vexriscv';
  if (blocks.some((b) => b.blockType === 'serv')) return 'ultra_compact_serv';
  if (blocks.some((b) => b.blockType === 'i2s_audio')) return 'audio_comms';
  if (blocks.some((b) => b.blockType === 'encoder' || b.blockType === 'servo')) return 'robotics_motion';
  if (blocks.some((b) => b.blockType === 'ws2812' || b.blockType === 'rgb_led')) return 'maker_sensors';
  if (blocks.some((b) => b.blockType === 'vexriscv')) return 'vexriscv';
  return 'picorv32';
}

interface BlockSpec {
  id: string;
  blockType: BlockType;
  x: number;
  y: number;
  instanceName?: string;
  propertyOverrides?: Record<string, string | number | boolean>;
  /** Fixed pin priority: smaller number gets pins allocated first (avoids conflicts with onboard fixed pins). */
  pinOrder?: number;
  /** Whether to auto-wire Wishbone master/slave to bus_wishbone crossbar. */
  wireWishbone?: boolean;
  /** Whether to auto-wire irq port to blk_cpu interrupts port. */
  wireIrq?: boolean;
}

function makeCatalogBlock(projectId: number, spec: BlockSpec): SchematicBlock {
  const tpl = BLOCK_CATALOG.find((c) => c.blockType === spec.blockType);
  if (!tpl) {
    throw new Error(`Unknown blockType in preset: ${spec.blockType}`);
  }
  const instanceName = spec.instanceName ?? String(tpl.defaultProperties['Instance Name'] ?? tpl.defaultInstancePrefix);
  const properties: Record<string, string | number | boolean> = {
    ...tpl.defaultProperties,
    'Instance Name': instanceName,
    ...(spec.propertyOverrides ?? {}),
  };
  return {
    id: spec.id,
    projectId,
    blockType: tpl.blockType,
    category: tpl.category,
    headerColor: tpl.headerColor,
    title: tpl.label,
    instanceName,
    subtitle: tpl.subtitle,
    badgeText: tpl.badgeText,
    bodyLines: tpl.bodyLines ? [...tpl.bodyLines] : undefined,
    x: spec.x,
    y: spec.y,
    width: tpl.defaultWidth,
    height: tpl.defaultHeight,
    properties,
    ports: tpl.defaultPorts.map((p) => ({ ...p })),
  };
}

function buildPresetFromSpecs(
  projectId: number,
  specs: BlockSpec[],
): {
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
} {
  const blocks = specs.map((s) => makeCatalogBlock(projectId, s));
  const blockById = new Map(blocks.map((b) => [b.id, b]));
  const cpuBlock = blocks.find(
    (b) =>
      b.blockType === 'picorv32' ||
      b.blockType === 'vexriscv' ||
      b.blockType === 'serv' ||
      b.blockType === 'femtorv',
  );

  const nets: SchematicNet[] = [];
  for (const spec of specs) {
    if (spec.wireWishbone === false) continue;
    const blk = blockById.get(spec.id);
    if (!blk) continue;
    const wbMaster = blk.ports.find((p) => p.kind === 'wishbone_master');
    const wbSlave = blk.ports.find((p) => p.kind === 'wishbone_slave');
    if (wbMaster && (blk.blockType === 'picorv32' || blk.blockType === 'vexriscv' || blk.blockType === 'serv' || blk.blockType === 'femtorv' || blk.blockType === 'jtagbone' || blk.blockType === 'uart_bridge')) {
      nets.push({
        id: `net_wb_${blk.id}_m`,
        projectId,
        name: `wb_${blk.instanceName}`,
        netType: 'wishbone',
        fromBlockId: blk.id,
        fromPortId: wbMaster.id,
        toBlockId: 'bus_wishbone',
        toPortId: 'crossbar',
      });
    } else if (wbSlave && blk.blockType !== 'wishbone_bus') {
      nets.push({
        id: `net_wb_${blk.id}`,
        projectId,
        name: `wb_${blk.instanceName}`,
        netType: 'wishbone',
        fromBlockId: 'bus_wishbone',
        fromPortId: 'crossbar',
        toBlockId: blk.id,
        toPortId: wbSlave.id,
      });
    }
    if (spec.wireIrq !== false && cpuBlock && blk.id !== cpuBlock.id) {
      const irqPort = blk.ports.find((p) => p.kind === 'irq');
      if (irqPort) {
        nets.push({
          id: `net_irq_${blk.id}`,
          projectId,
          name: `irq_${blk.instanceName}`,
          netType: 'irq',
          fromBlockId: blk.id,
          fromPortId: irqPort.id,
          toBlockId: cpuBlock.id,
          toPortId: 'interrupts',
        });
      }
    }
  }

  // Allocate fixed-pin onboard blocks first so generic header pins never steal onboard pins
  const orderedSpecs = [...specs].sort((a, b) => (a.pinOrder ?? 50) - (b.pinOrder ?? 50));
  const pinMappings: PinMapping[] = [];
  for (const spec of orderedSpecs) {
    const blk = blockById.get(spec.id);
    if (!blk) continue;
    const allocated = allocatePinsForBlock(blk, pinMappings, projectId);
    if (allocated.length > 0) {
      pinMappings.push(...allocated);
    }
  }

  return { blocks, nets, pinMappings };
}

export function createPresetCanvas(
  projectId: number,
  presetId: ProjectPresetId = 'picorv32',
): {
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
} {
  if (presetId === 'picorv32' || presetId === 'vexriscv') {
    return createDefaultPresetCanvas(projectId, presetId);
  }

  switch (presetId) {
    case 'hdmi_console':
      return buildPresetFromSpecs(projectId, [
        { id: 'blk_crg', blockType: 'crg_pll', x: 80, y: 80, wireWishbone: false, wireIrq: false },
        { id: 'blk_cpu', blockType: 'femtorv', x: 272, y: 80 },
        { id: 'blk_rom', blockType: 'integrated_rom', x: 480, y: 80 },
        { id: 'blk_sram', blockType: 'integrated_sram', x: 672, y: 80 },
        { id: 'blk_flash', blockType: 'spi_flash_xip', x: 864, y: 80 },
        { id: 'blk_uart', blockType: 'uart', x: 80, y: 336, pinOrder: 1 },
        { id: 'blk_hdmi', blockType: 'hdmi_video', x: 256, y: 336, pinOrder: 2 },
        { id: 'blk_sd', blockType: 'spi_sdcard', x: 464, y: 336, pinOrder: 3 },
        { id: 'blk_timer', blockType: 'timer', x: 672, y: 336 },
        { id: 'blk_gpio', blockType: 'gpio_out', x: 848, y: 336, pinOrder: 4 },
        { id: 'blk_ident', blockType: 'identifier', x: 80, y: 528, propertyOverrides: { 'ID String': 'Tang9K HDMI Console' } },
        { id: 'blk_dna', blockType: 'dna_id', x: 288, y: 528, propertyOverrides: { 'Magic Value': '0x48444D49' } },
      ]);

    case 'maker_sensors':
      return buildPresetFromSpecs(projectId, [
        { id: 'blk_crg', blockType: 'crg_pll', x: 80, y: 80, wireWishbone: false, wireIrq: false },
        { id: 'blk_cpu', blockType: 'picorv32', x: 272, y: 80 },
        { id: 'blk_rom', blockType: 'integrated_rom', x: 480, y: 80 },
        { id: 'blk_sram', blockType: 'integrated_sram', x: 672, y: 80 },
        { id: 'blk_uart', blockType: 'uart', x: 80, y: 336, pinOrder: 1 },
        { id: 'blk_timer', blockType: 'timer', x: 248, y: 336 },
        { id: 'blk_i2c', blockType: 'i2c_master', x: 416, y: 336, pinOrder: 10 },
        { id: 'blk_spi', blockType: 'spi_master', x: 592, y: 336, pinOrder: 11 },
        { id: 'blk_ws2812', blockType: 'ws2812', x: 768, y: 336, pinOrder: 12 },
        { id: 'blk_rgb', blockType: 'rgb_led', x: 80, y: 512, pinOrder: 13 },
        { id: 'blk_buzzer', blockType: 'buzzer', x: 256, y: 512, pinOrder: 14 },
        { id: 'blk_gpio', blockType: 'gpio_out', x: 432, y: 512, pinOrder: 2 },
        { id: 'blk_btn_in', blockType: 'gpio_in', x: 608, y: 512, propertyOverrides: { 'Width (Bits)': 1 }, pinOrder: 3 },
        { id: 'blk_led', blockType: 'led', x: 784, y: 512, propertyOverrides: { 'Package Pin': '15' }, pinOrder: 4, wireWishbone: false, wireIrq: false },
        { id: 'blk_btn', blockType: 'button', x: 944, y: 512, propertyOverrides: { 'Package Pin': '4' }, pinOrder: 5, wireWishbone: false, wireIrq: false },
      ]);

    case 'robotics_motion':
      return buildPresetFromSpecs(projectId, [
        { id: 'blk_crg', blockType: 'crg_pll', x: 80, y: 80, wireWishbone: false, wireIrq: false },
        { id: 'blk_cpu', blockType: 'picorv32', x: 272, y: 80 },
        { id: 'blk_rom', blockType: 'integrated_rom', x: 480, y: 80 },
        { id: 'blk_sram', blockType: 'integrated_sram', x: 672, y: 80 },
        { id: 'blk_wdt', blockType: 'watchdog', x: 864, y: 80 },
        { id: 'blk_uart', blockType: 'uart', x: 80, y: 336, pinOrder: 1 },
        { id: 'blk_timer', blockType: 'timer', x: 248, y: 336 },
        { id: 'blk_pwm', blockType: 'pwm', x: 416, y: 336, pinOrder: 10 },
        { id: 'blk_servo', blockType: 'servo', x: 592, y: 336, pinOrder: 11 },
        { id: 'blk_enc', blockType: 'encoder', x: 768, y: 336, pinOrder: 12 },
        { id: 'blk_freq', blockType: 'freq_meter', x: 80, y: 512, pinOrder: 13 },
        { id: 'blk_bio', blockType: 'gpio_bidir', x: 272, y: 512, pinOrder: 14 },
        { id: 'blk_ev', blockType: 'csr_event', x: 464, y: 512, pinOrder: 15 },
        { id: 'blk_gpio', blockType: 'gpio_out', x: 672, y: 512, pinOrder: 2 },
      ]);

    case 'audio_comms':
      return buildPresetFromSpecs(projectId, [
        { id: 'blk_crg', blockType: 'crg_pll', x: 80, y: 80, wireWishbone: false, wireIrq: false },
        { id: 'blk_cpu', blockType: 'picorv32', x: 272, y: 80 },
        { id: 'blk_rom', blockType: 'integrated_rom', x: 480, y: 80 },
        { id: 'blk_sram', blockType: 'integrated_sram', x: 672, y: 80 },
        { id: 'blk_uart', blockType: 'uart', x: 80, y: 336, pinOrder: 1 },
        { id: 'blk_timer', blockType: 'timer', x: 248, y: 336 },
        { id: 'blk_i2s', blockType: 'i2s_audio', x: 416, y: 336, pinOrder: 10 },
        { id: 'blk_uaux', blockType: 'uart_aux', x: 608, y: 336, pinOrder: 11 },
        { id: 'blk_spis', blockType: 'spi_slave', x: 80, y: 512, pinOrder: 12 },
        { id: 'blk_i2cs', blockType: 'i2c_slave', x: 272, y: 512, pinOrder: 13 },
        { id: 'blk_stat', blockType: 'csr_status', x: 464, y: 512 },
        { id: 'blk_gpio', blockType: 'gpio_out', x: 672, y: 512, pinOrder: 2 },
      ]);

    case 'ultra_compact_serv':
      return buildPresetFromSpecs(projectId, [
        { id: 'blk_crg', blockType: 'crg_pll', x: 80, y: 80, wireWishbone: false, wireIrq: false },
        { id: 'blk_cpu', blockType: 'serv', x: 272, y: 80 },
        { id: 'blk_wb', blockType: 'wishbone_bus', x: 480, y: 96, wireWishbone: false, wireIrq: false },
        { id: 'blk_rom', blockType: 'integrated_rom', x: 688, y: 80 },
        { id: 'blk_sram', blockType: 'integrated_sram', x: 880, y: 80 },
        { id: 'blk_uart', blockType: 'uart', x: 80, y: 336, pinOrder: 1 },
        { id: 'blk_timer', blockType: 'timer', x: 248, y: 336 },
        { id: 'blk_jtag', blockType: 'jtagbone', x: 416, y: 336 },
        { id: 'blk_ubridge', blockType: 'uart_bridge', x: 608, y: 336, pinOrder: 10 },
        { id: 'blk_gpio', blockType: 'gpio_out', x: 800, y: 336, pinOrder: 2 },
        { id: 'blk_pmod', blockType: 'pmod_8', x: 80, y: 512, pinOrder: 11 },
        { id: 'blk_pin', blockType: 'tang_nano_pin', x: 288, y: 512, propertyOverrides: { 'Package Pin': '25' }, pinOrder: 3, wireWishbone: false, wireIrq: false },
      ]);

    case 'full_lab_vexriscv':
      return buildPresetFromSpecs(projectId, [
        { id: 'blk_crg', blockType: 'crg_pll', x: 80, y: 80, propertyOverrides: { 'Sys Clock (MHz)': 40 }, wireWishbone: false, wireIrq: false },
        { id: 'blk_cpu', blockType: 'vexriscv', x: 272, y: 80 },
        { id: 'blk_rom', blockType: 'integrated_rom', x: 480, y: 80 },
        { id: 'blk_sram', blockType: 'integrated_sram', x: 672, y: 80 },
        { id: 'blk_psram', blockType: 'hyperram', x: 864, y: 80 },
        { id: 'blk_flash', blockType: 'spi_flash_xip', x: 1056, y: 80 },
        { id: 'blk_uart', blockType: 'uart', x: 80, y: 336, pinOrder: 1 },
        { id: 'blk_timer', blockType: 'timer', x: 248, y: 336 },
        { id: 'blk_pwm', blockType: 'pwm', x: 416, y: 336, pinOrder: 10 },
        { id: 'blk_sd', blockType: 'spi_sdcard', x: 592, y: 336, pinOrder: 2 },
        { id: 'blk_spi', blockType: 'spi_master', x: 784, y: 336, pinOrder: 11 },
        { id: 'blk_i2c', blockType: 'i2c_master', x: 960, y: 336, pinOrder: 12 },
        { id: 'blk_gpio', blockType: 'gpio_out', x: 80, y: 512, pinOrder: 3 },
        { id: 'blk_in', blockType: 'gpio_in', x: 256, y: 512, pinOrder: 4 },
        { id: 'blk_jtag', blockType: 'jtagbone', x: 432, y: 512 },
        { id: 'blk_ident', blockType: 'identifier', x: 624, y: 512, propertyOverrides: { 'ID String': 'Tang9K Full Lab' } },
        { id: 'blk_csr', blockType: 'csr_storage', x: 816, y: 512 },
        { id: 'blk_stat', blockType: 'csr_status', x: 1024, y: 512 },
      ]);
  }
}
