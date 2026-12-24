import type { SchematicBlock } from '../types/soc.ts';

export interface SelectOption {
  value: string;
  label: string;
}

export interface PropertySelectSchema {
  valueType: 'string' | 'number';
  options: SelectOption[];
  normalize?: (raw: string | number | boolean) => string;
}

export interface TangNano9kBankInfo {
  /** Sipeed Tang Nano 9K Pin Definition diagram bank (1=3.3V green, 2=3.3V cyan, 3=1.8V amber/white) */
  bank: 1 | 2 | 3;
  /** Physical GW1NR-LV9QN88 silicon die bank (68-77 sit on die Bank 0, tied to 3.3V rail like Bank 1) */
  siliconBank: 0 | 1 | 2 | 3;
  voltage: '1.8V' | '3.3V';
  ioStandard: 'LVCMOS18' | 'LVCMOS33';
}

const BANK0_3V3_PINS = new Set(['68', '69', '70', '71', '72', '73', '74', '75', '76', '77']);
const BANK1_3V3_PINS = new Set(['47', '48', '49', '51', '52', '53', '54', '55', '56', '57', '59', '60', '61', '62', '63']);
const BANK2_3V3_PINS = new Set([
  '17', '18',
  '25', '26', '27', '28', '29', '30', '31', '32',
  '33', '34', '35', '36', '37', '38', '39', '40',
  '41', '42',
]);
const BANK3_1V8_PINS = new Set([
  '3', '4',
  '10', '11', '13', '14', '15', '16',
  '79', '80', '81', '82', '83', '84', '85', '86',
]);

/**
 * Authoritative Sipeed Tang Nano 9K (GW1NR-LV9QN88PC6/I5) I/O bank voltage map:
 * - Bank 1 (3.3V, green on Sipeed diagram): IOR 47-49, 51, clk27 (52), 53-57, SPI Flash (59-62), RGB_INIT (63),
 *   plus IOT 68-77 (physical silicon die Bank 0, VCCIO0 = 3.3V — grouped as Bank 1 by Sipeed).
 * - Bank 2 (3.3V, cyan on Sipeed diagram): BL702 UART TX/RX (17-18), Header / MicroSD / RGB sync & B6-B7 (25-42).
 * - Bank 3 (1.8V, VCCIO3 = 1.8V): S1/S2 (3-4), LED0-5 (10,11,13-16), Upper right header / RGB_BL (79-86).
 */
export const TANG_NANO_9K_LVCMOS18_PINS = BANK3_1V8_PINS;

export function getTangNano9kBankInfo(pin: string | number): TangNano9kBankInfo {
  const digits = String(pin).replace(/[^0-9]/g, '');
  if (BANK3_1V8_PINS.has(digits)) {
    return { bank: 3, siliconBank: 3, voltage: '1.8V', ioStandard: 'LVCMOS18' };
  }
  if (BANK0_3V3_PINS.has(digits)) {
    return { bank: 1, siliconBank: 0, voltage: '3.3V', ioStandard: 'LVCMOS33' };
  }
  if (BANK1_3V3_PINS.has(digits)) {
    return { bank: 1, siliconBank: 1, voltage: '3.3V', ioStandard: 'LVCMOS33' };
  }
  if (BANK2_3V3_PINS.has(digits)) {
    return { bank: 2, siliconBank: 2, voltage: '3.3V', ioStandard: 'LVCMOS33' };
  }
  return { bank: 2, siliconBank: 2, voltage: '3.3V', ioStandard: 'LVCMOS33' };
}

