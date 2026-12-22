import type {
  SchematicBlock,
  SchematicNet,
  WishboneBusConfig,
  WishboneBusMetrics,
} from '../types/soc.ts';

export const BUS_Y = 276;
export const DEFAULT_BUS_START_X = 68;
export const DEFAULT_BUS_END_X = 996;
export const MIN_BUS_LENGTH = 120;
export const MAX_BUS_PADDING = 240;

export const DEFAULT_WISHBONE_BUS_CONFIG: WishboneBusConfig = {
  autoFit: true,
  padding: 48,
  manualLength: null,
};

export function isCpuBlockType(blockType: SchematicBlock['blockType']): boolean {
  return (
    blockType === 'picorv32' ||
    blockType === 'vexriscv' ||
    blockType === 'serv' ||
    blockType === 'femtorv'
  );
}

export function getEffectiveBlockHeight(block: SchematicBlock): number {
  if (isCpuBlockType(block.blockType)) {
    return Math.max(block.height, 152);
  }
  if (block.blockType === 'csr_storage' || block.blockType === 'csr_status') {
    return Math.max(block.height, 126);
  }
  return block.height;
}

export function getEffectivePortSide(
  block: SchematicBlock,
  port: SchematicBlock['ports'][number],
): SchematicBlock['ports'][number]['side'] {
  if (
    isCpuBlockType(block.blockType) &&
    (port.id === 'wb_master' || port.id === 'interrupts')
  ) {
    return 'left';
  }
  return port.side;
}

export function getPortYOffsetInBody(block: SchematicBlock, portId: string): number {
  const port = block.ports.find((p) => p.id === portId);
  if (!port) return 40;
  const effH = getEffectiveBlockHeight(block);
  const effSide = getEffectivePortSide(block, port);

  if (isCpuBlockType(block.blockType)) {
    if (port.id === 'interrupts') return 54;
    if (port.id === 'wb_master') return 76;
  }

  if (block.blockType === 'csr_storage' || block.blockType === 'csr_status') {
    if (port.id === 'wb_slave') return 42;
    if (port.id === 'ctrl_reg') return 54;
    if (port.id === 'status_reg') return 74;
  }

  const sameSide = block.ports.filter((p) => getEffectivePortSide(block, p) === effSide);
  const idx = Math.max(0, sameSide.findIndex((p) => p.id === portId));
  const bodyStart = block.subtitle ? 40 : 28;
  const bodyEndReserve = block.badgeText ? 34 : 14;
  const avail = Math.max(26, effH - 26 - bodyStart - bodyEndReserve);
  if (sameSide.length === 1) {
    return Math.round(bodyStart + avail / 2);
  }
  return Math.round(bodyStart + (avail / (sameSide.length - 1)) * idx);
}

export function getPortPosition(
  block: SchematicBlock,
  portId: string,
): { x: number; y: number } {
  const effH = getEffectiveBlockHeight(block);
  const port = block.ports.find((p) => p.id === portId);
  if (!port) {
    return { x: block.x + block.width / 2, y: block.y + effH / 2 };
  }
  const effSide = getEffectivePortSide(block, port);
  if (effSide === 'bottom') {
    return { x: block.x + block.width / 2, y: block.y + effH };
  }
  if (effSide === 'top') {
    return { x: block.x + block.width / 2, y: block.y };
  }
  const py = block.y + 26 + getPortYOffsetInBody(block, portId);
  return {
    x: effSide === 'left' ? block.x : block.x + block.width,
    y: py,
  };
}

export function computeIrqAndCpuTapX(blocks: SchematicBlock[]): {
  irqTrunkX: number;
  cpuWbTapX: number;
  irqBusHighwayY: number;
} {
  const uartBlk = blocks.find((b) => b.blockType === 'uart');
  const cpuBlk = blocks.find((b) => isCpuBlockType(b.blockType));
  const irqTrunkX =
    uartBlk && cpuBlk
      ? Math.min(cpuBlk.x - 20, uartBlk.x + uartBlk.width + 8)
      : 252;
  const cpuWbTapX = cpuBlk ? Math.max(irqTrunkX + 10, cpuBlk.x - 10) : 262;
  return { irqTrunkX, cpuWbTapX, irqBusHighwayY: BUS_Y + 26 };
}

export function computeWishboneBusMetrics(
  blocks: SchematicBlock[],
  nets: SchematicNet[],
  config: WishboneBusConfig,
): WishboneBusMetrics {
  const { cpuWbTapX } = computeIrqAndCpuTapX(blocks);
  const busNets = nets.filter(
    (n) => n.fromBlockId === 'bus_wishbone' || n.toBlockId === 'bus_wishbone',
  );

  const tapXs: number[] = [];
  for (const net of busNets) {
    const fromBus = net.fromBlockId === 'bus_wishbone';
    const blkId = fromBus ? net.toBlockId : net.fromBlockId;
    const portId = fromBus ? net.toPortId : net.fromPortId;
    const blk = blocks.find((b) => b.id === blkId);
    if (!blk) continue;

    const p = getPortPosition(blk, portId);
    const port = blk.ports.find((pt) => pt.id === portId);
    const effSide = port ? getEffectivePortSide(blk, port) : 'left';
    const isCpuMaster = isCpuBlockType(blk.blockType) && portId === 'wb_master';

    if (effSide === 'bottom' || effSide === 'top') {
      tapXs.push(p.x);
    } else if (effSide === 'right') {
      tapXs.push(p.x + 16);
    } else if (isCpuMaster) {
      tapXs.push(cpuWbTapX);
    } else {
      tapXs.push(p.x - 16);
    }
  }

  let compactStart: number;
  let compactEnd: number;
  if (tapXs.length === 0) {
    compactStart = DEFAULT_BUS_START_X;
    compactEnd = DEFAULT_BUS_END_X;
  } else {
    const rawMin = Math.round(Math.min(...tapXs));
    const rawMax = Math.round(Math.max(...tapXs));
    if (rawMax - rawMin < MIN_BUS_LENGTH) {
      const center = Math.round((rawMin + rawMax) / 2);
      compactStart = center - Math.floor(MIN_BUS_LENGTH / 2);
      compactEnd = compactStart + MIN_BUS_LENGTH;
    } else {
      compactStart = rawMin;
      compactEnd = rawMax;
    }
  }

  const compactLength = Math.max(MIN_BUS_LENGTH, Math.round(compactEnd - compactStart));
  const safePadding = Math.max(0, Math.min(MAX_BUS_PADDING, Math.round(config.padding || 0)));

  let startX: number;
  let endX: number;
  if (config.autoFit || config.manualLength === null) {
    startX = compactStart - safePadding;
    endX = compactEnd + safePadding;
  } else {
    const desiredLen = Math.max(compactLength, Math.round(config.manualLength));
    const extra = desiredLen - compactLength;
    const extraLeft = Math.floor(extra / 2);
    startX = compactStart - extraLeft;
    endX = startX + desiredLen;
  }

  // Always guarantee the invariant: never shorter than outermost connected taps
  if (startX > compactStart) startX = compactStart;
  if (endX < compactEnd) endX = compactEnd;

  return {
    startX: Math.round(startX),
    endX: Math.round(endX),
    currentLength: Math.round(endX - startX),
    compactStart,
    compactEnd,
    compactLength,
    attachedPorts: tapXs.length,
  };
}
