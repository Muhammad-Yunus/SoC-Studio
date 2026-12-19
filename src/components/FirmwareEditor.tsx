import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Lock, X } from 'lucide-react';
import { highlightFirmwareLine } from '../lib/cAnalyzer.ts';
import type { FirmwareDiagnostic, FirmwareFile } from '../types/soc.ts';

interface FirmwareEditorProps {
  openPaths: string[];
  activeFile: FirmwareFile | undefined;
  dirtyPaths: Set<string>;
  diagnostics: FirmwareDiagnostic[];
  jumpRequest: { path: string; line: number; seq: number } | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onChangeContent: (path: string, content: string) => void;
  onSaveFile: () => void;
  onCursorChange: (line: number, col: number) => void;
}

export const FirmwareEditor: React.FC<FirmwareEditorProps> = ({
  openPaths,
  activeFile,
  dirtyPaths,
  diagnostics,
  jumpRequest,
  onSelectTab,
  onCloseTab,
  onChangeContent,
  onSaveFile,
  onCursorChange,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => (activeFile ? activeFile.content.split('\n') : []), [activeFile]);

  const highlightedLines = useMemo(() => {
    if (!activeFile) return [];
    return lines.map((line) => highlightFirmwareLine(line, activeFile.language));
  }, [lines, activeFile]);

  const diagByLine = useMemo(() => {
    const map = new Map<number, FirmwareDiagnostic[]>();
    if (!activeFile) return map;
    for (const d of diagnostics) {
      if (d.file === activeFile.path || d.file.endsWith(`/${activeFile.path}`) || activeFile.path.endsWith(`/${d.file}`)) {
        const list = map.get(d.line) ?? [];
        list.push(d);
        map.set(d.line, list);
      }
    }
    return map;
  }, [diagnostics, activeFile]);

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  useEffect(() => {
    if (!jumpRequest || !activeFile || jumpRequest.path !== activeFile.path) return;
    const ta = textareaRef.current;
    if (!ta) return;
    const targetLine = Math.max(1, jumpRequest.line);
    const contentLines = activeFile.content.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(targetLine - 1, contentLines.length); i++) {
      offset += contentLines[i].length + 1;
    }
    ta.focus();
    ta.setSelectionRange(offset, offset);
    const lineHeight = 19.5;
    ta.scrollTop = Math.max(0, (targetLine - 4) * lineHeight);
    syncScroll();
    onCursorChange(targetLine, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpRequest?.seq]);

  const updateCursorFromTextarea = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    const pos = ta.selectionStart ?? 0;
    const before = ta.value.slice(0, pos);
    const parts = before.split('\n');
    onCursorChange(parts.length, (parts[parts.length - 1]?.length ?? 0) + 1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSaveFile();
      return;
    }
    if (e.key === 'Tab' && activeFile && !activeFile.readonly) {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const insert = activeFile.language === 'makefile' ? '\t' : '    ';
      const next = ta.value.slice(0, start) + insert + ta.value.slice(end);
      onChangeContent(activeFile.path, next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + insert.length;
        updateCursorFromTextarea();
      });
    }
  };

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
    a.download = activeFile.path.split('/').pop() ?? 'firmware.c';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-white">
      {/* Open File Tabs Bar */}
      <div className="h-[34px] border-b border-[#ECEEF2] bg-[#FAFAFC] flex items-center justify-between shrink-0 overflow-hidden">
        <div className="flex items-center h-full overflow-x-auto min-w-0">
          {openPaths.map((p) => {
            const active = activeFile?.path === p;
            const dirty = dirtyPaths.has(p);
            const name = p.split('/').pop() ?? p;
            return (
              <div
                key={p}
                className={`h-full flex items-center gap-1.5 px-3 border-r border-[#E8EAEE] text-[11.5px] font-mono-tech cursor-pointer shrink-0 transition-colors ${
                  active
                    ? 'bg-white text-slate-900 border-t-2 border-t-[#CE3B34] font-medium'
                    : 'text-slate-500 hover:bg-slate-100 border-t-2 border-t-transparent'
                }`}
                onClick={() => onSelectTab(p)}
                title={p}
              >
                <span>{name}</span>
                {dirty && <span className="w-1.5 h-1.5 rounded-full bg-[#CE3B34]" />}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(p);
                  }}
                  aria-label={`Close ${name}`}
                  className="p-0.5 rounded-[2px] text-slate-400 hover:text-slate-800 hover:bg-slate-200/70"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {activeFile && (
          <div className="flex items-center gap-1.5 px-2.5 shrink-0">
            {activeFile.readonly && (
              <span className="flex items-center gap-1 text-[10.5px] text-slate-500 px-1.5 py-0.5 bg-slate-100 rounded-[3px]">
                <Lock className="w-2.5 h-2.5" />
                Read-only
              </span>
            )}
            <span className="text-[10.5px] uppercase font-mono-tech px-1.5 py-0.5 rounded-[3px] bg-slate-100 text-slate-600">
              {activeFile.language}
            </span>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="flex items-center gap-1 px-2 py-0.5 text-[11px] border border-[#D8DCE3] rounded-[3px] bg-white hover:bg-slate-50 text-slate-700"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="flex items-center gap-1 px-2 py-0.5 text-[11px] border border-[#D8DCE3] rounded-[3px] bg-white hover:bg-slate-50 text-slate-700"
            >
              <Download className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Editor Surface */}
      {activeFile ? (
        <div className="flex-1 flex min-h-0 overflow-hidden bg-[#FCFCFD] relative">
          {/* Line Numbers + Lint Diagnostic Gutter */}
          <div
            ref={gutterRef}
            className="w-[52px] bg-[#F4F5F7] border-r border-[#E8EAEE] overflow-hidden select-none shrink-0 font-mono-tech text-[11px] text-slate-400"
            style={{ lineHeight: '19.5px', paddingTop: '10px', paddingBottom: '28px' }}
          >
            {lines.map((_, idx) => {
              const lineNum = idx + 1;
              const lineDiags = diagByLine.get(lineNum);
              const hasErr = lineDiags?.some((d) => d.severity === 'error');
              const hasWarn = !hasErr && lineDiags?.some((d) => d.severity === 'warning');
              return (
                <div
                  key={lineNum}
                  title={lineDiags?.map((d) => `[${d.code}] ${d.message}`).join('\n')}
                  className={`h-[19.5px] px-1.5 flex items-center justify-end gap-1 ${
                    hasErr ? 'bg-red-100/80 text-red-700 font-semibold' : hasWarn ? 'bg-amber-100/70 text-amber-700' : ''
                  }`}
                >
                  {(hasErr || hasWarn) && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        hasErr ? 'bg-red-600' : 'bg-amber-500'
                      }`}
                    />
                  )}
                  <span className="tabular-nums">{lineNum}</span>
                </div>
              );
            })}
          </div>

          {/* Highlighted Overlay + Transparent Editable Textarea */}
          <div className="flex-1 relative min-w-0 min-h-0 overflow-hidden">
            <pre
              ref={preRef}
              aria-hidden="true"
              className="absolute inset-0 m-0 overflow-hidden pointer-events-none font-mono-tech text-[12px] whitespace-pre"
              style={{
                lineHeight: '19.5px',
                padding: '10px 16px 28px 12px',
                tabSize: 4,
              }}
            >
              {highlightedLines.map((tokens, idx) => {
                const lineNum = idx + 1;
                const lineDiags = diagByLine.get(lineNum);
                const hasErr = lineDiags?.some((d) => d.severity === 'error');
                const hasWarn = !hasErr && lineDiags?.some((d) => d.severity === 'warning');
                return (
                  <div
                    key={lineNum}
                    className={`min-h-[19.5px] ${
                      hasErr
                        ? 'bg-red-50/70 underline decoration-wavy decoration-red-400/80 underline-offset-2'
                        : hasWarn
                        ? 'bg-amber-50/50 underline decoration-wavy decoration-amber-400/80 underline-offset-2'
                        : ''
                    }`}
                  >
                    {tokens.length > 0 ? tokens : '\u00A0'}
                  </div>
                );
              })}
            </pre>

            <textarea
              ref={textareaRef}
              value={activeFile.content}
              readOnly={activeFile.readonly}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              onScroll={syncScroll}
              onClick={updateCursorFromTextarea}
              onKeyUp={updateCursorFromTextarea}
              onKeyDown={handleKeyDown}
              onChange={(e) => {
                onChangeContent(activeFile.path, e.target.value);
                updateCursorFromTextarea();
              }}
              className="absolute inset-0 w-full h-full m-0 resize-none border-0 bg-transparent text-transparent caret-slate-900 font-mono-tech text-[12px] whitespace-pre overflow-auto focus:outline-none selection:bg-[#CE3B34]/20"
              style={{
                lineHeight: '19.5px',
                padding: '10px 16px 28px 12px',
                tabSize: 4,
              }}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center text-slate-400 text-[13px]">
          Select a file from the Explorer to edit firmware source code.
        </div>
      )}
    </div>
  );
};