/** Real Sipeed Tang Nano 9K (GW1NR-LV9QN88PC6/I5) onboard & header GPIO pins */
export const TANG_NANO_9K_ALL_PINS: SelectOption[] = [
  // Onboard buttons — Bank 3 (1.8V, LVCMOS18)
  { value: '3', label: '3 (Btn S1 · Bank 3 · LVCMOS18)' },
  { value: '4', label: '4 (Btn S2 · Bank 3 · LVCMOS18)' },
  // Onboard active-low LEDs — Bank 3 (1.8V, LVCMOS18)
  { value: '10', label: '10 (LED0 · Bank 3 · LVCMOS18)' },
  { value: '11', label: '11 (LED1 · Bank 3 · LVCMOS18)' },
  { value: '13', label: '13 (LED2 · Bank 3 · LVCMOS18)' },
  { value: '14', label: '14 (LED3 · Bank 3 · LVCMOS18)' },
  { value: '15', label: '15 (LED4 · Bank 3 · LVCMOS18)' },
  { value: '16', label: '16 (LED5 · Bank 3 · LVCMOS18)' },
  // Onboard BL702 USB-UART — Bank 2 (3.3V, LVCMOS33)
  { value: '17', label: '17 (UART TX · Bank 2 · LVCMOS33)' },
  { value: '18', label: '18 (UART RX · Bank 2 · LVCMOS33)' },
  // Header GPIOs — Bank 2 (3.3V, LVCMOS33)
  { value: '25', label: '25 (Header · Bank 2 · LVCMOS33)' },
  { value: '26', label: '26 (Header · Bank 2 · LVCMOS33)' },
  { value: '27', label: '27 (Header · Bank 2 · LVCMOS33)' },
  { value: '28', label: '28 (Header · Bank 2 · LVCMOS33)' },
  { value: '29', label: '29 (Header · Bank 2 · LVCMOS33)' },
  { value: '30', label: '30 (Header · Bank 2 · LVCMOS33)' },
  { value: '31', label: '31 (Header · Bank 2 · LVCMOS33)' },
  { value: '32', label: '32 (Header · Bank 2 · LVCMOS33)' },
  { value: '33', label: '33 (Header · Bank 2 · LVCMOS33)' },
  { value: '34', label: '34 (Header · Bank 2 · LVCMOS33)' },
  { value: '35', label: '35 (Header · Bank 2 · LVCMOS33)' },
  { value: '36', label: '36 (TF SCLK · Bank 2 · LVCMOS33)' },
  { value: '37', label: '37 (TF MOSI · Bank 2 · LVCMOS33)' },
  { value: '38', label: '38 (TF CS · Bank 2 · LVCMOS33)' },
  { value: '39', label: '39 (TF MISO · Bank 2 · LVCMOS33)' },
  { value: '40', label: '40 (Header · Bank 2 · LVCMOS33)' },
  { value: '41', label: '41 (Header · Bank 2 · LVCMOS33)' },
  { value: '42', label: '42 (Header · Bank 2 · LVCMOS33)' },
  // Bank 1 (3.3V, LVCMOS33) — excludes clk27 (52) and SPI Flash (59-62)
  { value: '47', label: '47 (SPILCD RST · Bank 1 · LVCMOS33)' },
  { value: '48', label: '48 (SPILCD CS · Bank 1 · LVCMOS33)' },
  { value: '49', label: '49 (SPILCD RS · Bank 1 · LVCMOS33)' },
  { value: '51', label: '51 (Header · Bank 1 · LVCMOS33)' },
  { value: '53', label: '53 (Header · Bank 1 · LVCMOS33)' },
  { value: '54', label: '54 (Header · Bank 1 · LVCMOS33)' },
  { value: '55', label: '55 (Header · Bank 1 · LVCMOS33)' },
  { value: '56', label: '56 (Header · Bank 1 · LVCMOS33)' },
  { value: '57', label: '57 (Header · Bank 1 · LVCMOS33)' },
  { value: '63', label: '63 (RGB INIT · Bank 1 · LVCMOS33)' },
  // Bank 1 / die Bank 0 (3.3V, LVCMOS33) — HDMI / RGB data / SPILCD CLK & DIN
  { value: '68', label: '68 (HDMI CKN / G4 · Bank 1/B0 · LVCMOS33)' },
  { value: '69', label: '69 (HDMI CKP / G3 · Bank 1/B0 · LVCMOS33)' },
  { value: '70', label: '70 (HDMI D0N / G2 · Bank 1/B0 · LVCMOS33)' },
  { value: '71', label: '71 (HDMI D0P / R7 · Bank 1/B0 · LVCMOS33)' },
  { value: '72', label: '72 (HDMI D1N / R6 · Bank 1/B0 · LVCMOS33)' },
  { value: '73', label: '73 (HDMI D1P / R5 · Bank 1/B0 · LVCMOS33)' },
  { value: '74', label: '74 (HDMI D2N / R4 · Bank 1/B0 · LVCMOS33)' },
  { value: '75', label: '75 (HDMI D2P / R3 · Bank 1/B0 · LVCMOS33)' },
  { value: '76', label: '76 (SPILCD CLK · Bank 1/B0 · LVCMOS33)' },
  { value: '77', label: '77 (SPILCD DIN · Bank 1/B0 · LVCMOS33)' },
  // Upper Right Header — Bank 3 (1.8V, LVCMOS18)
  { value: '79', label: '79 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '80', label: '80 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '81', label: '81 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '82', label: '82 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '83', label: '83 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '84', label: '84 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '85', label: '85 (Header 1.8V · Bank 3 · LVCMOS18)' },
  { value: '86', label: '86 (RGB BL 1.8V · Bank 3 · LVCMOS18)' },
];

