import type {
  LibraryCatalogItem,
  PinMapping,
  SchematicBlock,
  SchematicNet,
} from '../types/soc.ts';

export const TARGET_BOARDS = [
  {
    id: 'tang_nano_9k',
    label: 'Sipeed Tang Nano 9K (GW1NR-9C)',
    shortLabel: 'GW1NR-9C (Tang Nano 9K)',
    fpga: 'GW1NR-LV9QN88PC6/I5',
    oscHz: 27_000_000,
    totalFlashBytes: 1_966_080,
    totalSramBytes: 270_336,
  },
  {
    id: 'tang_nano_9k_xip',
    label: 'Sipeed Tang Nano 9K (SPI XIP Boot)',
    shortLabel: 'GW1NR-9C (SPI XIP)',
    fpga: 'GW1NR-LV9QN88PC6/I5',
    oscHz: 27_000_000,
    totalFlashBytes: 4_194_304,
    totalSramBytes: 270_336,
  },
] as const;

/** Real Sipeed Tang Nano 9K onboard active-low LED pins (10,11,13,14,15,16) + spare header GPIOs (26,27) */
export const TANG_NANO_9K_LED_POOL: ReadonlyArray<{ pin: string; ioStandard: 'LVCMOS18' | 'LVCMOS33' }> = [
  { pin: '10', ioStandard: 'LVCMOS18' },
  { pin: '11', ioStandard: 'LVCMOS18' },
  { pin: '13', ioStandard: 'LVCMOS18' },
  { pin: '14', ioStandard: 'LVCMOS18' },
  { pin: '15', ioStandard: 'LVCMOS18' },
  { pin: '16', ioStandard: 'LVCMOS18' },
  { pin: '26', ioStandard: 'LVCMOS33' },
  { pin: '27', ioStandard: 'LVCMOS33' },
];

/** Real Sipeed Tang Nano 9K onboard button pins (S1=3, S2=4) + spare header GPIOs */
export const TANG_NANO_9K_BTN_POOL: ReadonlyArray<{ pin: string; ioStandard: 'LVCMOS18' | 'LVCMOS33' }> = [
  { pin: '3', ioStandard: 'LVCMOS18' },
  { pin: '4', ioStandard: 'LVCMOS18' },
  { pin: '28', ioStandard: 'LVCMOS33' },
  { pin: '29', ioStandard: 'LVCMOS33' },
  { pin: '30', ioStandard: 'LVCMOS33' },
  { pin: '31', ioStandard: 'LVCMOS33' },
];

export function parseSizeBytes(raw: string | number | boolean | undefined, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const str = String(raw ?? '').trim();
  if (!str) return fallback;
  if (/^0x[0-9a-fA-F]+$/.test(str)) {
    const parsed = parseInt(str, 16);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
  const m = /^([0-9]+(?:\.[0-9]+)?)\s*(kb|k|mb|m|b|bytes?)?/i.exec(str);
  if (!m) return fallback;
  const num = parseFloat(m[1]);
  const unit = (m[2] ?? 'b').toLowerCase();
  if (!Number.isFinite(num) || num <= 0) return fallback;
  if (unit.startsWith('m')) return Math.round(num * 1024 * 1024);
  if (unit.startsWith('k')) return Math.round(num * 1024);
  return Math.round(num);
}

export function formatBytesShort(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    const kb = bytes / 1024;
    return `${Number.isInteger(kb) ? kb : kb.toFixed(1)} KB`;
  }
  return `${bytes} B`;
}

export const BLOCK_LIBRARY_CATEGORIES: {
  id: 'core' | 'memory' | 'peripheral' | 'custom_csr' | 'io';
  label: string;
}[] = [
  { id: 'core', label: 'Core / SoC' },
  { id: 'memory', label: 'Memory' },
  { id: 'peripheral', label: 'Peripherals (CSR)' },
  { id: 'custom_csr', label: 'Custom CSR' },
  { id: 'io', label: 'I/O / Board' },
];

