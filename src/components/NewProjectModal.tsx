import React, { useState } from 'react';
import { X } from 'lucide-react';
import { PROJECT_PRESETS } from '../lib/presets.ts';
import type { ProjectPresetId } from '../types/soc.ts';

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, preset: ProjectPresetId) => Promise<void>;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  open,
  onClose,
  onCreate,
}) => {
  const [preset, setPreset] = useState<ProjectPresetId>('picorv32');
  const [name, setName] = useState('litex_tang_nano9k_custom');
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const handleSelectPreset = (nextId: ProjectPresetId) => {
    setPreset(nextId);
    if (!nameTouched) {
      const found = PROJECT_PRESETS.find((p) => p.id === nextId);
      if (found) setName(`${found.suggestedSlug}_custom`);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[a-zA-Z0-9_-]+$/.test(name.trim())) {
      setError('Project name must only contain letters, numbers, underscores, or hyphens.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await onCreate(name.trim(), preset);
      setNameTouched(false);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
      <div className="w-full max-w-[640px] max-h-[86vh] bg-white border border-[#D8DCE3] rounded-[6px] shadow-xl flex flex-col overflow-hidden">
        <div className="h-[44px] px-4 border-b border-[#ECEEF2] flex items-center justify-between shrink-0">
          <h2 className="text-[14px] font-semibold text-slate-900">New Tang Nano 9K SoC Project</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[4px] text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-[12.5px] overflow-y-auto">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Project Slug</label>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              className="w-full h-[32px] px-2.5 font-mono-tech border border-[#D8DCE3] rounded-[4px] focus:outline-none focus:border-[#CE3B34]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="font-medium text-slate-700">
                Tang Nano 9K Block Preset ({PROJECT_PRESETS.length})
              </label>
              <span className="text-[11px] text-slate-400">
                Zero pin &amp; CSR address conflicts
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {PROJECT_PRESETS.map((p) => {
                const active = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPreset(p.id)}
                    className={`p-2.5 text-left border rounded-[4px] transition-colors flex flex-col gap-1 ${
                      active
                        ? 'border-[#CE3B34] bg-[#FEF2F2]'
                        : 'border-[#D8DCE3] hover:bg-slate-50 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-semibold text-[12px] ${
                          active ? 'text-[#C43E3E]' : 'text-slate-900'
                        }`}
                      >
                        {p.label}
                      </span>
                      <span className="font-mono-tech text-[10px] text-slate-500 shrink-0">
                        {Math.round(p.sysClkHz / 1_000_000)} MHz
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 leading-snug">{p.description}</div>
                    <div className="font-mono-tech text-[10px] text-slate-400 truncate">
                      {p.highlights.join(' · ')}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {error && <div className="text-[11.5px] text-red-600">{error}</div>}

          <div className="pt-2 flex justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 border border-[#D8DCE3] rounded-[4px] text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-3.5 py-1.5 bg-[#CE3B34] hover:bg-[#B8322C] text-white font-medium rounded-[4px]"
            >
              {submitting ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