export const TANG_NANO_9K_LED_PIN_OPTIONS: SelectOption[] = [
  { value: '10', label: '10 (LED0 · Bank 3 · LVCMOS18)' },
  { value: '11', label: '11 (LED1 · Bank 3 · LVCMOS18)' },
  { value: '13', label: '13 (LED2 · Bank 3 · LVCMOS18)' },
  { value: '14', label: '14 (LED3 · Bank 3 · LVCMOS18)' },
  { value: '15', label: '15 (LED4 · Bank 3 · LVCMOS18)' },
  { value: '16', label: '16 (LED5 · Bank 3 · LVCMOS18)' },
  { value: '25', label: '25 (Header · Bank 2 · LVCMOS33)' },
  { value: '26', label: '26 (Header · Bank 2 · LVCMOS33)' },
  { value: '27', label: '27 (Header · Bank 2 · LVCMOS33)' },
  { value: '28', label: '28 (Header · Bank 2 · LVCMOS33)' },
  { value: '29', label: '29 (Header · Bank 2 · LVCMOS33)' },
  { value: '30', label: '30 (Header · Bank 2 · LVCMOS33)' },
];

export const TANG_NANO_9K_BTN_PIN_OPTIONS: SelectOption[] = [
  { value: '3', label: '3 (Btn S1 · Bank 3 · LVCMOS18)' },
  { value: '4', label: '4 (Btn S2 · Bank 3 · LVCMOS18)' },
  { value: '25', label: '25 (Header · Bank 2 · LVCMOS33)' },
  { value: '26', label: '26 (Header · Bank 2 · LVCMOS33)' },
  { value: '27', label: '27 (Header · Bank 2 · LVCMOS33)' },
  { value: '28', label: '28 (Header · Bank 2 · LVCMOS33)' },
  { value: '29', label: '29 (Header · Bank 2 · LVCMOS33)' },
  { value: '30', label: '30 (Header · Bank 2 · LVCMOS33)' },
  { value: '31', label: '31 (Header · Bank 2 · LVCMOS33)' },
];

const IRQ_OPTIONS: SelectOption[] = Array.from({ length: 8 }, (_, i) => ({
  value: `IRQ ${i}`,
  label: `IRQ ${i}`,
}));

const CSR_OFFSET_OPTIONS: SelectOption[] = [
  '0x00',
  '0x04',
  '0x08',
  '0x0C',
  '0x10',
  '0x14',
  '0x18',
  '0x1C',
].map((v) => ({ value: v, label: v }));

const BIT_WIDTH_STR_OPTIONS: SelectOption[] = [
  { value: '8-bit', label: '8-bit' },
  { value: '16-bit', label: '16-bit' },
  { value: '32-bit', label: '32-bit' },
  { value: '64-bit', label: '64-bit' },
];

const BIT_WIDTH_NUM_OPTIONS: SelectOption[] = [
  { value: '8', label: '8-bit' },
  { value: '16', label: '16-bit' },
  { value: '32', label: '32-bit' },
  { value: '64', label: '64-bit' },
];

const RESET_VECTOR_OPTIONS: SelectOption[] = [
  { value: '0x00000000', label: '0x00000000 (ROM)' },
  { value: '0x20000000', label: '0x20000000 (Flash XIP)' },
  { value: '0x01000000', label: '0x01000000 (SRAM)' },
];

/**
 * Maps every finite-choice block property across all LiteX blocks to a strict <select> schema
 * so users never hit typos when configuring SoC parameters.
 */