export const BLOCK_CATALOG: LibraryCatalogItem[] = [
  // Core / SoC
  {
    blockType: 'picorv32',
    category: 'core',
    headerColor: 'blue',
    label: 'PicoRV32 CPU',
    defaultInstancePrefix: 'cpu_picorv32',
    description: 'Size-optimized RV32IMC soft RISC-V processor for Gowin GW1NR-9C.',
    subtitle: 'cpu_type="picorv32"',
    badgeText: '32-bit RISC-V',
    defaultWidth: 168,
    defaultHeight: 144,
    defaultProperties: {
      'Instance Name': 'cpu_picorv32',
      'CPU Variant': 'standard',
      'Base Address': '0x00000000',
      'Reset Vector': '0x00000000',
      'IRQ Mask': '0xFFFFFFFF',
      'Barrel Shifter': true,
    },
    defaultPorts: [
      { id: 'wb_master', name: 'wb_master', side: 'right', kind: 'wishbone_master' },
      { id: 'interrupts', name: 'interrupts[31:0]', side: 'right', kind: 'irq' },
    ],
  },
  {
    blockType: 'vexriscv',
    category: 'core',
    headerColor: 'blue',
    label: 'VexRiscv CPU',
    defaultInstancePrefix: 'cpu_vexriscv',
    description: 'Pipelined 32-bit RISC-V CPU core configurable for LiteX SoCs.',
    subtitle: 'cpu_type="vexriscv"',
    badgeText: '32-bit RISC-V',
    defaultWidth: 168,
    defaultHeight: 144,
    defaultProperties: {
      'Instance Name': 'cpu_vexriscv',
      'CPU Variant': 'lite',
      'Base Address': '0x00000000',
      'Reset Vector': '0x00000000',
      'Hardware Mul/Div': true,
    },
    defaultPorts: [
      { id: 'wb_master', name: 'wb_master', side: 'right', kind: 'wishbone_master' },
      { id: 'interrupts', name: 'interrupts[31:0]', side: 'right', kind: 'irq' },
    ],
  },
  {
    blockType: 'crg_pll',
    category: 'core',
    headerColor: 'yellow',
    label: 'CRG / GowinPLL',
    defaultInstancePrefix: 'crg_gowin',
    description: '27 MHz crystal oscillator input with Gowin rPLL clock synthesis.',
    defaultWidth: 152,
    defaultHeight: 124,
    defaultProperties: {
      'Instance Name': 'crg_gowin',
      'Input Osc (MHz)': 27,
      'Sys Clock (MHz)': 27,
      'Reset Active': 'Low (btn_s1)',
      'PLL Lock Wait': true,
    },
    defaultPorts: [
      { id: 'osc_27m', name: 'osc_27m', side: 'left', kind: 'clock' },
      { id: 'sys_clk', name: 'sys_clk', side: 'right', kind: 'clock' },
      { id: 'sys_rst', name: 'sys_rst', side: 'right', kind: 'reset' },
      { id: 'locked', name: 'locked', side: 'right', kind: 'signal' },
    ],
  },
  {
    blockType: 'wishbone_bus',
    category: 'core',
    headerColor: 'blue',
    label: 'Wishbone Bus',
    defaultInstancePrefix: 'wb_interconnect',
    description: '32-bit LiteX Wishbone crossbar interconnect.',
    defaultWidth: 168,
    defaultHeight: 84,
    defaultProperties: {
      'Instance Name': 'wb_interconnect',
      'Data Width': 32,
      'Address Width': 30,
      'Arbiter': 'Round-Robin',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'wb_master', name: 'wb_master', side: 'right', kind: 'wishbone_master' },
    ],
  },

  // Memory
  {
    blockType: 'integrated_rom',
    category: 'memory',
    headerColor: 'purple',
    label: 'Integrated ROM',
    defaultInstancePrefix: 'rom_bram',
    description: 'On-chip Gowin BSRAM boot ROM for LiteX BIOS.',
    bodyLines: ['ROM: 32 KB (BRAM)', 'Base: 0x00000000'],
    defaultWidth: 162,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'rom_bram',
      'Base Address': '0x00000000',
      'Size (Bytes)': 32768,
      'Memory Type': 'BSRAM',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'bottom', kind: 'wishbone_slave' },
    ],
  },
  {
    blockType: 'integrated_sram',
    category: 'memory',
    headerColor: 'purple',
    label: 'Integrated SRAM',
    defaultInstancePrefix: 'sram_bram',
    description: 'On-chip Gowin BSRAM main working RAM.',
    bodyLines: ['SRAM: 16 KB (BRAM)', 'Base: 0x10000000'],
    defaultWidth: 162,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'sram_bram',
      'Base Address': '0x10000000',
      'Size (Bytes)': 16384,
      'Memory Type': 'BSRAM',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'bottom', kind: 'wishbone_slave' },
    ],
  },
  {
    blockType: 'spi_flash_xip',
    category: 'memory',
    headerColor: 'purple',
    label: 'SPI Flash XIP',
    defaultInstancePrefix: 'spiflash_xip',
    description: 'Execute-in-Place controller for Tang Nano 9K 32 Mbit SPI NOR Flash.',
    bodyLines: ['SPI Flash: 4 MB (XIP)', 'Base: 0x20000000'],
    defaultWidth: 162,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'spiflash_xip',
      'Base Address': '0x20000000',
      'Flash Size': '4 MB',
      'Clock Div': 2,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'bottom', kind: 'wishbone_slave' },
    ],
  },
  {
    blockType: 'hyperram',
    category: 'memory',
    headerColor: 'purple',
    label: 'HyperRAM / PSRAM',
    defaultInstancePrefix: 'hyperram_0',
    description: 'GW1NR-9C internal 64 Mbit PSRAM / HyperRAM interface.',
    bodyLines: ['PSRAM: 8 MB', 'Base: 0x40000000'],
    defaultWidth: 162,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'hyperram_0',
      'Base Address': '0x40000000',
      'Capacity': '8 MB (64 Mbit)',
      'Latency': '6 cycles',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'bottom', kind: 'wishbone_slave' },
    ],
  },

  // Peripherals
  {
    blockType: 'uart',
    category: 'peripheral',
    headerColor: 'green',
    label: 'UART',
    defaultInstancePrefix: 'uart',
    description: 'LiteX serial UART bridge to onboard BL702 USB-UART.',
    defaultWidth: 136,
    defaultHeight: 146,
    defaultProperties: {
      'Instance Name': 'UART_1',
      'Base Address': '0xF0001000',
      'Baud Rate': 115200,
      'FIFO Depth': '16 bytes',
      'Interrupt Line': 'IRQ 0',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'irq', name: 'irq[0]', side: 'right', kind: 'irq' },
      { id: 'tx', name: 'tx', side: 'right', kind: 'io', pinRef: 'Pin_UART_TX' },
      { id: 'rx', name: 'rx', side: 'right', kind: 'io', pinRef: 'Pin_UART_RX' },
    ],
  },
  {
    blockType: 'timer',
    category: 'peripheral',
    headerColor: 'green',
    label: 'Timer',
    defaultInstancePrefix: 'Timer',
    description: '32-bit reloadable system tick timer with interrupt.',
    defaultWidth: 136,
    defaultHeight: 110,
    defaultProperties: {
      'Instance Name': 'Timer0',
      'Base Address': '0xF0002000',
      'Width': '32-bit',
      'Interrupt Line': 'IRQ 1',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'irq', name: 'irq[1]', side: 'right', kind: 'irq' },
    ],
  },
  {
    blockType: 'pwm',
    category: 'peripheral',
    headerColor: 'green',
    label: 'PWM',
    defaultInstancePrefix: 'PWM',
    description: 'Pulse-Width Modulation output controller.',
    defaultWidth: 136,
    defaultHeight: 110,
    defaultProperties: {
      'Instance Name': 'PWM_0',
      'Base Address': '0xF0003000',
      'Period Width': '16-bit',
      'Default Duty': '50%',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'pwm_out', name: 'pwm_out', side: 'right', kind: 'io', pinRef: 'Pin_PWM_0' },
    ],
  },
  {
    blockType: 'gpio_out',
    category: 'peripheral',
    headerColor: 'green',
    label: 'GPIOOut',
    defaultInstancePrefix: 'LED_GPIO',
    description: 'CSR-mapped general purpose digital output bank.',
    defaultWidth: 142,
    defaultHeight: 110,
    defaultProperties: {
      'Instance Name': 'LED_GPIO',
      'Base Address': '0xF0004000',
      'Width (Bits)': 3,
      'Active Polarity': 'Active-Low',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'out', name: 'out[2:0]', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'gpio_in',
    category: 'peripheral',
    headerColor: 'green',
    label: 'GPIOIn',
    defaultInstancePrefix: 'BTN_GPIO',
    description: 'CSR-mapped digital input bank with optional edge IRQ.',
    defaultWidth: 138,
    defaultHeight: 110,
    defaultProperties: {
      'Instance Name': 'BTN_GPIO',
      'Base Address': '0xF0004800',
      'Width (Bits)': 2,
      'Pull Mode': 'UP',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'in', name: 'in[1:0]', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'spi_master',
    category: 'peripheral',
    headerColor: 'green',
    label: 'SPIMaster',
    defaultInstancePrefix: 'spi_master',
    description: 'Wishbone SPI master peripheral for external sensors/SD card.',
    defaultWidth: 144,
    defaultHeight: 122,
    defaultProperties: {
      'Instance Name': 'spi_master_0',
      'Base Address': '0xF0005000',
      'Data Width': 8,
      'Max Clock (MHz)': 13.5,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'mosi', name: 'mosi', side: 'right', kind: 'io' },
      { id: 'miso', name: 'miso', side: 'right', kind: 'io' },
      { id: 'clk', name: 'sclk', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'i2c_master',
    category: 'peripheral',
    headerColor: 'green',
    label: 'I2CMaster',
    defaultInstancePrefix: 'i2c_master',
    description: 'Bit-banged or hardware I2C master CSR controller.',
    defaultWidth: 144,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'i2c_master_0',
      'Base Address': '0xF0005800',
      'Bus Speed': '400 kHz',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'scl', name: 'scl', side: 'right', kind: 'io' },
      { id: 'sda', name: 'sda', side: 'right', kind: 'io' },
    ],
  },

  // Custom CSR
  {
    blockType: 'csr_storage',
    category: 'custom_csr',
    headerColor: 'yellow',
    label: 'CSRStorage',
    defaultInstancePrefix: 'csr_ctrl',
    description: 'Writable 32-bit control register exposed to PicoRV32 CSR bus.',
    defaultWidth: 176,
    defaultHeight: 116,
    defaultProperties: {
      'Instance Name': 'Control_Status_Regs',
      'Base Address': '0xF0006000',
      'Register Width': 32,
      'Reset Value': '0x00000000',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'ctrl_reg', name: 'ctrl_reg_0 [0x00]', side: 'right', kind: 'csr' },
      { id: 'status_reg', name: 'status_reg_0 [0x04]', side: 'right', kind: 'csr' },
    ],
  },
  {
    blockType: 'csr_status',
    category: 'custom_csr',
    headerColor: 'yellow',
    label: 'CSRStatus',
    defaultInstancePrefix: 'csr_status',
    description: 'Read-only 32-bit hardware telemetry register.',
    defaultWidth: 164,
    defaultHeight: 102,
    defaultProperties: {
      'Instance Name': 'hw_status_0',
      'Base Address': '0xF0006400',
      'Register Width': 32,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'status', name: 'status_in[31:0]', side: 'right', kind: 'csr' },
    ],
  },

  // I/O / Board
  {
    blockType: 'tang_nano_pin',
    category: 'io',
    headerColor: 'orange',
    label: 'Tang Nano Pin',
    defaultInstancePrefix: 'io_pin',
    description: 'Constraint-mapped Gowin physical I/O pad (.cst).',
    defaultWidth: 144,
    defaultHeight: 92,
    defaultProperties: {
      'Instance Name': 'io_pin_0',
      'Package Pin': '25',
      'IO Standard': 'LVCMOS33',
      'Direction': 'inout',
    },
    defaultPorts: [
      { id: 'pad', name: 'pad', side: 'left', kind: 'io' },
    ],
  },
  {
    blockType: 'led',
    category: 'io',
    headerColor: 'orange',
    label: 'LED',
    defaultInstancePrefix: 'user_led',
    description: 'Onboard active-low Tang Nano 9K LED (Pins 10, 11, 13, 14, 15, 16).',
    defaultWidth: 136,
    defaultHeight: 92,
    defaultProperties: {
      'Instance Name': 'user_led_0',
      'Package Pin': '14',
      'IO Standard': 'LVCMOS18',
      'Active Low': true,
    },
    defaultPorts: [
      { id: 'led_in', name: 'led_in', side: 'left', kind: 'io' },
    ],
  },
  {
    blockType: 'button',
    category: 'io',
    headerColor: 'orange',
    label: 'Button',
    defaultInstancePrefix: 'user_btn',
    description: 'Onboard tactile button S1 (Pin 3) or S2 (Pin 4).',
    defaultWidth: 136,
    defaultHeight: 92,
    defaultProperties: {
      'Instance Name': 'user_btn_s2',
      'Package Pin': '4',
      'IO Standard': 'LVCMOS18',
      'Pull Mode': 'UP',
    },
    defaultPorts: [
      { id: 'btn_out', name: 'btn_out', side: 'right', kind: 'io' },
    ],
  },
];

