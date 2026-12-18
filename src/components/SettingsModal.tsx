import React, { useState, useEffect } from 'react';
import { Check, CheckCircle2, Copy, RefreshCw, Terminal, X, XCircle } from 'lucide-react';
import type { DepCheckReport } from '../types/soc.ts';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const UBUNTU_INSTALL_SCRIPT = `# Full-stack Colab / Ubuntu / Debian / WSL2 installation (LiteX, OSS CAD Suite, RISC-V GCC, Yocto)
chmod +x scripts/install_full_stack_colab.sh scripts/check_deps.sh
./scripts/install_full_stack_colab.sh

# Verify all installed dependencies & LiteX Tang Nano 9K elaboration
./scripts/check_deps.sh --strict

# Or run SoC_Studio_Colab_Runtime.ipynb directly in Google Colab`;

export const SettingsModal: React.FC<SettingsModalProps> = ({ open, onClose }) => {
  const [report, setReport] = useState<DepCheckReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);

  const runCheck = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/system/check-deps');
      if (res.ok) {
        const data = (await res.json()) as DepCheckReport;
        setReport(data);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void runCheck();
    }
  }, [open]);

  if (!open) return null;

  const handleCopyScript = async () => {
    await navigator.clipboard.writeText(UBUNTU_INSTALL_SCRIPT);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 1600);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
      <div className="w-full max-w-[740px] bg-white border border-[#D8DCE3] rounded-[6px] shadow-xl flex flex-col max-h-[86vh] overflow-hidden">
        {/* Modal Header */}
        <div className="h-[46px] px-4 border-b border-[#ECEEF2] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-[14px] font-semibold text-slate-900">
              Toolchain Settings &amp; Dependency Verification
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[4px] text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-[12.5px] text-slate-600">
              Checks local availability of LiteX, Gowin OSS FPGA synthesis tools, RISC-V GCC, and Yocto BitBake.
            </div>
            <button
              type="button"
              onClick={runCheck}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#CE3B34] hover:bg-[#B8322C] text-white rounded-[4px] whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Checking...' : 'Re-Check Toolchain'}</span>
            </button>
          </div>

          {/* Dependency Table */}
          <div className="border border-[#E2E4E8] rounded-[4px] overflow-hidden">
            <table className="w-full text-left border-collapse text-[12px]">
              <thead className="bg-[#F8F9FA] border-b border-[#E2E4E8] text-slate-600">
                <tr>
                  <th className="py-2 px-3 font-semibold">Component</th>
                  <th className="py-2 px-3 font-semibold">Category</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 px-3 font-semibold">Detected Version</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F3F5]">
                {report?.items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-medium text-slate-800">
                      <div>{item.name}</div>
                      <div className="text-[10.5px] text-slate-400">{item.requiredFor}</div>
                    </td>
                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{item.category}</td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      {item.available ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Installed</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Not Found</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono-tech text-[11px] text-slate-600">
                      {item.version ?? 'Not installed in PATH'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Ubuntu / Debian / WSL2 Installer Command Panel */}
          <div className="border border-[#E2E4E8] rounded-[4px] bg-[#FAFAFC] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-800">
                <Terminal className="w-4 h-4 text-[#CE3B34]" />
                <span>Ubuntu / Debian / WSL2 Setup Command</span>
              </div>
              <button
                type="button"
                onClick={handleCopyScript}
                className="flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] border border-[#D8DCE3] bg-white hover:bg-slate-50 rounded-[4px] text-slate-700"
              >
                {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedScript ? 'Copied' : 'Copy Script'}</span>
              </button>
            </div>
            <pre className="p-2.5 bg-white border border-[#E2E4E8] rounded-[4px] font-mono-tech text-[11px] text-slate-700 overflow-x-auto leading-relaxed">
              {UBUNTU_INSTALL_SCRIPT}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="h-[46px] px-4 border-t border-[#ECEEF2] bg-[#FAFAFC] flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-[12px] font-medium bg-white border border-[#D8DCE3] hover:bg-slate-50 rounded-[4px] text-slate-800"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
