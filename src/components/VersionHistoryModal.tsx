import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FolderOpen,
  History,
  Layers,
  RotateCcw,
  Save,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectVersion, VersionScope } from '../types/soc.ts';

interface VersionHistoryModalProps {
  open: boolean;
  projectId: number;
  projectSlug: string;
  initialScope: VersionScope;
  onClose: () => void;
  onSaveVersion: (scope: VersionScope, label: string, note: string) => Promise<ProjectVersion>;
  onRestoreVersion: (version: ProjectVersion) => Promise<void>;
  onDeleteVersion: (version: ProjectVersion) => Promise<void>;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  open,
  projectId,
  projectSlug,
  initialScope,
  onClose,
  onSaveVersion,
  onRestoreVersion,
  onDeleteVersion,
}) => {
  const [scope, setScope] = useState<VersionScope>(initialScope);
  const [versions, setVersions] = useState<ProjectVersion[]>([]);
  const [folders, setFolders] = useState<{ soc: string; firmware: string }>({
    soc: `.workspace/${projectSlug}/versions/soc/`,
    firmware: `.workspace/${projectSlug}/versions/firmware/`,
  });
  const [loading, setLoading] = useState(false);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmRestoreId, setConfirmRestoreId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const activeProjectRef = useRef(projectId);
  const isOpenRef = useRef(open);
  activeProjectRef.current = projectId;
  isOpenRef.current = open;

  useEffect(() => {
    if (open) {
      setScope(initialScope);
      setConfirmRestoreId(null);
      setError('');
    }
  }, [open, initialScope, projectId]);

  const fetchVersions = useCallback(async () => {
    const reqProjectId = projectId;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/projects/${reqProjectId}/versions`);
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? `Failed to load versions (HTTP ${res.status})`);
      }
      const data = (await res.json()) as {
        versions?: ProjectVersion[];
        folders?: { soc: string; firmware: string };
      };
      if (!isOpenRef.current || activeProjectRef.current !== reqProjectId) return;
      setVersions(Array.isArray(data.versions) ? data.versions : []);
      if (data.folders) setFolders(data.folders);
    } catch (err) {
      if (!isOpenRef.current || activeProjectRef.current !== reqProjectId) return;
      setError((err as Error).message);
    } finally {
      if (isOpenRef.current && activeProjectRef.current === reqProjectId) {
        setLoading(false);
      }
    }
  }, [projectId]);

  useEffect(() => {
    if (open) {
      void fetchVersions();
    }
  }, [open, fetchVersions]);

  if (!open) return null;

  const filtered = versions.filter((v) => v.scope === scope);
  const socCount = versions.filter((v) => v.scope === 'soc').length;
  const fwCount = versions.filter((v) => v.scope === 'firmware').length;
  const activeFolder = scope === 'soc' ? folders.soc : folders.firmware;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setError('Enter a short label for this version checkpoint.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const created = await onSaveVersion(scope, cleanLabel, note.trim());
      setVersions((prev) => [created, ...prev]);
      setLabel('');
      setNote('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (v: ProjectVersion) => {
    setBusyId(v.id);
    setError('');
    try {
      await onRestoreVersion(v);
      setConfirmRestoreId(null);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (v: ProjectVersion) => {
    setBusyId(v.id);
    setError('');
    try {
      await onDeleteVersion(v);
      setVersions((prev) => prev.filter((item) => item.id !== v.id));
      if (confirmRestoreId === v.id) setConfirmRestoreId(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
      <div className="w-full max-w-[580px] max-h-[85vh] bg-white border border-[#D8DCE3] rounded-[6px] shadow-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-[46px] px-4 border-b border-[#ECEEF2] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-[#CE3B34] shrink-0" />
            <h2 className="text-[14px] font-semibold text-slate-900 truncate">
              Version History — <span className="font-mono-tech">{projectSlug}</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[4px] text-slate-500 hover:bg-slate-100"
            aria-label="Close version history"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Separated Scope Tabs */}
        <div className="px-4 pt-3 pb-2 border-b border-[#ECEEF2] bg-[#FAFAFC] shrink-0 space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                setScope('soc');
                setConfirmRestoreId(null);
                setError('');
              }}
              className={`h-[34px] px-3 rounded-[4px] border text-[12px] font-medium flex items-center justify-center gap-2 transition-colors ${
                scope === 'soc'
                  ? 'border-[#CE3B34] bg-[#FEF2F2] text-[#C43E3E]'
                  : 'border-[#D8DCE3] bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>SoC Design ({socCount})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('firmware');
                setConfirmRestoreId(null);
                setError('');
              }}
              className={`h-[34px] px-3 rounded-[4px] border text-[12px] font-medium flex items-center justify-center gap-2 transition-colors ${
                scope === 'firmware'
                  ? 'border-[#CE3B34] bg-[#FEF2F2] text-[#C43E3E]'
                  : 'border-[#D8DCE3] bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <TerminalSquare className="w-3.5 h-3.5 shrink-0" />
              <span>Firmware ({fwCount})</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono-tech truncate">
            <FolderOpen className="w-3.5 h-3.5 shrink-0 text-slate-400" />
            <span className="truncate">{activeFolder}</span>
          </div>
        </div>

        {/* Save New Version Form */}
        <form onSubmit={handleSave} className="px-4 py-3 border-b border-[#ECEEF2] bg-white space-y-2 shrink-0">
          <div className="text-[11.5px] font-semibold text-slate-700">
            Save New {scope === 'soc' ? 'SoC Design' : 'Firmware'} Version
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={80}
              placeholder={
                scope === 'soc'
                  ? 'e.g. Working UART + PWM pinout'
                  : 'e.g. Blink + UART echo verified'
              }
              className="flex-1 h-[32px] px-2.5 text-[12px] border border-[#D8DCE3] rounded-[4px] focus:outline-none focus:border-[#CE3B34]"
            />
            <button
              type="submit"
              disabled={saving}
              className="h-[32px] px-3 bg-[#CE3B34] hover:bg-[#B8322C] disabled:opacity-60 text-white text-[12px] font-medium rounded-[4px] flex items-center gap-1.5 shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Version'}</span>
            </button>
          </div>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={300}
            placeholder="Optional note (what changed, tested status, etc.)"
            className="w-full h-[28px] px-2.5 text-[11.5px] border border-[#E2E4E8] rounded-[4px] text-slate-700 focus:outline-none focus:border-[#CE3B34]"
          />
          {error && <div className="text-[11.5px] text-red-600">{error}</div>}
        </form>

        {/* Saved Versions List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 min-h-[160px]">
          {loading ? (
            <div className="text-[12px] text-slate-400 py-8 text-center">Loading saved versions...</div>
          ) : filtered.length === 0 ? (
            <div className="text-[12px] text-slate-500 py-8 text-center leading-relaxed">
              No {scope === 'soc' ? 'SoC Design' : 'Firmware'} versions saved yet.
              <div className="text-[11px] text-slate-400 mt-1">
                {scope === 'soc'
                  ? 'Saving a SoC version snapshots blocks, nets, and pin mappings without changing firmware.'
                  : 'Saving a Firmware version snapshots source & header files without changing SoC schematic.'}
              </div>
            </div>
          ) : (
            filtered.map((v) => {
              const isConfirming = confirmRestoreId === v.id;
              const isBusy = busyId === v.id;
              const fileMissing = v.fileExists === false;
              return (
                <div
                  key={v.id}
                  className={`border rounded-[4px] p-2.5 space-y-1.5 ${
                    fileMissing
                      ? 'border-amber-200 bg-amber-50/40'
                      : 'border-[#E2E4E8] hover:border-slate-300 bg-white'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tech text-[11.5px] font-semibold text-[#C43E3E] shrink-0">
                          {v.versionTag}
                        </span>
                        <span className="text-[12.5px] font-medium text-slate-900 truncate">
                          {v.label}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono-tech text-slate-500 mt-0.5">
                        {v.itemCount} {v.scope === 'soc' ? 'blocks' : 'files'} · {v.createdAt} · {v.fileName}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {!isConfirming ? (
                        <button
                          type="button"
                          disabled={isBusy || fileMissing}
                          title={fileMissing ? 'Snapshot file missing on disk' : `Load ${v.versionTag}`}
                          onClick={() => setConfirmRestoreId(v.id)}
                          className="h-[26px] px-2.5 border border-[#D8DCE3] hover:border-[#CE3B34] hover:text-[#C43E3E] disabled:opacity-45 disabled:hover:border-[#D8DCE3] disabled:hover:text-slate-700 rounded-[4px] text-[11.5px] font-medium text-slate-700 flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Load</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRestore(v)}
                            className="h-[26px] px-2 bg-[#CE3B34] hover:bg-[#B8322C] text-white rounded-[4px] text-[11px] font-medium"
                          >
                            {isBusy ? 'Loading...' : 'Confirm Load'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmRestoreId(null)}
                            className="h-[26px] px-2 border border-[#D8DCE3] rounded-[4px] text-[11px] text-slate-600 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(v)}
                        title="Delete saved version"
                        aria-label={`Delete ${v.versionTag}`}
                        className="h-[26px] w-[26px] flex items-center justify-center rounded-[4px] text-slate-400 hover:text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {fileMissing && (
                    <div className="flex items-center gap-1.5 text-[11px] text-amber-800">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Snapshot file is missing on disk — delete this entry to clean up.</span>
                    </div>
                  )}
                  {v.note && (
                    <div className="text-[11.5px] text-slate-600 leading-snug">{v.note}</div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