export function createDefaultPresetCanvas(projectId: number, variant: 'picorv32' | 'vexriscv' = 'picorv32'): {
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
} {
  const isVex = variant === 'vexriscv';
  const blocks: SchematicBlock[] = [
    {
      id: 'blk_crg',
      projectId,
      blockType: 'crg_pll',
      category: 'core',
      headerColor: 'yellow',
      title: 'CRG / PLL',
      instanceName: 'crg_gowin',
      x: 80,
      y: 80,
      width: 144,
      height: 118,
      properties: {
        'Instance Name': 'crg_gowin',
        'Base Address': 'N/A (Clocking)',
        'Input Osc (MHz)': 27,
        'Sys Clock (MHz)': isVex ? 40 : 27,
        'Reset Source': 'Pin 3 (S1)',
      },
      ports: [
        { id: 'osc_27m', name: 'osc_27m', side: 'left', kind: 'clock' },
        { id: 'sys_clk', name: 'sys_clk', side: 'right', kind: 'clock' },
        { id: 'sys_rst', name: 'sys_rst', side: 'right', kind: 'reset' },
        { id: 'locked', name: 'locked', side: 'right', kind: 'signal' },
      ],
    },
    {
      id: 'blk_cpu',
      projectId,
      blockType: isVex ? 'vexriscv' : 'picorv32',
      category: 'core',
      headerColor: 'blue',
      title: isVex ? 'VexRiscv CPU' : 'PicoRV32 CPU',
      instanceName: isVex ? 'cpu_vexriscv' : 'cpu_picorv32',
      subtitle: isVex ? 'cpu_type="vexriscv"' : 'cpu_type="picorv32"',
      badgeText: '32-bit RISC-V',
      x: 272,
      y: 80,
      width: 164,
      height: 152,
      properties: {
        'Instance Name': isVex ? 'cpu_vexriscv' : 'cpu_picorv32',
        'Base Address': '0x00000000',
        'CPU Variant': isVex ? 'linux' : 'standard',
        'ISA': 'RV32IMC',
        'Interrupts': '32 lines',
      },
      ports: [
        { id: 'wb_master', name: 'wb_master', side: 'left', kind: 'wishbone_master' },
        { id: 'interrupts', name: 'interrupts[31:0]', side: 'left', kind: 'irq' },
      ],
    },
    {
      id: 'blk_mem',
      projectId,
      blockType: 'memory_map',
      category: 'memory',
      headerColor: 'purple',
      title: 'Memory Map',
      instanceName: 'mem_map',
      bodyLines: [
        'ROM: 32 KB (BRAM)',
        'SRAM: 16 KB (BRAM)',
        'SPI Flash: 4 MB (XIP)',
      ],
      x: 480,
      y: 80,
      width: 162,
      height: 136,
      properties: {
        'Instance Name': 'mem_map',
        'Base Address': '0x00000000',
        'ROM Size': '32 KB (BRAM)',
        'SRAM Size': '16 KB (BRAM)',
        'SPI Flash XIP': '4 MB @ 0x20000000',
      },
      ports: [
        { id: 'wb_slave', name: 'wb_slave', side: 'bottom', kind: 'wishbone_slave' },
      ],
    },
    {
      id: 'blk_uart',
      projectId,
      blockType: 'uart',
      category: 'peripheral',
      headerColor: 'green',
      title: 'UART',
      instanceName: 'uart_1',
      x: 112,
      y: 336,
      width: 132,
      height: 142,
      properties: {
        'Instance Name': 'UART_1',
        'Base Address': '0xF0001000',
        'Baud Rate': 115200,
        'FIFO Depth': '16 bytes',
        'Interrupt Line': 'IRQ 0',
      },
      ports: [
        { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
        { id: 'irq', name: 'irq[0]', side: 'right', kind: 'irq' },
        { id: 'tx', name: 'tx', side: 'right', kind: 'io', pinRef: 'Pin_UART_TX' },
        { id: 'rx', name: 'rx', side: 'right', kind: 'io', pinRef: 'Pin_UART_RX' },
      ],
    },
    {
      id: 'blk_timer',
      projectId,
      blockType: 'timer',
      category: 'peripheral',
      headerColor: 'green',
      title: 'Timer',
      instanceName: 'Timer0',
      x: 288,
      y: 336,
      width: 128,
      height: 102,
      properties: {
        'Instance Name': 'Timer0',
        'Base Address': '0xF0002000',
        'Counter Width': '32-bit',
        'Interrupt Line': 'IRQ 1',
      },
      ports: [
        { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
        { id: 'irq', name: 'irq[1]', side: 'right', kind: 'irq' },
      ],
    },
    {
      id: 'blk_pwm',
      projectId,
      blockType: 'pwm',
      category: 'peripheral',
      headerColor: 'green',
      title: 'PWM',
      instanceName: 'PWM_0',
      x: 448,
      y: 336,
      width: 128,
      height: 102,
      properties: {
        'Instance Name': 'PWM_0',
        'Base Address': '0xF0003000',
        'Resolution': '16-bit',
        'Default Duty': '50%',
      },
      ports: [
        { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
        { id: 'pwm_out', name: 'pwm_out', side: 'right', kind: 'io', pinRef: 'Pin_PWM_0' },
      ],
    },
    {
      id: 'blk_gpio',
      projectId,
      blockType: 'gpio_out',
      category: 'peripheral',
      headerColor: 'green',
      title: 'GPIOOut',
      instanceName: 'LED_GPIO',
      x: 608,
      y: 336,
      width: 132,
      height: 102,
      properties: {
        'Instance Name': 'LED_GPIO',
        'Base Address': '0xF0004000',
        'Width (Bits)': 3,
        'Polarity': 'Active-Low',
      },
      ports: [
        { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
        { id: 'out', name: 'out[2:0]', side: 'right', kind: 'io' },
      ],
    },
    {
      id: 'blk_csr',
      projectId,
      blockType: 'csr_storage',
      category: 'custom_csr',
      headerColor: 'yellow',
      title: 'CSRStorage / CSRStatus',
      instanceName: 'Control_Status_Regs',
      x: 784,
      y: 336,
      width: 184,
      height: 118,
      properties: {
        'Instance Name': 'Control_Status_Regs',
        'Base Address': '0xF0006000',
        'Ctrl Offset': '0x00',
        'Status Offset': '0x04',
        'Width': '32-bit',
      },
      ports: [
        { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
        { id: 'ctrl_reg', name: 'ctrl_reg_0 [0x00]', side: 'right', kind: 'csr' },
        { id: 'status_reg', name: 'status_reg_0 [0x04]', side: 'right', kind: 'csr' },
      ],
    },
  ];

  const nets: SchematicNet[] = [
    {
      id: 'net_wb_cpu',
      projectId,
      name: 'wb_cpu_master',
      netType: 'wishbone',
      fromBlockId: 'blk_cpu',
      fromPortId: 'wb_master',
      toBlockId: 'bus_wishbone',
      toPortId: 'crossbar',
    },
    {
      id: 'net_wb_mem',
      projectId,
      name: 'wb_mem_slave',
      netType: 'wishbone',
      fromBlockId: 'blk_mem',
      fromPortId: 'wb_slave',
      toBlockId: 'bus_wishbone',
      toPortId: 'crossbar',
    },
    {
      id: 'net_wb_uart',
      projectId,
      name: 'wb_uart_1',
      netType: 'wishbone',
      fromBlockId: 'bus_wishbone',
      fromPortId: 'crossbar',
      toBlockId: 'blk_uart',
      toPortId: 'wb_slave',
    },
    {
      id: 'net_wb_timer',
      projectId,
      name: 'wb_timer_0',
      netType: 'wishbone',
      fromBlockId: 'bus_wishbone',
      fromPortId: 'crossbar',
      toBlockId: 'blk_timer',
      toPortId: 'wb_slave',
    },
    {
      id: 'net_wb_pwm',
      projectId,
      name: 'wb_pwm_0',
      netType: 'wishbone',
      fromBlockId: 'bus_wishbone',
      fromPortId: 'crossbar',
      toBlockId: 'blk_pwm',
      toPortId: 'wb_slave',
    },
    {
      id: 'net_wb_gpio',
      projectId,
      name: 'wb_led_gpio',
      netType: 'wishbone',
      fromBlockId: 'bus_wishbone',
      fromPortId: 'crossbar',
      toBlockId: 'blk_gpio',
      toPortId: 'wb_slave',
    },
    {
      id: 'net_wb_csr',
      projectId,
      name: 'wb_csr_regs',
      netType: 'wishbone',
      fromBlockId: 'bus_wishbone',
      fromPortId: 'crossbar',
      toBlockId: 'blk_csr',
      toPortId: 'wb_slave',
    },
    {
      id: 'net_irq_uart',
      projectId,
      name: 'irq_uart_0',
      netType: 'irq',
      fromBlockId: 'blk_uart',
      fromPortId: 'irq',
      toBlockId: 'blk_cpu',
      toPortId: 'interrupts',
    },
    {
      id: 'net_irq_timer',
      projectId,
      name: 'irq_timer_1',
      netType: 'irq',
      fromBlockId: 'blk_timer',
      fromPortId: 'irq',
      toBlockId: 'blk_cpu',
      toPortId: 'interrupts',
    },
  ];

  const pinMappings: PinMapping[] = [
    {
      id: 'pin_uart_tx',
      projectId,
      blockId: 'blk_uart',
      signalName: 'tx',
      pinLabel: 'Pin_UART_TX',
      gpioName: 'GPIO17',
      packagePin: 'P17',
      ioStandard: 'LVCMOS33',
      direction: 'out',
      side: 'left',
      boardY: 36,
      iconKind: 'uart',
    },
    {
      id: 'pin_uart_rx',
      projectId,
      blockId: 'blk_uart',
      signalName: 'rx',
      pinLabel: 'Pin_UART_RX',
      gpioName: 'GPIO18',
      packagePin: 'P18',
      ioStandard: 'LVCMOS33',
      direction: 'in',
      side: 'left',
      boardY: 46,
      iconKind: 'uart',
    },
    {
      id: 'pin_pwm_0',
      projectId,
      blockId: 'blk_pwm',
      signalName: 'pwm_out',
      pinLabel: 'Pin_PWM_0',
      gpioName: 'GPIO25',
      packagePin: 'P25',
      ioStandard: 'LVCMOS33',
      direction: 'out',
      side: 'left',
      boardY: 70,
      iconKind: 'pwm',
    },
    {
      id: 'pin_led_0',
      projectId,
      blockId: 'blk_gpio',
      signalName: 'out[0]',
      pinLabel: 'Pin_LED_0',
      gpioName: 'GPIO10',
      packagePin: 'P10',
      ioStandard: 'LVCMOS18',
      direction: 'out',
      side: 'right',
      boardY: 36,
      iconKind: 'led',
    },
    {
      id: 'pin_led_1',
      projectId,
      blockId: 'blk_gpio',
      signalName: 'out[1]',
      pinLabel: 'Pin_LED_1',
      gpioName: 'GPIO11',
      packagePin: 'P11',
      ioStandard: 'LVCMOS18',
      direction: 'out',
      side: 'right',
      boardY: 46,
      iconKind: 'led',
    },
    {
      id: 'pin_led_2',
      projectId,
      blockId: 'blk_gpio',
      signalName: 'out[2]',
      pinLabel: 'Pin_LED_2',
      gpioName: 'GPIO13',
      packagePin: 'P13',
      ioStandard: 'LVCMOS18',
      direction: 'out',
      side: 'right',
      boardY: 70,
      iconKind: 'led',
    },
  ];

  return { blocks, nets, pinMappings };
}

export function estimateResources(blocks: SchematicBlock[]): {
  flashBytes: number;
  flashPct: number;
  sramBytes: number;
  sramPct: number;
  luts: number;
  lutLimit: number;
} {
  let flashBytes = 138_240; // Base LiteX BIOS + SoC core
  let sramBytes = 16_384;   // Base SRAM
  let luts = 1_850;

  for (const blk of blocks) {
    switch (blk.blockType) {
      case 'picorv32':
        flashBytes += 24_576;
        sramBytes += 2_048;
        luts += 1_450;
        break;
      case 'vexriscv':
        flashBytes += 42_000;
        sramBytes += 4_096;
        luts += 2_250;
        break;
      case 'uart':
        flashBytes += 18_432;
        sramBytes += 1_536;
        luts += 320;
        break;
      case 'timer':
        flashBytes += 8_192;
        sramBytes += 512;
        luts += 180;
        break;
      case 'pwm':
        flashBytes += 10_240;
        sramBytes += 512;
        luts += 210;
        break;
      case 'gpio_out':
      case 'gpio_in':
        flashBytes += 6_144;
        sramBytes += 256;
        luts += 95;
        break;
      case 'csr_storage':
      case 'csr_status':
        flashBytes += 12_288;
        sramBytes += 1_024;
        luts += 240;
        break;
      case 'spi_master':
      case 'i2c_master':
        flashBytes += 14_336;
        sramBytes += 1_024;
        luts += 380;
        break;
      case 'memory_map':
        flashBytes += 6_028;
        sramBytes += 512;
        luts += 120;
        break;
      default:
        flashBytes += 2_048;
        luts += 60;
        break;
    }
  }

  const totalFlash = 1_966_080; // ~1.96 MB usable SPI flash / bitstream budget
  const totalSram = 270_336;  // 264 KB / 270,336 B effective budget
  return {
    flashBytes,
    flashPct: Number(((flashBytes / totalFlash) * 100).toFixed(1)),
    sramBytes,
    sramPct: Number(((sramBytes / totalSram) * 100).toFixed(1)),
    luts,
    lutLimit: 8_640, // GW1NR-9C LUT4 count
  };
}
