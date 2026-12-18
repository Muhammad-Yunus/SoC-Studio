import React, { useState } from 'react';
import { X } from 'lucide-react';

interface NewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, preset: 'picorv32' | 'vexriscv') => Promise<void>;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  open,
  onClose,
  onCreate,
}) => {
  const [name, setName] = useState('litex_tang_nano9k_custom');
  const [preset, setPreset] = useState<'picorv32' | 'vexriscv'>('picorv32');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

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
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
      <div className="w-full max-w-[420px] bg-white border border-[#D8DCE3] rounded-[6px] shadow-xl overflow-hidden">
        <div className="h-[44px] px-4 border-b border-[#ECEEF2] flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-slate-900">New Tang Nano 9K SoC Project</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[4px] text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-[12.5px]">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Project Slug</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-[32px] px-2.5 font-mono-tech border border-[#D8DCE3] rounded-[4px] focus:outline-none focus:border-[#CE3B34]"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">RISC-V Core Preset</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPreset('picorv32')}
                className={`p-2.5 text-left border rounded-[4px] ${
                  preset === 'picorv32'
                    ? 'border-[#CE3B34] bg-[#FEF2F2] text-[#C43E3E]'
                    : 'border-[#D8DCE3] hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="font-semibold">PicoRV32</div>
                <div className="text-[11px] text-slate-500">Compact RV32IMC</div>
              </button>
              <button
                type="button"
                onClick={() => setPreset('vexriscv')}
                className={`p-2.5 text-left border rounded-[4px] ${
                  preset === 'vexriscv'
                    ? 'border-[#CE3B34] bg-[#FEF2F2] text-[#C43E3E]'
                    : 'border-[#D8DCE3] hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="font-semibold">VexRiscv</div>
                <div className="text-[11px] text-slate-500">Pipelined Linux/BSP</div>
              </button>
            </div>
          </div>

          {error && <div className="text-[11.5px] text-red-600">{error}</div>}

          <div className="pt-2 flex justify-end gap-2">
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