export function getPropertySelectSchema(
  blockType: SchematicBlock['blockType'],
  key: string,
): PropertySelectSchema | null {
  switch (key) {
    // ---- CPU ----
    case 'CPU Variant':
      if (blockType === 'vexriscv') {
        return {
          valueType: 'string',
          options: [
            { value: 'minimal', label: 'minimal' },
            { value: 'lite', label: 'lite' },
            { value: 'standard', label: 'standard' },
            { value: 'full', label: 'full' },
            { value: 'linux', label: 'linux' },
            { value: 'secure', label: 'secure' },
          ],
        };
      }
      if (blockType === 'serv') {
        return {
          valueType: 'string',
          options: [
            { value: 'standard', label: 'standard' },
            { value: 'with_mdu', label: 'with_mdu' },
          ],
        };
      }
      if (blockType === 'femtorv') {
        return {
          valueType: 'string',
          options: [
            { value: 'quark', label: 'quark (RV32I)' },
            { value: 'tachyon', label: 'tachyon (fast RV32I)' },
            { value: 'gracilis', label: 'gracilis (RV32IMC)' },
          ],
        };
      }
      return {
        valueType: 'string',
        options: [
          { value: 'minimal', label: 'minimal' },
          { value: 'standard', label: 'standard' },
          { value: 'full', label: 'full' },
        ],
      };

    case 'Reset Vector':
      return { valueType: 'string', options: RESET_VECTOR_OPTIONS };

    case 'ISA':
      return {
        valueType: 'string',
        options:
          blockType === 'vexriscv'
            ? [
                { value: 'RV32I', label: 'RV32I' },
                { value: 'RV32IM', label: 'RV32IM' },
                { value: 'RV32IMC', label: 'RV32IMC' },
                { value: 'RV32IMAC', label: 'RV32IMAC' },
                { value: 'RV32IMAFDC', label: 'RV32IMAFDC' },
              ]
            : [
                { value: 'RV32I', label: 'RV32I' },
                { value: 'RV32IM', label: 'RV32IM' },
                { value: 'RV32IMC', label: 'RV32IMC' },
                { value: 'RV32IMAC', label: 'RV32IMAC' },
              ],
      };

    case 'Interrupts':
      return {
        valueType: 'string',
        options: [
          { value: '8 lines', label: '8 lines' },
          { value: '16 lines', label: '16 lines' },
          { value: '32 lines', label: '32 lines' },
        ],
      };

    case 'IRQ Mask':
      return {
        valueType: 'string',
        options: [
          { value: '0xFFFFFFFF', label: '0xFFFFFFFF (all)' },
          { value: '0x0000FFFF', label: '0x0000FFFF (0–15)' },
          { value: '0x000000FF', label: '0x000000FF (0–7)' },
          { value: '0x00000000', label: '0x00000000 (none)' },
        ],
      };

    // ---- CRG / GowinPLL ----
    case 'Input Osc (MHz)':
      return {
        valueType: 'number',
        options: [
          { value: '27', label: '27 MHz (Onboard)' },
          { value: '24', label: '24 MHz' },
          { value: '25', label: '25 MHz' },
          { value: '50', label: '50 MHz' },
        ],
      };

    case 'Sys Clock (MHz)':
      return {
        valueType: 'number',
        options: [
          { value: '27', label: '27 MHz' },
          { value: '36', label: '36 MHz' },
          { value: '40', label: '40 MHz' },
          { value: '48', label: '48 MHz' },
          { value: '50', label: '50 MHz' },
          { value: '54', label: '54 MHz' },
          { value: '60', label: '60 MHz' },
          { value: '67', label: '67 MHz' },
          { value: '75', label: '75 MHz' },
          { value: '81', label: '81 MHz' },
        ],
      };

    case 'Reset Active':
      return {
        valueType: 'string',
        options: [
          { value: 'Low (btn_s1)', label: 'Low (btn_s1)' },
          { value: 'High', label: 'High' },
        ],
      };

    case 'Reset Source':
      return {
        valueType: 'string',
        options: [
          { value: 'Pin 3 (S1)', label: 'Pin 3 (S1)' },
          { value: 'Pin 4 (S2)', label: 'Pin 4 (S2)' },
          { value: 'Internal (POR)', label: 'Internal (POR)' },
        ],
      };

    // ---- Wishbone Bus ----
    case 'Address Width':
      return {
        valueType: 'number',
        options: [
          { value: '30', label: '30-bit (4 GiB)' },
          { value: '32', label: '32-bit' },
        ],
      };

    case 'Arbiter':
      return {
        valueType: 'string',
        options: [
          { value: 'Round-Robin', label: 'Round-Robin' },
          { value: 'Priority', label: 'Priority' },
        ],
      };

    // ---- Data Width (Wishbone Bus vs SPI Master/Slave) ----
    case 'Data Width':
      if (blockType === 'spi_master' || blockType === 'spi_slave') {
        return {
          valueType: 'number',
          options: [
            { value: '8', label: '8-bit' },
            { value: '16', label: '16-bit' },
            { value: '32', label: '32-bit' },
          ],
        };
      }
      return {
        valueType: 'number',
        options: [
          { value: '32', label: '32-bit' },
          { value: '64', label: '64-bit' },
        ],
      };

    // ---- Memory Map / ROM / SRAM / Flash / HyperRAM ----
    case 'ROM Size':
      return {
        valueType: 'string',
        options: [
          { value: '8 KB (BRAM)', label: '8 KB (BRAM)' },
          { value: '16 KB (BRAM)', label: '16 KB (BRAM)' },
          { value: '24 KB (BRAM)', label: '24 KB (BRAM)' },
          { value: '32 KB (BRAM)', label: '32 KB (BRAM)' },
          { value: '48 KB (BRAM)', label: '48 KB (BRAM)' },
          { value: '64 KB (BRAM)', label: '64 KB (BRAM)' },
        ],
      };

    case 'SRAM Size':
      return {
        valueType: 'string',
        options: [
          { value: '4 KB (BRAM)', label: '4 KB (BRAM)' },
          { value: '8 KB (BRAM)', label: '8 KB (BRAM)' },
          { value: '16 KB (BRAM)', label: '16 KB (BRAM)' },
          { value: '24 KB (BRAM)', label: '24 KB (BRAM)' },
          { value: '32 KB (BRAM)', label: '32 KB (BRAM)' },
        ],
      };

    case 'SPI Flash XIP':
      return {
        valueType: 'string',
        options: [
          { value: 'Disabled', label: 'Disabled' },
          { value: '1 MB @ 0x20000000', label: '1 MB @ 0x20000000' },
          { value: '2 MB @ 0x20000000', label: '2 MB @ 0x20000000' },
          { value: '4 MB @ 0x20000000', label: '4 MB @ 0x20000000' },
        ],
      };

    case 'Size (Bytes)':
      return {
        valueType: 'number',
        options:
          blockType === 'integrated_sram'
            ? [
                { value: '4096', label: '4 KB (4096 B)' },
                { value: '8192', label: '8 KB (8192 B)' },
                { value: '16384', label: '16 KB (16384 B)' },
                { value: '24576', label: '24 KB (24576 B)' },
                { value: '32768', label: '32 KB (32768 B)' },
              ]
            : [
                { value: '8192', label: '8 KB (8192 B)' },
                { value: '16384', label: '16 KB (16384 B)' },
                { value: '24576', label: '24 KB (24576 B)' },
                { value: '32768', label: '32 KB (32768 B)' },
                { value: '49152', label: '48 KB (49152 B)' },
                { value: '65536', label: '64 KB (65536 B)' },
              ],
      };

    case 'Memory Type':
      return {
        valueType: 'string',
        options: [
          { value: 'BSRAM', label: 'BSRAM' },
          { value: 'Distributed LUT', label: 'Distributed LUT' },
        ],
      };

    case 'Flash Size':
      return {
        valueType: 'string',
        options: [
          { value: '1 MB', label: '1 MB' },
          { value: '2 MB', label: '2 MB' },
          { value: '4 MB', label: '4 MB (32 Mbit)' },
          { value: '8 MB', label: '8 MB' },
          { value: '16 MB', label: '16 MB' },
        ],
      };

    case 'Clock Div':
      return {
        valueType: 'number',
        options: [
          { value: '2', label: '2' },
          { value: '4', label: '4' },
          { value: '8', label: '8' },
          { value: '16', label: '16' },
        ],
      };

    case 'Capacity':
      return {
        valueType: 'string',
        options: [
          { value: '4 MB (32 Mbit)', label: '4 MB (32 Mbit)' },
          { value: '8 MB (64 Mbit)', label: '8 MB (64 Mbit)' },
        ],
      };

    case 'Latency':
      return {
        valueType: 'string',
        options: ['3 cycles', '4 cycles', '5 cycles', '6 cycles', '7 cycles'].map((v) => ({
          value: v,
          label: v,
        })),
      };

    // ---- UART ----
    case 'Baud Rate':
      return {
        valueType: 'number',
        options: [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((v) => ({
          value: String(v),
          label: String(v),
        })),
      };

    case 'FIFO Depth':
      return {
        valueType: 'string',
        options: ['16 bytes', '32 bytes', '64 bytes', '128 bytes', '256 bytes'].map((v) => ({
          value: v,
          label: v,
        })),
      };

    case 'Interrupt Line':
      return { valueType: 'string', options: IRQ_OPTIONS };

    // ---- Timer ----
    case 'Counter Width':
      return {
        valueType: 'string',
        options: [
          { value: '16-bit', label: '16-bit' },
          { value: '32-bit', label: '32-bit' },
          { value: '64-bit', label: '64-bit' },
        ],
      };

    // ---- PWM ----
    case 'Period Width':
    case 'Resolution':
      if (blockType === 'spi_lcd_st7789') {
        return {
          valueType: 'string',
          options: [
            { value: '135x240 (1.14" IPS)', label: '135×240 (1.14" Sipeed SP-LCD)' },
            { value: '240x240 (1.3" IPS)', label: '240×240 (1.3" IPS)' },
            { value: '240x320 (2.0" IPS)', label: '240×320 (2.0" IPS)' },
          ],
        };
      }
      return {
        valueType: 'string',
        options: ['8-bit', '12-bit', '16-bit', '24-bit', '32-bit'].map((v) => ({
          value: v,
          label: v,
        })),
      };

    case 'Default Duty':
      return {
        valueType: 'string',
        options: ['0%', '10%', '25%', '50%', '75%', '90%', '100%'].map((v) => ({
          value: v,
          label: v,
        })),
      };

    // ---- GPIOOut / GPIOIn / GPIOTristate / PMOD ----
    case 'Width (Bits)': {
      const maxW = blockType === 'gpio_in' ? 6 : 8;
      return {
        valueType: 'number',
        options: Array.from({ length: maxW }, (_, i) => {
          const n = i + 1;
          const note =
            blockType === 'gpio_out' && n === 6
              ? ' (all onboard LEDs)'
              : blockType === 'gpio_out' && n > 6
              ? ' (+header)'
              : blockType === 'gpio_in' && n === 2
              ? ' (S1, S2)'
              : blockType === 'gpio_in' && n > 2
              ? ' (+header)'
              : '';
          return { value: String(n), label: `${n}${note}` };
        }),
      };
    }

    case 'Active Polarity':
    case 'Polarity':
      return {
        valueType: 'string',
        options: [
          { value: 'Active-Low', label: 'Active-Low (Tang LEDs)' },
          { value: 'Active-High', label: 'Active-High' },
        ],
        normalize: (raw) => (/high/i.test(String(raw)) ? 'Active-High' : 'Active-Low'),
      };

    case 'Pull Mode':
      return {
        valueType: 'string',
        options: [
          { value: 'UP', label: 'UP' },
          { value: 'DOWN', label: 'DOWN' },
          { value: 'NONE', label: 'NONE' },
        ],
        normalize: (raw) => {
          const upper = String(raw).toUpperCase();
          if (upper.includes('DOWN')) return 'DOWN';
          if (upper.includes('NONE')) return 'NONE';
          return 'UP';
        },
      };

    // ---- SPIMaster / I2CMaster ----
    case 'Max Clock (MHz)':
      return {
        valueType: 'number',
        options: [1, 2, 4, 6.75, 13.5, 27].map((v) => ({
          value: String(v),
          label: `${v} MHz`,
        })),
      };

    case 'Bus Speed':
      return {
        valueType: 'string',
        options: [
          { value: '100 kHz', label: '100 kHz (Standard)' },
          { value: '400 kHz', label: '400 kHz (Fast)' },
          { value: '1 MHz', label: '1 MHz (Fast+)' },
        ],
      };

    case 'SPI Mode':
      return {
        valueType: 'string',
        options: [
          { value: 'Mode 0 (CPOL=0, CPHA=0)', label: 'Mode 0 (CPOL=0, CPHA=0)' },
          { value: 'Mode 1 (CPOL=0, CPHA=1)', label: 'Mode 1 (CPOL=0, CPHA=1)' },
          { value: 'Mode 2 (CPOL=1, CPHA=0)', label: 'Mode 2 (CPOL=1, CPHA=0)' },
          { value: 'Mode 3 (CPOL=1, CPHA=1)', label: 'Mode 3 (CPOL=1, CPHA=1)' },
        ],
      };

    // ---- WS2812 / FreqMeter / Servo / Buzzer / Watchdog / EventManager ----
    case 'Color Order':
      return {
        valueType: 'string',
        options: [
          { value: 'GRB', label: 'GRB (WS2812B)' },
          { value: 'RGB', label: 'RGB (WS2811)' },
          { value: 'GRBW', label: 'GRBW (SK6812)' },
        ],
      };

    case 'Gate Period':
      return {
        valueType: 'string',
        options: ['10 ms', '100 ms', '1 s'].map((v) => ({ value: v, label: v })),
      };

    case 'Frame Rate':
      return {
        valueType: 'string',
        options: ['50 Hz', '100 Hz', '333 Hz'].map((v) => ({ value: v, label: v })),
      };

    case 'Initial Angle':
      return {
        valueType: 'string',
        options: ['0 deg', '45 deg', '90 deg', '135 deg', '180 deg'].map((v) => ({
          value: v,
          label: v,
        })),
      };

    case 'Action':
      return {
        valueType: 'string',
        options: [
          { value: 'System Reset', label: 'System Reset' },
          { value: 'IRQ Only', label: 'IRQ Only' },
        ],
      };

    case 'Edge Mode':
      return {
        valueType: 'string',
        options: [
          { value: 'Rising', label: 'Rising' },
          { value: 'Falling', label: 'Falling' },
        ],
      };

    // ---- Tang Nano 9K Onboard HDMI / MicroSD / I2S / JTAGBone ----
    case 'Mode':
      if (blockType === 'hdmi_video') {
        return {
          valueType: 'string',
          options: [
            { value: 'Text Terminal', label: 'Text Terminal (Console)' },
            { value: 'Colorbars', label: 'Colorbars (Test Pattern)' },
          ],
        };
      }
      if (blockType === 'rgb_lcd_40pin') {
        return {
          valueType: 'string',
          options: [
            { value: 'Colorbars', label: 'Colorbars (Test Pattern)' },
            { value: 'Solid Color', label: 'Solid Color Fill (CSR)' },
            { value: 'Checker Grid', label: 'Checker / Grid Test' },
            { value: 'Border + Crosshair', label: 'Border + Crosshair' },
          ],
        };
      }
      if (blockType === 'spi_lcd_st7789') {
        return {
          valueType: 'string',
          options: [
            { value: 'RGB Stripes', label: 'RGB Stripes (Blue / Green / Red)' },
            { value: 'Colorbars', label: 'Colorbars (8-color)' },
            { value: 'Solid Color', label: 'Solid Color Fill (CSR)' },
            { value: 'Checker Grid', label: 'Checker / Grid Test' },
          ],
        };
      }
      return null;

    case 'Timings':
      if (blockType === 'rgb_lcd_40pin') {
        return {
          valueType: 'string',
          options: [
            { value: '480x272@60Hz (4.3" TN)', label: '480×272 @ 60Hz (4.3" TN, 9 MHz)' },
            { value: '800x480@60Hz (5" TN)', label: '800×480 @ 60Hz (5" TN, 33 MHz)' },
          ],
        };
      }
      return {
        valueType: 'string',
        options: [
          { value: '640x480@60Hz', label: '640x480 @ 60Hz (Recommended)' },
          { value: '800x600@60Hz', label: '800x600 @ 60Hz' },
        ],
      };

    case 'Color Format':
      return {
        valueType: 'string',
        options: [
          { value: 'RGB565 (16-bit)', label: 'RGB565 (16-bit, Tang Nano 9K)' },
        ],
      };

    case 'Backlight':
      return {
        valueType: 'string',
        options: [
          { value: 'On (P86 High)', label: 'On (P86 High)' },
          { value: 'Off (CSR Controlled)', label: 'Off (CSR Controlled)' },
        ],
      };

    case 'Sync Polarity':
      return {
        valueType: 'string',
        options: [
          { value: 'Active Low', label: 'Active Low (Standard TN)' },
          { value: 'Active High', label: 'Active High' },
        ],
      };

    case 'SPI Clock (MHz)':
      if (blockType === 'spi_lcd_st7789') {
        return {
          valueType: 'number',
          options: [4, 8, 12, 18, 27].map((v) => ({
            value: String(v),
            label: `${v} MHz`,
          })),
        };
      }
      return {
        valueType: 'number',
        options: [1, 2, 4, 8, 12].map((v) => ({
          value: String(v),
          label: `${v} MHz`,
        })),
      };

    case 'Driver IC':
      return {
        valueType: 'string',
        options: [
          { value: 'ST7789V / ST7789VW', label: 'ST7789V / ST7789VW' },
          { value: 'ST7789P3', label: 'ST7789P3' },
        ],
      };

    case 'Rotation':
      return {
        valueType: 'string',
        options: [
          { value: 'Landscape (240×135)', label: 'Landscape (240×135)' },
          { value: 'Portrait (135×240)', label: 'Portrait (135×240)' },
          { value: 'Landscape Flipped', label: 'Landscape Flipped (180°)' },
          { value: 'Portrait Flipped', label: 'Portrait Flipped (180°)' },
        ],
      };

    case 'Color Inversion':
      return {
        valueType: 'string',
        options: [
          { value: 'On (IPS Standard)', label: 'On (IPS Standard · INVON 0x21)' },
          { value: 'Off', label: 'Off (INVOFF 0x20)' },
        ],
      };

    case 'Sample Rate':
      return {
        valueType: 'string',
        options: ['16 kHz', '22.05 kHz', '44.1 kHz', '48 kHz'].map((v) => ({
          value: v,
          label: v,
        })),
      };

    case 'Chain':
      return {
        valueType: 'number',
        options: [
          { value: '1', label: '1 (Default)' },
          { value: '2', label: '2' },
        ],
      };

    // ---- Custom CSR ----
    case 'Width':
      return {
        valueType: 'string',
        options:
          blockType === 'timer'
            ? [
                { value: '16-bit', label: '16-bit' },
                { value: '32-bit', label: '32-bit' },
                { value: '64-bit', label: '64-bit' },
              ]
            : BIT_WIDTH_STR_OPTIONS,
      };

    case 'Register Width':
      return { valueType: 'number', options: BIT_WIDTH_NUM_OPTIONS };

    case 'Ctrl Offset':
    case 'Status Offset':
      return { valueType: 'string', options: CSR_OFFSET_OPTIONS };

    // ---- Physical I/O ----
    case 'Package Pin':
      if (blockType === 'led') {
        return {
          valueType: 'string',
          options: TANG_NANO_9K_LED_PIN_OPTIONS,
          normalize: (raw) => String(raw).replace(/[^0-9]/g, '') || '14',
        };
      }
      if (blockType === 'button') {
        return {
          valueType: 'string',
          options: TANG_NANO_9K_BTN_PIN_OPTIONS,
          normalize: (raw) => String(raw).replace(/[^0-9]/g, '') || '4',
        };
      }
      return {
        valueType: 'string',
        options: TANG_NANO_9K_ALL_PINS,
        normalize: (raw) => String(raw).replace(/[^0-9]/g, '') || '25',
      };

    case 'IO Standard':
      return {
        valueType: 'string',
        options: [
          { value: 'LVCMOS18', label: 'LVCMOS18' },
          { value: 'LVCMOS33', label: 'LVCMOS33' },
        ],
      };

    case 'Direction':
      return {
        valueType: 'string',
        options: [
          { value: 'in', label: 'in' },
          { value: 'out', label: 'out' },
          { value: 'inout', label: 'inout' },
        ],
      };

    default:
      return null;
  }
}
