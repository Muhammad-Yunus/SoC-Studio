import React, { useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderTree, RefreshCw } from 'lucide-react';
import type { GeneratedFile } from '../types/soc.ts';

interface CodeViewProps {
  files: GeneratedFile[];
  isGenerating: boolean;
  onRegenerate: () => void;
}

export const CodeView: React.FC<CodeViewProps> = ({
  files,
  isGenerating,
  onRegenerate,
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(
    files[0]?.path ?? 'target_tang_nano_9k.py',
  );
  const [copied, setCopied] = useState(false);

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  const handleCopy = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path.split('/').pop() ?? 'generated.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex overflow-hidden bg-white">
      {/* File Explorer Tree */}
      <div className="w-[260px] border-r border-[#E2E4E8] bg-[#FAFAFC] flex flex-col shrink-0 select-none">
        <div className="h-[36px] px-3 border-b border-[#ECEEF2] flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-800">
            <FolderTree className="w-3.5 h-3.5 text-[#CE3B34]" />
            <span>Generated Artifacts</span>
          </div>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={isGenerating}
            title="Regenerate from schematic"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-200 hover:text-slate-900"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {files.map((file) => {
            const active = activeFile?.path === file.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                className={`w-full text-left px-2.5 py-1.5 rounded-[3px] text-[12px] flex items-center gap-2 transition-colors ${
                  active
                    ? 'bg-[#FEF2F2] text-[#C43E3E] font-medium border border-[#F5C2C2]'
                    : 'text-slate-700 hover:bg-slate-100 border border-transparent'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                <span className="font-mono-tech text-[11.5px] truncate">{file.path}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Code Viewer Pane */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {activeFile ? (
          <>
            <div className="h-[36px] px-4 border-b border-[#ECEEF2] bg-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-mono-tech text-[12px] font-semibold text-slate-900">
                  {activeFile.path}
                </span>
                <span className="text-[11.5px] text-slate-400 truncate">
                  {activeFile.description}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] border border-[#D8DCE3] rounded-[4px] bg-white hover:bg-slate-50 text-slate-700"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-[11.5px] border border-[#D8DCE3] rounded-[4px] bg-white hover:bg-slate-50 text-slate-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-[#FAFAFC] p-4">
              <pre className="font-mono-tech text-[12px] leading-[1.6] text-slate-800 whitespace-pre">
                {activeFile.content}
              </pre>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center text-slate-400 text-sm">
            No generated files yet. Click Regenerate to build LiteX &amp; Yocto artifacts.
          </div>
        )}
      </div>
    </div>
  );
};
