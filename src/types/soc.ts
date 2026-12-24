export type BlockCategory = 'core' | 'memory' | 'peripheral' | 'custom_csr' | 'io';

export type BlockType =
  | 'picorv32'
  | 'vexriscv'
  | 'serv'
  | 'femtorv'
  | 'crg_pll'
  | 'wishbone_bus'
  | 'identifier'
  | 'watchdog'
  | 'memory_map'
  | 'integrated_rom'
  | 'integrated_sram'
  | 'spi_flash_xip'
  | 'hyperram'
  | 'spi_sdcard'
  | 'uart'
  | 'uart_aux'
  | 'timer'
  | 'pwm'
  | 'gpio_out'
  | 'gpio_in'
  | 'gpio_bidir'
  | 'spi_master'
  | 'spi_slave'
  | 'i2c_master'
  | 'i2c_slave'
  | 'i2s_audio'
  | 'hdmi_video'
  | 'rgb_lcd_40pin'
  | 'spi_lcd_st7789'
  | 'ws2812'
  | 'rgb_led'
  | 'encoder'
  | 'freq_meter'
  | 'buzzer'
  | 'servo'
  | 'csr_storage'
  | 'csr_status'
  | 'csr_event'
  | 'dna_id'
  | 'jtagbone'
  | 'tang_nano_pin'
  | 'led'
  | 'button'
  | 'pmod_8'
  | 'uart_bridge';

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
  iconKind: 'uart' | 'pwm' | 'led' | 'gpio' | 'spi' | 'i2c' | 'irq';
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

export interface WishboneBusConfig {
  autoFit: boolean;
  padding: number;
  manualLength: number | null;
}

export interface WishboneBusMetrics {
  startX: number;
  endX: number;
  currentLength: number;
  compactStart: number;
  compactEnd: number;
  compactLength: number;
  attachedPorts: number;
}

export interface SerialPortInfo {
  port: string;
  description?: string;
  hwid?: string;
  isFpgaLikely?: boolean;
}

export type BuildCacheStage = 'cached' | 'pack' | 'pnr_pack' | 'full';

export type StageReadiness = 'ready' | 'pending' | 'changed' | 'missing';

export interface BuildCacheStatus {
  hasCache: boolean;
  lastStage: BuildCacheStage | null;
  lastDurationSec: number | null;
  updatedAt: string | null;
  nextStage: BuildCacheStage;
  nextReason: string;
  stages: {
    rtl: StageReadiness;
    synthesis: StageReadiness;
    pnr: StageReadiness;
    bitstream: StageReadiness;
  };
  bitstreamSize: number;
}

export type ProjectPresetId =
  | 'picorv32'
  | 'vexriscv'
  | 'hdmi_console'
  | 'maker_sensors'
  | 'robotics_motion'
  | 'audio_comms'
  | 'ultra_compact_serv'
  | 'full_lab_vexriscv';

export interface ProjectPresetInfo {
  id: ProjectPresetId;
  label: string;
  shortLabel: string;
  cpu: 'picorv32' | 'vexriscv' | 'serv' | 'femtorv';
  sysClkHz: number;
  description: string;
  highlights: string[];
  suggestedSlug: string;
}

export type VersionScope = 'soc' | 'firmware';

export interface ProjectVersion {
  id: number;
  projectId: number;
  scope: VersionScope;
  versionTag: string;
  label: string;
  note: string;
  fileName: string;
  itemCount: number;
  createdAt: string;
  fileExists?: boolean;
}


