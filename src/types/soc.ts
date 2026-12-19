export type BlockCategory = 'core' | 'memory' | 'peripheral' | 'custom_csr' | 'io';

export type BlockType =
  | 'picorv32'
  | 'vexriscv'
  | 'crg_pll'
  | 'wishbone_bus'
  | 'memory_map'
  | 'integrated_rom'
  | 'integrated_sram'
  | 'spi_flash_xip'
  | 'hyperram'
  | 'uart'
  | 'timer'
  | 'pwm'
  | 'gpio_out'
  | 'gpio_in'
  | 'spi_master'
  | 'i2c_master'
  | 'csr_storage'
  | 'csr_status'
  | 'tang_nano_pin'
  | 'led'
  | 'button';

export type HeaderColor = 'yellow' | 'blue' | 'purple' | 'green' | 'orange';

export interface SchematicPort {
  id: string;
  name: string;
  side: 'left' | 'right' | 'top' | 'bottom';
  kind: 'wishbone_master' | 'wishbone_slave' | 'clock' | 'reset' | 'irq' | 'io' | 'csr' | 'signal';
  pinRef?: string;
}

export interface SchematicBlock {
  id: string;
  projectId: number;
  blockType: BlockType;
  category: BlockCategory;
  headerColor: HeaderColor;
  title: string;
  instanceName: string;
  subtitle?: string;
  badgeText?: string;
  bodyLines?: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  properties: Record<string, string | number | boolean>;
  ports: SchematicPort[];
}

export interface SchematicNet {
  id: string;
  projectId: number;
  name: string;
  netType: 'wishbone' | 'irq' | 'clock' | 'signal' | 'pin';
  fromBlockId: string;
  fromPortId: string;
  toBlockId: string;
  toPortId: string;
}

export interface PinMapping {
  id: string;
  projectId: number;
  blockId: string;
  signalName: string;
  pinLabel: string;
  gpioName: string;
  packagePin: string;
  ioStandard: string;
  direction: 'out' | 'in' | 'inout';
  side: 'left' | 'right';
  boardY: number;
  iconKind: 'uart' | 'pwm' | 'led' | 'gpio';
}

export interface Project {
  id: number;
  name: string;
  slug: string;
  targetBoard: string;
  targetFpga: string;
  sysClkHz: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectCanvasPayload {
  project: Project;
  blocks: SchematicBlock[];
  nets: SchematicNet[];
  pinMappings: PinMapping[];
}

export interface GeneratedFile {
  path: string;
  language: 'python' | 'c' | 'json' | 'cst';
  content: string;
  description: string;
}

export interface DepCheckItem {
  id: string;
  name: string;
  category: 'LiteX & Boards' | 'Gowin FPGA Toolchain' | 'RISC-V Toolchain' | 'Build Essentials';
  command: string;
  available: boolean;
  version: string | null;
  requiredFor: string;
}

export interface DepCheckReport {
  checkedAt: string;
  platform: string;
  allReady: boolean;
  items: DepCheckItem[];
}

export interface BuildLogEntry {
  id: string;
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'info' | 'success' | 'warn';
  message: string;
}

export interface BuildResult {
  jobId: number;
  mode: 'build_soc' | 'flash_jtag' | 'generate_script';
  simulated: boolean;
  status: 'succeeded' | 'failed';
  logs: BuildLogEntry[];
  generatedFiles?: GeneratedFile[];
}

export interface LibraryCatalogItem {
  blockType: BlockType;
  category: BlockCategory;
  headerColor: HeaderColor;
  label: string;
  defaultInstancePrefix: string;
  description: string;
  defaultWidth: number;
  defaultHeight: number;
  defaultProperties: Record<string, string | number | boolean>;
  defaultPorts: SchematicPort[];
  subtitle?: string;
  badgeText?: string;
  bodyLines?: string[];
}

export type WorkspaceMode = 'soc' | 'firmware';

export type FirmwareLanguage = 'c' | 'header' | 'asm' | 'ld' | 'makefile' | 'text';

export interface FirmwareFile {
  path: string;
  language: FirmwareLanguage;
  content: string;
  readonly: boolean;
  updatedAt?: string;
}

export interface FirmwareDiagnostic {
  severity: 'error' | 'warning' | 'info';
  source: 'lint' | 'gcc';
  file: string;
  line: number;
  column?: number;
  code: string;
  message: string;
}

export interface FirmwareMemoryUsage {
  text: number;
  data: number;
  bss: number;
  totalUsed: number;
  sramSize: number;
  binSize: number;
}

export interface FirmwareBuildResult {
  status: 'succeeded' | 'failed';
  memory?: FirmwareMemoryUsage;
  diagnostics: FirmwareDiagnostic[];
  elfExists: boolean;
  binExists: boolean;
  usingRealCsr: boolean;
}

