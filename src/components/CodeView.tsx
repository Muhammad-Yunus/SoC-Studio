import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderTree, RefreshCw } from 'lucide-react';
import type { GeneratedFile } from '../types/soc.ts';

interface CodeViewProps {
  files: GeneratedFile[];
  isGenerating: boolean;
  onRegenerate: () => void;
}

const PY_KEYWORDS = new Set([
  'import',
  'from',
  'as',
  'class',
  'def',
  'return',
  'if',
  'elif',
  'else',
  'for',
  'in',
  'while',
  'not',
  'and',
  'or',
  'with',
  'pass',
  'True',
  'False',
  'None',
]);

const PY_BUILTINS = new Set([
  'self',
  'super',
  'os',
  'argparse',
  'SoCCore',
  'LiteXModule',
  'GW1NPLL',
  'Builder',
  'Pins',
  'IOStandard',
  'Subsignal',
  'GPIOOut',
  'GPIOIn',
  'PWM',
  'SPIMaster',
  'I2CMaster',
  'CSRStorage',
  'CSRStatus',
  'Signal',
  'ClockDomain',
  'Platform',
  'builder_args',
  'builder_argdict',
]);

const C_KEYWORDS = new Set([
  'static',
  'inline',
  'volatile',
  'unsigned',
  'signed',
  'long',
  'int',
  'void',
  'return',
  'const',
  'struct',
  'uint8_t',
  'uint16_t',
  'uint32_t',
  'uint64_t',
]);

const CONF_KEYWORDS = new Set([
  'IO_LOC',
  'IO_PORT',
  'IO_TYPE',
  'PULL_MODE',
  'DRIVE',
  'SUMMARY',
  'LICENSE',
  'LIC_FILES_CHKSUM',
  'COMPATIBLE_MACHINE',
  'SRC_URI',
  'BBPATH',
  'BBFILES',
  'BBFILE_COLLECTIONS',
  'BBFILE_PATTERN_meta-tangnano9k',
  'BBFILE_PRIORITY_meta-tangnano9k',
  'LAYERDEPENDS_meta-tangnano9k',
  'LAYERSERIES_COMPAT_meta-tangnano9k',
  'DEFAULTTUNE',
  'TUNE_FEATURES',
  'TARGET_ARCH',
  'MACHINE_FEATURES',
  'SERIAL_CONSOLES',
  'PREFERRED_PROVIDER_virtual',
  'IMAGE_FSTYPES',
  'LITEX_CPU_TYPE',
  'LITEX_SYS_CLK_HZ',
  'require',
  'do_compile',
  'do_install',
]);

