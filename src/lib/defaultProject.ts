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

/** Free Tang Nano 9K onboard button S2 (P4) + spare header GPIOs (excludes P3/S1 used by default CRG reset) */
export const TANG_NANO_9K_BTN_POOL: ReadonlyArray<{ pin: string; ioStandard: 'LVCMOS18' | 'LVCMOS33' }> = [
  { pin: '4', ioStandard: 'LVCMOS18' },
  { pin: '28', ioStandard: 'LVCMOS33' },
  { pin: '29', ioStandard: 'LVCMOS33' },
  { pin: '30', ioStandard: 'LVCMOS33' },
  { pin: '31', ioStandard: 'LVCMOS33' },
  { pin: '32', ioStandard: 'LVCMOS33' },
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
  {
    blockType: 'serv',
    category: 'core',
    headerColor: 'blue',
    label: 'SERV CPU',
    defaultInstancePrefix: 'cpu_serv',
    description: 'Ultra-tiny bit-serial RV32I soft core (~200 LUTs) for compact GW1NR-9C designs.',
    subtitle: 'cpu_type="serv"',
    badgeText: 'Bit-serial RV32I',
    defaultWidth: 168,
    defaultHeight: 136,
    defaultProperties: {
      'Instance Name': 'cpu_serv',
      'CPU Variant': 'standard',
      'Base Address': '0x00000000',
      'Reset Vector': '0x00000000',
    },
    defaultPorts: [
      { id: 'wb_master', name: 'wb_master', side: 'right', kind: 'wishbone_master' },
      { id: 'interrupts', name: 'interrupts[31:0]', side: 'right', kind: 'irq' },
    ],
  },
  {
    blockType: 'femtorv',
    category: 'core',
    headerColor: 'blue',
    label: 'FemtoRV CPU',
    defaultInstancePrefix: 'cpu_femto',
    description: 'Compact RV32I/IM soft core built into LiteX — ideal for GW1NR-9C designs with HDMI or SDCard.',
    subtitle: 'cpu_type="femtorv"',
    badgeText: 'Compact RV32I',
    defaultWidth: 168,
    defaultHeight: 136,
    defaultProperties: {
      'Instance Name': 'cpu_femto',
      'CPU Variant': 'quark',
      'Base Address': '0x00000000',
      'Reset Vector': '0x00000000',
    },
    defaultPorts: [
      { id: 'wb_master', name: 'wb_master', side: 'right', kind: 'wishbone_master' },
      { id: 'interrupts', name: 'interrupts[31:0]', side: 'right', kind: 'irq' },
    ],
  },
  {
    blockType: 'identifier',
    category: 'core',
    headerColor: 'yellow',
    label: 'Identifier (SysID)',
    defaultInstancePrefix: 'sys_ident',
    description: 'Read-only LiteX SoC build identifier string exposed via CSR.',
    defaultWidth: 158,
    defaultHeight: 96,
    defaultProperties: {
      'Instance Name': 'sys_ident',
      'Base Address': '0x82005000',
      'ID String': 'SoC Studio Tang9K',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'ident_mem', name: 'ident_mem', side: 'right', kind: 'csr' },
    ],
  },
  {
    blockType: 'watchdog',
    category: 'core',
    headerColor: 'yellow',
    label: 'Watchdog Timer',
    defaultInstancePrefix: 'watchdog',
    description: 'Hardware countdown watchdog that triggers SoC reset or IRQ on firmware hang.',
    defaultWidth: 158,
    defaultHeight: 108,
    defaultProperties: {
      'Instance Name': 'watchdog_0',
      'Base Address': '0x82005400',
      'Timeout (ms)': 1000,
      'Action': 'System Reset',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'wdt_rst', name: 'wdt_rst', side: 'right', kind: 'reset' },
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
    bodyLines: ['SRAM: 16 KB (BRAM)', 'Base: 0x01000000'],
    defaultWidth: 162,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'sram_bram',
      'Base Address': '0x01000000',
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
  {
    blockType: 'spi_sdcard',
    category: 'memory',
    headerColor: 'purple',
    label: 'MicroSD (SPI)',
    defaultInstancePrefix: 'sdcard',
    description: 'Onboard Tang Nano 9K TF card slot (P36–P39) via LiteX add_spi_sdcard().',
    subtitle: 'spisdcard (onboard)',
    defaultWidth: 162,
    defaultHeight: 128,
    defaultProperties: {
      'Instance Name': 'sdcard_0',
      'Base Address': '0x82007400',
      'Mode': 'SPI (Onboard TF)',
      'SPI Clock (MHz)': 4,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'clk', name: 'clk', side: 'right', kind: 'io' },
      { id: 'mosi', name: 'mosi', side: 'right', kind: 'io' },
      { id: 'cs_n', name: 'cs_n', side: 'right', kind: 'io' },
      { id: 'miso', name: 'miso', side: 'right', kind: 'io' },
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
      'Base Address': '0x82003000',
      'Baud Rate': 115200,
      'FIFO Depth': '64 bytes',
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
      'Base Address': '0x82002000',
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
      'Base Address': '0x82002800',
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
      'Base Address': '0x82001800',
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
      'Base Address': '0x82001000',
      'Width (Bits)': 2,
      'Pull Mode': 'UP',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'in', name: 'in[1:0]', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'gpio_bidir',
    category: 'peripheral',
    headerColor: 'green',
    label: 'GPIOTristate',
    defaultInstancePrefix: 'BIO_GPIO',
    description: 'Bidirectional CSR-mapped GPIO bank with output-enable control (oe/in/out).',
    defaultWidth: 146,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'BIO_GPIO',
      'Base Address': '0x82001400',
      'Width (Bits)': 4,
      'Pull Mode': 'NONE',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'io', name: 'io[3:0]', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'spi_master',
    category: 'peripheral',
    headerColor: 'green',
    label: 'SPIMaster',
    defaultInstancePrefix: 'spi_master',
    description: 'Wishbone SPI master peripheral for external sensors/SD card/OLED.',
    defaultWidth: 144,
    defaultHeight: 138,
    defaultProperties: {
      'Instance Name': 'spi_master_0',
      'Base Address': '0x82000800',
      'Data Width': 8,
      'Max Clock (MHz)': 13.5,
      'SPI Mode': 'Mode 0 (CPOL=0, CPHA=0)',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'mosi', name: 'mosi', side: 'right', kind: 'io' },
      { id: 'miso', name: 'miso', side: 'right', kind: 'io' },
      { id: 'clk', name: 'sclk', side: 'right', kind: 'io' },
      { id: 'cs_n', name: 'cs_n', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'i2c_master',
    category: 'peripheral',
    headerColor: 'green',
    label: 'I2CMaster',
    defaultInstancePrefix: 'i2c_master',
    description: 'Bit-banged I2C master CSR controller for OLED, BME280, RTC, EEPROM.',
    defaultWidth: 144,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'i2c_master_0',
      'Base Address': '0x82000C00',
      'Bus Speed': '400 kHz',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'scl', name: 'scl', side: 'right', kind: 'io' },
      { id: 'sda', name: 'sda', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'hdmi_video',
    category: 'peripheral',
    headerColor: 'green',
    label: 'HDMI Video (Gowin)',
    defaultInstancePrefix: 'hdmi',
    description: 'Onboard Tang Nano 9K HDMI TX (P68–P75) using VideoGowinHDMIPHY.',
    subtitle: 'VideoGowinHDMIPHY',
    defaultWidth: 170,
    defaultHeight: 152,
    defaultProperties: {
      'Instance Name': 'hdmi_0',
      'Base Address': '0x82007800',
      'Mode': 'Text Terminal',
      'Timings': '640x480@60Hz',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'clk_p', name: 'clk_p/n', side: 'right', kind: 'io' },
      { id: 'data0_p', name: 'data0_p/n', side: 'right', kind: 'io' },
      { id: 'data1_p', name: 'data1_p/n', side: 'right', kind: 'io' },
      { id: 'data2_p', name: 'data2_p/n', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'rgb_lcd_40pin',
    category: 'peripheral',
    headerColor: 'green',
    label: 'RGB LCD 40-pin (480×272)',
    defaultInstancePrefix: 'lcd_rgb',
    description: '4.3" TN 40-pin FPC RGB565 TFT display on Tang Nano 9K native LCD header (P33–P86). Shares P68–P75 with HDMI.',
    subtitle: '4.3" TN · RGB565',
    defaultWidth: 184,
    defaultHeight: 168,
    defaultProperties: {
      'Instance Name': 'lcd_rgb_0',
      'Base Address': '0x82008C00',
      'Timings': '480x272@60Hz (4.3" TN)',
      'Mode': 'Colorbars',
      'Color Format': 'RGB565 (16-bit)',
      'Backlight': 'On (P86 High)',
      'Sync Polarity': 'Active Low',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'clk', name: 'clk', side: 'right', kind: 'io' },
      { id: 'de', name: 'de', side: 'right', kind: 'io' },
      { id: 'hsync', name: 'hsync', side: 'right', kind: 'io' },
      { id: 'vsync', name: 'vsync', side: 'right', kind: 'io' },
      { id: 'rgb_bus', name: 'rgb565[15:0]', side: 'right', kind: 'io' },
      { id: 'bl', name: 'bl', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'spi_lcd_st7789',
    category: 'peripheral',
    headerColor: 'green',
    label: 'SPI LCD 1.14" (ST7789)',
    defaultInstancePrefix: 'spi_lcd',
    description: '1.14" IPS 135×240 RGB565 TFT display on Tang Nano 9K 8-pin FPC connector (ST7789V/VW: CLK=P76, DIN=P77, RS=P49, CS=P48, RST=P47).',
    subtitle: 'ST7789 · 135×240 IPS',
    defaultWidth: 184,
    defaultHeight: 158,
    defaultProperties: {
      'Instance Name': 'spi_lcd_0',
      'Base Address': '0x82009000',
      'Driver IC': 'ST7789V / ST7789VW',
      'Resolution': '135x240 (1.14" IPS)',
      'SPI Clock (MHz)': 27,
      'Mode': 'RGB Stripes',
      'Rotation': 'Landscape (240×135)',
      'Color Inversion': 'On (IPS Standard)',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'sclk', name: 'sclk', side: 'right', kind: 'io' },
      { id: 'mosi', name: 'mosi', side: 'right', kind: 'io' },
      { id: 'dc', name: 'dc (rs)', side: 'right', kind: 'io' },
      { id: 'cs_n', name: 'cs_n', side: 'right', kind: 'io' },
      { id: 'rst_n', name: 'rst_n', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'uart_aux',
    category: 'peripheral',
    headerColor: 'green',
    label: 'Aux UART (Serial)',
    defaultInstancePrefix: 'uart_aux',
    description: 'Additional UART serial port on header GPIOs (GPS, ESP32, RS485, BLE).',
    defaultWidth: 154,
    defaultHeight: 108,
    defaultProperties: {
      'Instance Name': 'uart_aux_1',
      'Base Address': '0x82007C00',
      'Baud Rate': 115200,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'tx', name: 'tx', side: 'right', kind: 'io' },
      { id: 'rx', name: 'rx', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'spi_slave',
    category: 'peripheral',
    headerColor: 'green',
    label: 'SPISlave',
    defaultInstancePrefix: 'spi_slave',
    description: 'Compact CSR-backed SPI Slave for connecting an external MCU to the FPGA.',
    defaultWidth: 156,
    defaultHeight: 132,
    defaultProperties: {
      'Instance Name': 'spi_slave_1',
      'Base Address': '0x82008000',
      'Data Width': 8,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'sclk', name: 'sclk', side: 'right', kind: 'io' },
      { id: 'mosi', name: 'mosi', side: 'right', kind: 'io' },
      { id: 'miso', name: 'miso', side: 'right', kind: 'io' },
      { id: 'cs_n', name: 'cs_n', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'i2c_slave',
    category: 'peripheral',
    headerColor: 'green',
    label: 'I2CSlave',
    defaultInstancePrefix: 'i2c_slave',
    description: 'Lightweight I2C Slave CSR bridge so external MCUs can read/write FPGA registers.',
    defaultWidth: 156,
    defaultHeight: 110,
    defaultProperties: {
      'Instance Name': 'i2c_slave_1',
      'Base Address': '0x82008400',
      'Slave Address': '0x42',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'scl', name: 'scl', side: 'right', kind: 'io' },
      { id: 'sda', name: 'sda', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'i2s_audio',
    category: 'peripheral',
    headerColor: 'green',
    label: 'I2S Audio TX',
    defaultInstancePrefix: 'i2s_tx',
    description: 'Compact stereo I2S audio transmitter for external DACs (MAX98357A / PCM5102A).',
    defaultWidth: 156,
    defaultHeight: 120,
    defaultProperties: {
      'Instance Name': 'i2s_tx_1',
      'Base Address': '0x82008800',
      'Sample Rate': '48 kHz',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'bclk', name: 'bclk', side: 'right', kind: 'io' },
      { id: 'lrclk', name: 'lrclk', side: 'right', kind: 'io' },
      { id: 'sdata', name: 'sdata', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'ws2812',
    category: 'peripheral',
    headerColor: 'green',
    label: 'WS2812 / NeoPixel',
    defaultInstancePrefix: 'ws2812',
    description: 'Single-wire addressable RGB LED driver (WS2812B / SK6812) with CSR buffer.',
    defaultWidth: 156,
    defaultHeight: 108,
    defaultProperties: {
      'Instance Name': 'ws2812_0',
      'Base Address': '0x82005800',
      'LED Count': 8,
      'Color Order': 'GRB',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'dout', name: 'dout', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'rgb_led',
    category: 'peripheral',
    headerColor: 'green',
    label: 'RGB LED (PWM)',
    defaultInstancePrefix: 'rgb_led',
    description: '3-channel PWM controller for common-cathode/anode RGB LED.',
    defaultWidth: 148,
    defaultHeight: 122,
    defaultProperties: {
      'Instance Name': 'rgb_led_0',
      'Base Address': '0x82005C00',
      'Period Width': '12-bit',
      'Active Polarity': 'Active-High',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'r', name: 'r', side: 'right', kind: 'io' },
      { id: 'g', name: 'g', side: 'right', kind: 'io' },
      { id: 'b', name: 'b', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'encoder',
    category: 'peripheral',
    headerColor: 'green',
    label: 'Rotary Encoder',
    defaultInstancePrefix: 'encoder',
    description: 'Quadrature A/B decoder with signed 32-bit CSR position counter.',
    defaultWidth: 152,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'encoder_0',
      'Base Address': '0x82006000',
      'Counter Width': '32-bit',
      'Pull Mode': 'UP',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'a', name: 'a', side: 'right', kind: 'io' },
      { id: 'b', name: 'b', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'freq_meter',
    category: 'peripheral',
    headerColor: 'green',
    label: 'FreqMeter',
    defaultInstancePrefix: 'freq_meter',
    description: 'LiteX hardware frequency counter measuring an external clock/pulse pin.',
    defaultWidth: 148,
    defaultHeight: 104,
    defaultProperties: {
      'Instance Name': 'freq_meter_0',
      'Base Address': '0x82006400',
      'Gate Period': '1 s',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'sig_in', name: 'sig_in', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'buzzer',
    category: 'peripheral',
    headerColor: 'green',
    label: 'Tone / Buzzer',
    defaultInstancePrefix: 'buzzer',
    description: 'PWM square-wave audio/tone generator for passive piezo buzzer.',
    defaultWidth: 148,
    defaultHeight: 104,
    defaultProperties: {
      'Instance Name': 'buzzer_0',
      'Base Address': '0x82006800',
      'Default Freq (Hz)': 440,
      'Default Duty': '50%',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'buz_out', name: 'buz_out', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'servo',
    category: 'peripheral',
    headerColor: 'green',
    label: 'Servo PWM',
    defaultInstancePrefix: 'servo',
    description: '50 Hz RC servo pulse generator (1.0–2.0 ms pulse width via CSR).',
    defaultWidth: 148,
    defaultHeight: 104,
    defaultProperties: {
      'Instance Name': 'servo_0',
      'Base Address': '0x82006C00',
      'Frame Rate': '50 Hz',
      'Initial Angle': '90 deg',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'servo_out', name: 'servo_out', side: 'right', kind: 'io' },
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
      'Base Address': '0x82004000',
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
      'Base Address': '0x82004400',
      'Register Width': 32,
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'status', name: 'status_in[31:0]', side: 'right', kind: 'csr' },
    ],
  },
  {
    blockType: 'csr_event',
    category: 'custom_csr',
    headerColor: 'yellow',
    label: 'EventManager (IRQ)',
    defaultInstancePrefix: 'ext_ev',
    description: 'External edge-triggered interrupt controller via LiteX EventManager.',
    defaultWidth: 168,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'ext_ev_0',
      'Base Address': '0x82004800',
      'Edge Mode': 'Rising',
      'Interrupt Line': 'IRQ 2',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'irq_in', name: 'irq_in', side: 'right', kind: 'io' },
      { id: 'irq', name: 'irq[2]', side: 'right', kind: 'irq' },
    ],
  },
  {
    blockType: 'dna_id',
    category: 'custom_csr',
    headerColor: 'yellow',
    label: 'Version / Magic CSR',
    defaultInstancePrefix: 'hw_ver',
    description: 'Read-only 32-bit firmware-visible hardware version/magic ID register.',
    defaultWidth: 164,
    defaultHeight: 102,
    defaultProperties: {
      'Instance Name': 'hw_ver_0',
      'Base Address': '0x82004C00',
      'Magic Value': '0x20260001',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'ver_out', name: 'ver_id[31:0]', side: 'right', kind: 'csr' },
    ],
  },
  {
    blockType: 'jtagbone',
    category: 'custom_csr',
    headerColor: 'orange',
    label: 'JTAGBone Bridge',
    defaultInstancePrefix: 'jtagbone',
    description: 'Onboard JTAG-to-Wishbone debug bridge (0 extra pins, uses Tang Nano 9K USB-JTAG).',
    subtitle: 'add_jtagbone()',
    defaultWidth: 162,
    defaultHeight: 96,
    defaultProperties: {
      'Instance Name': 'jtagbone_0',
      'Chain': 1,
    },
    defaultPorts: [
      { id: 'wb_master', name: 'wb_master', side: 'left', kind: 'wishbone_master' },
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
  {
    blockType: 'pmod_8',
    category: 'io',
    headerColor: 'orange',
    label: 'PMOD Header (8-pin)',
    defaultInstancePrefix: 'pmod',
    description: '8-bit LVCMOS33 expansion header mapped to Tang Nano 9K GPIOs.',
    defaultWidth: 158,
    defaultHeight: 108,
    defaultProperties: {
      'Instance Name': 'pmod_0',
      'Base Address': '0x82007000',
      'Width (Bits)': 8,
      'Direction': 'inout',
    },
    defaultPorts: [
      { id: 'wb_slave', name: 'wb_slave', side: 'left', kind: 'wishbone_slave' },
      { id: 'pmod', name: 'pmod[7:0]', side: 'right', kind: 'io' },
    ],
  },
  {
    blockType: 'uart_bridge',
    category: 'io',
    headerColor: 'orange',
    label: 'UARTBone Bridge',
    defaultInstancePrefix: 'uartbone',
    description: 'External debug UART-to-Wishbone bridge (litex_server compatible).',
    defaultWidth: 156,
    defaultHeight: 112,
    defaultProperties: {
      'Instance Name': 'uartbone_0',
      'Baud Rate': 115200,
    },
    defaultPorts: [
      { id: 'wb_master', name: 'wb_master', side: 'left', kind: 'wishbone_master' },
      { id: 'tx', name: 'tx', side: 'right', kind: 'io' },
      { id: 'rx', name: 'rx', side: 'right', kind: 'io' },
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
        'Base Address': '0x82003000',
        'Baud Rate': 115200,
        'FIFO Depth': '64 bytes',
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
        'Base Address': '0x82002000',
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
        'Base Address': '0x82002800',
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
        'Base Address': '0x82001800',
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
        'Base Address': '0x82004000',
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
      case 'serv':
        flashBytes += 12_288;
        sramBytes += 1_024;
        luts += 240;
        break;
      case 'femtorv':
        flashBytes += 16_384;
        sramBytes += 1_024;
        luts += 620;
        break;
      case 'identifier':
      case 'dna_id':
        flashBytes += 2_048;
        luts += 60;
        break;
      case 'watchdog':
      case 'csr_event':
        flashBytes += 4_096;
        sramBytes += 256;
        luts += 130;
        break;
      case 'uart':
      case 'uart_bridge':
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
      case 'servo':
      case 'buzzer':
        flashBytes += 10_240;
        sramBytes += 512;
        luts += 210;
        break;
      case 'rgb_led':
        flashBytes += 12_288;
        sramBytes += 512;
        luts += 340;
        break;
      case 'ws2812':
        flashBytes += 8_192;
        sramBytes += 512;
        luts += 260;
        break;
      case 'encoder':
      case 'freq_meter':
        flashBytes += 8_192;
        sramBytes += 512;
        luts += 220;
        break;
      case 'gpio_out':
      case 'gpio_in':
      case 'gpio_bidir':
      case 'pmod_8':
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
      case 'spi_slave':
      case 'i2c_slave':
        flashBytes += 14_336;
        sramBytes += 1_024;
        luts += 380;
        break;
      case 'uart_aux':
        flashBytes += 12_288;
        sramBytes += 1_024;
        luts += 290;
        break;
      case 'i2s_audio':
        flashBytes += 8_192;
        sramBytes += 512;
        luts += 240;
        break;
      case 'spi_sdcard':
        flashBytes += 20_480;
        sramBytes += 1_024;
        luts += 420;
        break;
      case 'hdmi_video':
        flashBytes += 28_672;
        sramBytes += 4_096;
        luts += 1_150;
        break;
      case 'rgb_lcd_40pin':
        flashBytes += 12_288;
        sramBytes += 512;
        luts += 380;
        break;
      case 'spi_lcd_st7789':
        flashBytes += 10_240;
        sramBytes += 512;
        luts += 340;
        break;
      case 'jtagbone':
        flashBytes += 8_192;
        sramBytes += 512;
        luts += 280;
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
