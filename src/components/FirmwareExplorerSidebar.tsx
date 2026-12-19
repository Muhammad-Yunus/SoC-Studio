import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  Lock,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { FirmwareFile } from '../types/soc.ts';

interface FirmwareExplorerSidebarProps {
  projectSlug: string;
  files: FirmwareFile[];
  activePath: string;
  dirtyPaths: Set<string>;
  usingRealCsr: boolean;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => Promise<void>;
  onDeleteFile: (path: string) => Promise<void>;
  onSyncHeaders: () => Promise<void>;
}

interface TreeNode {
  name: string;
  fullPath: string;
  isDir: boolean;
  children: TreeNode[];
  file?: FirmwareFile;
}

function buildTree(files: FirmwareFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const file of files) {
    const parts = file.path.split('/');
    let level = root;
    let current = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      current = current ? `${current}/${part}` : part;
      const isLast = i === parts.length - 1;
      let node = level.find((n) => n.name === part && n.isDir === !isLast);
      if (!node) {
        node = {
          name: part,
          fullPath: current,
          isDir: !isLast,
          children: [],
          file: isLast ? file : undefined,
        };
        level.push(node);
      }
      if (!isLast) level = node.children;
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) if (n.isDir) sortNodes(n.children);
  };
  sortNodes(root);
  return root;
}

function fileIconColor(file?: FirmwareFile): string {
  switch (file?.language) {
    case 'c':
      return 'text-[#1D4ED8]';
    case 'header':
      return 'text-[#7C3AED]';
    case 'asm':
      return 'text-[#B45309]';
    case 'ld':
      return 'text-[#059669]';
    case 'makefile':
      return 'text-[#C43E3E]';
    default:
      return 'text-slate-500';
  }
}

export const FirmwareExplorerSidebar: React.FC<FirmwareExplorerSidebarProps> = ({
  projectSlug,
  files,
  activePath,
  dirtyPaths,
  usingRealCsr,
  collapsed,
  onToggleCollapse,
  onSelectFile,
  onCreateFile,
  onDeleteFile,
  onSyncHeaders,
}) => {
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(
    () => new Set(['src', 'include', 'include/generated']),
  );
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState('src/');
  const [syncing, setSyncing] = useState(false);

  const tree = useMemo(() => buildTree(files), [files]);

  if (collapsed) {
    return (
      <aside className="w-[34px] bg-[#FAFAFC] border-r border-[#E2E4E8] flex flex-col items-center py-2 shrink-0 select-none">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Expand Firmware Explorer"
          className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const handleSubmitNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newPath.trim();
    if (!cleaned || cleaned.endsWith('/')) return;
    await onCreateFile(cleaned);
    setCreating(false);
    setNewPath('src/');
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncHeaders();
    } finally {
      setSyncing(false);
    }
  };

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const padLeft = 10 + depth * 12;
    if (node.isDir) {
      const open = expandedDirs.has(node.fullPath);
      return (
        <div key={`dir_${node.fullPath}`}>
          <button
            type="button"
            onClick={() => toggleDir(node.fullPath)}
            style={{ paddingLeft: `${padLeft}px` }}
            className="w-full pr-2 py-[4px] flex items-center gap-1.5 text-[11.5px] text-slate-700 hover:bg-slate-100 transition-colors"
          >
            {open ? (
              <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
            )}
            {open ? (
              <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            )}
            <span className="font-mono-tech truncate">{node.name}</span>
          </button>
          {open && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const active = activePath === node.fullPath;
    const isDirty = dirtyPaths.has(node.fullPath);
    const isReadonly = Boolean(node.file?.readonly);
    const Icon =
      node.file?.language === 'c' || node.file?.language === 'header' || node.file?.language === 'asm'
        ? FileCode2
        : FileText;

    return (
      <div
        key={`file_${node.fullPath}`}
        className={`group flex items-center justify-between pr-1.5 transition-colors ${
          active ? 'bg-[#FEF2F2] text-[#C43E3E] font-medium' : 'text-slate-700 hover:bg-slate-100'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectFile(node.fullPath)}
          style={{ paddingLeft: `${padLeft + 14}px` }}
          className="flex-1 py-[4px] flex items-center gap-1.5 text-[11.5px] min-w-0 text-left"
        >
          <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#C43E3E]' : fileIconColor(node.file)}`} />
          <span className="font-mono-tech truncate">{node.name}</span>
          {isDirty && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#CE3B34] shrink-0" title="Unsaved changes" />
          )}
        </button>
        <div className="flex items-center gap-0.5 shrink-0">
          {isReadonly ? (
            <span title="Auto-synced from SoC Design">
              <Lock className="w-2.5 h-2.5 text-slate-400" />
            </span>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void onDeleteFile(node.fullPath);
              }}
              title={`Delete ${node.name}`}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded-[2px] text-slate-400 hover:text-red-600 hover:bg-red-50 transition-opacity"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <aside className="w-[232px] bg-[#FAFAFC] border-r border-[#E2E4E8] flex flex-col shrink-0 select-none overflow-hidden">
      {/* Header matching BlockLibrarySidebar */}
      <div className="h-[36px] px-3 flex items-center justify-between border-b border-[#ECEEF2] shrink-0">
        <span className="text-[12.5px] font-semibold text-slate-800 truncate">Explorer</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setCreating((v) => !v);
              setNewPath('src/');
            }}
            title="New C/H file"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <FilePlus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            title="Sync soc_config.h & generated/csr.h from SoC Design"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Collapse Explorer"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Inline project root label (Vivado -> SDK hierarchy cue) */}
      <div className="px-2.5 py-1.5 border-b border-[#ECEEF2] bg-white flex items-center justify-between gap-1.5">
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
            SDK Sub-Project
          </div>
          <div className="font-mono-tech text-[11px] font-semibold text-slate-800 truncate" title={`${projectSlug}/firmware`}>
            {projectSlug}/firmware
          </div>
        </div>
      </div>

      {/* Optional New File inline input */}
      {creating && (
        <form onSubmit={(e) => void handleSubmitNewFile(e)} className="px-2 py-1.5 border-b border-[#ECEEF2] bg-[#FEF2F2]/60 space-y-1">
          <input
            type="text"
            autoFocus
            value={newPath}
            onChange={(e) => setNewPath(e.target.value)}
            placeholder="src/led.c or include/led.h"
            className="w-full px-2 py-1 text-[11px] font-mono-tech bg-white border border-[#CE3B34] rounded-[3px] focus:outline-none"
          />
          <div className="flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-1.5 py-0.5 text-[10.5px] text-slate-600 hover:text-slate-900"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-2 py-0.5 text-[10.5px] bg-[#CE3B34] text-white rounded-[3px] hover:bg-[#B32F29]"
            >
              Create
            </button>
          </div>
        </form>
      )}

      {/* File Tree */}
      <div className="flex-1 overflow-y-auto py-1">
        {tree.map((node) => renderNode(node, 0))}
      </div>

      {/* Compact CSR Header Source Footer */}
      <div className="px-2.5 py-2 border-t border-[#ECEEF2] bg-white text-[10.5px] text-slate-500">
        <div className="font-medium text-slate-700">
          CSR Header: {usingRealCsr ? 'LiteX Build Output' : 'Schematic Fallback'}
        </div>
        <div className="text-[10px] text-slate-400">
          {usingRealCsr
            ? 'Synced from generated/csr.h'
            : 'Run Build SoC to pull exact CSR addresses'}
        </div>
      </div>
    </aside>
  );
};