function highlightLine(line: string, language: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let key = 0;
  const push = (text: string, cls?: string) => {
    if (!text) return;
    if (cls) {
      nodes.push(
        <span key={key++} className={cls}>
          {text}
        </span>,
      );
    } else {
      nodes.push(<React.Fragment key={key++}>{text}</React.Fragment>);
    }
  };

  while (i < line.length) {
    const ch = line[i];

    // Comments
    if ((language === 'python' || language === 'conf' || language === 'bitbake') && ch === '#') {
      push(line.slice(i), 'text-slate-400 italic');
      break;
    }
    if ((language === 'c' || language === 'cst') && ch === '/' && line[i + 1] === '/') {
      push(line.slice(i), 'text-slate-400 italic');
      break;
    }
    if (language === 'c' && ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end !== -1) {
        push(line.slice(i, end + 2), 'text-slate-400 italic');
        i = end + 2;
        continue;
      }
      push(line.slice(i), 'text-slate-400 italic');
      break;
    }

    // C preprocessor directive
    if (language === 'c' && ch === '#' && line.slice(0, i).trim() === '') {
      const match = /^#[a-zA-Z_]+/.exec(line.slice(i));
      if (match) {
        push(match[0], 'text-[#C43E3E] font-medium');
        i += match[0].length;
        continue;
      }
    }

    // Strings ("..." or '...')
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      const strToken = line.slice(i, j);
      const isJsonKey = language === 'json' && /^\s*:/.test(line.slice(j));
      push(strToken, isJsonKey ? 'text-[#1D4ED8] font-medium' : 'text-[#047857]');
      i = j;
      continue;
    }

    // Variable expansions ${...}
    if ((language === 'conf' || language === 'bitbake') && ch === '$' && line[i + 1] === '{') {
      const end = line.indexOf('}', i + 2);
      if (end !== -1) {
        push(line.slice(i, end + 1), 'text-[#7C3AED]');
        i = end + 1;
        continue;
      }
    }

    // Numbers & hex literals
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(line[i - 1]))) {
      const match = /^(?:0x[0-9a-fA-F_]+|[0-9][0-9_.]*(?:e[+-]?[0-9]+)?(?:UL|U|L)?)/.exec(
        line.slice(i),
      );
      if (match) {
        push(match[0], 'text-[#B45309]');
        i += match[0].length;
        continue;
      }
    }

    // Identifiers / keywords
    if (/[a-zA-Z_]/.test(ch)) {
      const match = /^[a-zA-Z_][a-zA-Z0-9_-]*/.exec(line.slice(i));
      if (match) {
        const word = match[0];
        if (language === 'python') {
          if (PY_KEYWORDS.has(word)) {
            push(word, 'text-[#C43E3E] font-medium');
          } else if (PY_BUILTINS.has(word)) {
            push(word, 'text-[#1D4ED8]');
          } else if (/^[A-Z][a-zA-Z0-9_]+$/.test(word)) {
            push(word, 'text-[#7C3AED]');
          } else if (line[i + word.length] === '(') {
            push(word, 'text-[#0F766E]');
          } else {
            push(word, 'text-slate-800');
          }
        } else if (language === 'c') {
          if (C_KEYWORDS.has(word)) {
            push(word, 'text-[#C43E3E] font-medium');
          } else if (/^[A-Z0-9_]{3,}$/.test(word)) {
            push(word, 'text-[#7C3AED]');
          } else if (line[i + word.length] === '(') {
            push(word, 'text-[#0F766E]');
          } else {
            push(word, 'text-slate-800');
          }
        } else if (language === 'json') {
          if (word === 'true' || word === 'false' || word === 'null') {
            push(word, 'text-[#C43E3E] font-medium');
          } else {
            push(word, 'text-slate-800');
          }
        } else if (language === 'cst' || language === 'conf' || language === 'bitbake') {
          if (CONF_KEYWORDS.has(word)) {
            push(word, 'text-[#1D4ED8] font-medium');
          } else if (/^(LVCMOS18|LVCMOS33|UP|NONE|DOWN)$/.test(word)) {
            push(word, 'text-[#7C3AED]');
          } else {
            push(word, 'text-slate-800');
          }
        } else {
          push(word, 'text-slate-800');
        }
        i += word.length;
        continue;
      }
    }

    // Operators & punctuation
    if ('=+-*/%<>!&|^~:;,(){}[]'.includes(ch)) {
      push(ch, 'text-slate-500');
      i += 1;
      continue;
    }

    push(ch);
    i += 1;
  }

  return nodes;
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

  const highlightedLines = useMemo(() => {
    if (!activeFile) return [];
    const rawLines = activeFile.content.split('\n');
    return rawLines.map((line) => highlightLine(line, activeFile.language));
  }, [activeFile]);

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

  const fileIconColor = (lang: string) => {
    switch (lang) {
      case 'python':
        return 'text-[#1D4ED8]';
      case 'c':
        return 'text-[#7C3AED]';
      case 'json':
        return 'text-[#B45309]';
      case 'cst':
        return 'text-[#059669]';
      default:
        return 'text-slate-500';
    }
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-white">
      {/* Compact File Directory Pane (fits cleanly inside main editor next to left/right sidebars) */}
      <div className="w-[205px] border-r border-[#E2E4E8] bg-[#FAFAFC] flex flex-col shrink-0 select-none">
        <div className="h-[34px] px-2.5 border-b border-[#ECEEF2] flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-800 truncate">
            <FolderTree className="w-3.5 h-3.5 text-[#CE3B34] shrink-0" />
            <span className="truncate">Artifacts</span>
          </div>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={isGenerating}
            title="Regenerate from schematic"
            className="p-1 rounded-[3px] text-slate-500 hover:bg-slate-200 hover:text-slate-900"
          >
            <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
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
                title={file.path}
                className={`w-full text-left px-2 py-1.5 rounded-[4px] flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-[#FEF2F2] text-[#C43E3E] font-medium border border-[#F5C2C2]'
                    : 'text-slate-700 hover:bg-slate-100 border border-transparent'
                }`}
              >
                <FileCode2
                  className={`w-3.5 h-3.5 shrink-0 ${
                    active ? 'text-[#C43E3E]' : fileIconColor(file.language)
                  }`}
                />
                <span className="font-mono-tech text-[11px] truncate">{file.path}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Syntax-Highlighted Code Editor Pane */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {activeFile ? (
          <>
            <div className="h-[34px] px-3 border-b border-[#ECEEF2] bg-white flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono-tech text-[11.5px] font-semibold text-slate-900 truncate">
                  {activeFile.path}
                </span>
                <span className="text-[10.5px] uppercase font-mono-tech px-1.5 py-0.5 rounded-[3px] bg-slate-100 text-slate-600 shrink-0">
                  {activeFile.language}
                </span>
                <span className="hidden xl:inline text-[11px] text-slate-400 truncate">
                  {activeFile.description}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] border border-[#D8DCE3] rounded-[4px] bg-white hover:bg-slate-50 text-slate-700"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="flex items-center gap-1 px-2 py-1 text-[11px] border border-[#D8DCE3] rounded-[4px] bg-white hover:bg-slate-50 text-slate-700"
                >
                  <Download className="w-3 h-3" />
                  <span>Download</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-[#FCFCFD] font-mono-tech text-[11.5px] leading-[1.6] select-text">
              <table className="w-full border-collapse">
                <tbody>
                  {highlightedLines.map((tokens, idx) => (
                    <tr key={idx} className="hover:bg-[#F3F4F6]/80">
                      <td className="w-[42px] pr-2.5 pl-2 text-right text-[10.5px] text-slate-400 bg-[#F4F5F7] border-r border-[#E8EAEE] select-none align-top">
                        {idx + 1}
                      </td>
                      <td className="pl-3 pr-4 whitespace-pre align-top">
                        {tokens.length > 0 ? tokens : '\u00A0'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
