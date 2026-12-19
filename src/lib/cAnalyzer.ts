import React from 'react';
import type { FirmwareDiagnostic, FirmwareLanguage } from '../types/soc.ts';

export type OutlineKind = 'macro' | 'function' | 'variable';

export interface OutlineSymbol {
  id: string;
  kind: OutlineKind;
  name: string;
  detail: string;
  line: number;
}

const C_KEYWORDS = new Set([
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do',
  'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if',
  'inline', 'int', 'long', 'register', 'restrict', 'return', 'short',
  'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union',
  'unsigned', 'void', 'volatile', 'while', '__asm__', 'asm',
]);

const C_TYPES = new Set([
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'int8_t', 'int16_t', 'int32_t', 'int64_t',
  'size_t', 'ssize_t', 'uintptr_t', 'intptr_t', 'bool',
]);

const ASM_DIRECTIVES = new Set([
  '.section', '.global', '.globl', '.align', '.byte', '.half', '.word', '.text', '.data', '.bss',
]);

const LD_KEYWORDS = new Set([
  'OUTPUT_FORMAT', 'OUTPUT_ARCH', 'ENTRY', 'MEMORY', 'SECTIONS',
  'ORIGIN', 'LENGTH', 'ALIGN', 'KEEP', 'PROVIDE', 'NOLOAD', 'COMMON',
]);

const STD_HEADERS = new Set([
  'stdint.h', 'stddef.h', 'stdbool.h', 'stdarg.h', 'limits.h', 'string.h', 'stdlib.h', 'stdio.h',
]);

export function highlightFirmwareLine(line: string, language: FirmwareLanguage): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;
  let k = 0;
  const push = (text: string, cls?: string) => {
    if (!text) return;
    if (cls) {
      nodes.push(React.createElement('span', { key: k++, className: cls }, text));
    } else {
      nodes.push(React.createElement(React.Fragment, { key: k++ }, text));
    }
  };

  while (i < line.length) {
    const ch = line[i];

    // Comments
    if ((language === 'makefile') && ch === '#') {
      push(line.slice(i), 'text-slate-400 italic');
      break;
    }
    if ((language === 'c' || language === 'header' || language === 'asm' || language === 'ld') && ch === '/' && line[i + 1] === '/') {
      push(line.slice(i), 'text-slate-400 italic');
      break;
    }
    if ((language === 'c' || language === 'header' || language === 'asm' || language === 'ld') && ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2);
      if (end !== -1) {
        push(line.slice(i, end + 2), 'text-slate-400 italic');
        i = end + 2;
        continue;
      }
      push(line.slice(i), 'text-slate-400 italic');
      break;
    }

    // C Preprocessor directive
    if ((language === 'c' || language === 'header') && ch === '#' && line.slice(0, i).trim() === '') {
      const m = /^#\s*[a-zA-Z_]+/.exec(line.slice(i));
      if (m) {
        push(m[0], 'text-[#C43E3E] font-medium');
        i += m[0].length;
        continue;
      }
    }

    // Strings & char literals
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
      push(line.slice(i, j), 'text-[#047857]');
      i = j;
      continue;
    }

    // Numbers & hex
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z_]/.test(line[i - 1]))) {
      const m = /^(?:0x[0-9a-fA-F]+|[0-9]+(?:\.[0-9]+)?)(?:UL|ULL|U|L|f)?/.exec(line.slice(i));
      if (m) {
        push(m[0], 'text-[#B45309]');
        i += m[0].length;
        continue;
      }
    }

    // ASM directives (.section, .global, etc.)
    if (language === 'asm' && ch === '.') {
      const m = /^\.[a-zA-Z0-9_]+/.exec(line.slice(i));
      if (m && ASM_DIRECTIVES.has(m[0])) {
        push(m[0], 'text-[#C43E3E] font-medium');
        i += m[0].length;
        continue;
      }
    }

    // Identifiers
    if (/[a-zA-Z_]/.test(ch)) {
      const m = /^[a-zA-Z_][a-zA-Z0-9_]*/.exec(line.slice(i));
      if (m) {
        const word = m[0];
        if (language === 'c' || language === 'header') {
          if (C_KEYWORDS.has(word)) {
            push(word, 'text-[#C43E3E] font-medium');
          } else if (C_TYPES.has(word)) {
            push(word, 'text-[#1D4ED8] font-medium');
          } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(word)) {
            push(word, 'text-[#7C3AED]');
          } else if (line[i + word.length] === '(') {
            push(word, 'text-[#0F766E]');
          } else {
            push(word, 'text-slate-800');
          }
        } else if (language === 'ld') {
          if (LD_KEYWORDS.has(word)) {
            push(word, 'text-[#1D4ED8] font-medium');
          } else {
            push(word, 'text-slate-800');
          }
        } else if (language === 'makefile') {
          if (/^[A-Z_][A-Z0-9_]*$/.test(word)) {
            push(word, 'text-[#1D4ED8] font-medium');
          } else {
            push(word, 'text-slate-800');
          }
        } else if (language === 'asm') {
          if (/^(la|li|lw|sw|addi|add|sub|bgeu|bne|beq|j|jal|call|ret|nop)$/.test(word)) {
            push(word, 'text-[#1D4ED8] font-medium');
          } else if (/^(sp|ra|zero|t[0-6]|a[0-7]|s[0-9]|s1[01])$/.test(word)) {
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

    // Operators / punctuation
    if ('=+-*/%<>!&|^~:;,(){}[]@'.includes(ch)) {
      push(ch, 'text-slate-500');
      i += 1;
      continue;
    }

    push(ch);
    i += 1;
  }

  return nodes;
}

/**
 * Strip C comments while preserving line count & positions for parsing/linting.
 */
function stripCommentsPreserveLines(code: string): string {
  let out = '';
  let i = 0;
  let inBlock = false;
  let inString: '"' | "'" | null = null;
  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];
    if (inBlock) {
      if (ch === '*' && next === '/') {
        out += '  ';
        i += 2;
        inBlock = false;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    if (inString) {
      if (ch === '\\' && next !== undefined) {
        out += '  ';
        i += 2;
        continue;
      }
      if (ch === inString) {
        out += ch;
        i += 1;
        inString = null;
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      inBlock = true;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < code.length && code[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      out += ch;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function extractOutlineSymbols(code: string, language: FirmwareLanguage): OutlineSymbol[] {
  const symbols: OutlineSymbol[] = [];
  const rawLines = code.split('\n');

  if (language === 'asm') {
    rawLines.forEach((ln, idx) => {
      const m = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/.exec(ln);
      if (m) {
        symbols.push({
          id: `sym_fn_${idx}_${m[1]}`,
          kind: 'function',
          name: m[1],
          detail: 'label',
          line: idx + 1,
        });
      }
    });
    return symbols;
  }

  if (language === 'ld' || language === 'makefile' || language === 'text') {
    rawLines.forEach((ln, idx) => {
      const m =
        language === 'makefile'
          ? /^\s*([A-Z_][A-Z0-9_]*)\s*:?=/.exec(ln)
          : /^\s*([.a-zA-Z_][.a-zA-Z0-9_]*)\s*:/.exec(ln);
      if (m) {
        symbols.push({
          id: `sym_${idx}_${m[1]}`,
          kind: language === 'makefile' ? 'macro' : 'variable',
          name: m[1],
          detail: language === 'makefile' ? 'var' : 'section',
          line: idx + 1,
        });
      }
    });
    return symbols;
  }

  const strippedLines = stripCommentsPreserveLines(code).split('\n');
  let braceDepth = 0;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    const clean = strippedLines[idx] ?? '';
    const trimmedClean = clean.trim();

    // 1. #define macros
    const defMatch = /^\s*#\s*define\s+([a-zA-Z_][a-zA-Z0-9_]*(?:\([^)]*\))?)(?:\s+(.+))?$/.exec(raw);
    if (defMatch) {
      const val = (defMatch[2] ?? '').replace(/\/\*.*?\*\//g, '').replace(/\/\/.*$/, '').trim();
      symbols.push({
        id: `sym_macro_${idx}_${defMatch[1]}`,
        kind: 'macro',
        name: defMatch[1],
        detail: val ? val.slice(0, 32) : 'flag',
        line: idx + 1,
      });
    } else if (braceDepth === 0 && trimmedClean && !trimmedClean.startsWith('#')) {
      // 2. Top-level function definitions / declarations
      const fnMatch =
        /^(?:(?:static|inline|extern|const|volatile|unsigned|signed)\s+)*([a-zA-Z_][a-zA-Z0-9_]*\s*\*?\s+)([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*(?:\{|;|$)/.exec(
          trimmedClean,
        );
      if (fnMatch && !C_KEYWORDS.has(fnMatch[2])) {
        const ret = fnMatch[1].trim();
        const name = fnMatch[2];
        const params = fnMatch[3].trim();
        symbols.push({
          id: `sym_fn_${idx}_${name}`,
          kind: 'function',
          name,
          detail: `${ret} (${params || 'void'})`,
          line: idx + 1,
        });
      } else {
        // 3. Top-level global variable declarations
        const varMatch =
          /^(?:(?:static|extern|const|volatile|unsigned|signed)\s+)*([a-zA-Z_][a-zA-Z0-9_]*(?:\s*\*)?)\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*\[[^\]]*\])?\s*(?:=|;)/.exec(
            trimmedClean,
          );
        if (
          varMatch &&
          !C_KEYWORDS.has(varMatch[2]) &&
          !trimmedClean.startsWith('typedef ') &&
          !trimmedClean.startsWith('return ')
        ) {
          symbols.push({
            id: `sym_var_${idx}_${varMatch[2]}`,
            kind: 'variable',
            name: varMatch[2],
            detail: varMatch[1].trim(),
            line: idx + 1,
          });
        }
      }
    }

    for (const ch of clean) {
      if (ch === '{') braceDepth += 1;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    }
  }

  return symbols;
}

export function lintFirmwareFile(
  filePath: string,
  code: string,
  language: FirmwareLanguage,
  allFilePaths: string[],
  sramSizeBytes: number,
): FirmwareDiagnostic[] {
  if (language !== 'c' && language !== 'header') return [];

  const diagnostics: FirmwareDiagnostic[] = [];
  const rawLines = code.split('\n');
  const knownHeaders = new Set<string>();
  for (const fp of allFilePaths) {
    const norm = fp.replace(/\\/g, '/');
    knownHeaders.add(norm);
    knownHeaders.add(norm.replace(/^include\//, ''));
    const base = norm.split('/').pop();
    if (base) knownHeaders.add(base);
  }

  // Bracket/brace/paren stack & block comment/string state
  const stack: Array<{ ch: string; line: number; col: number }> = [];
  let inBlockComment = false;
  let blockCommentStartLine = 1;

  for (let li = 0; li < rawLines.length; li++) {
    const line = rawLines[li];
    let inStr: '"' | "'" | null = null;
    let i = 0;

    while (i < line.length) {
      const ch = line[i];
      const next = line[i + 1];

      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }

      if (inStr) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === inStr) {
          inStr = null;
        }
        i += 1;
        continue;
      }

      if (ch === '/' && next === '*') {
        inBlockComment = true;
        blockCommentStartLine = li + 1;
        i += 2;
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === '"' || ch === "'") {
        inStr = ch;
        i += 1;
        continue;
      }

      if (ch === '{' || ch === '(' || ch === '[') {
        stack.push({ ch, line: li + 1, col: i + 1 });
      } else if (ch === '}' || ch === ')' || ch === ']') {
        const expected = ch === '}' ? '{' : ch === ')' ? '(' : '[';
        const top = stack[stack.length - 1];
        if (!top || top.ch !== expected) {
          diagnostics.push({
            severity: 'error',
            source: 'lint',
            file: filePath,
            line: li + 1,
            column: i + 1,
            code: 'C-SYNTAX',
            message: `Unmatched closing '${ch}'.`,
          });
        } else {
          stack.pop();
        }
      }
      i += 1;
    }

    if (inStr && !line.trimEnd().endsWith('\\')) {
      diagnostics.push({
        severity: 'error',
        source: 'lint',
        file: filePath,
        line: li + 1,
        code: 'C-STR',
        message: `Unclosed ${inStr === '"' ? 'string' : 'character'} literal.`,
      });
    }

    // Check #include resolution
    const incMatch = /^\s*#\s*include\s*([<"])([^>"]+)[>"]/.exec(line);
    if (incMatch) {
      const header = incMatch[2].trim();
      const isKnown = STD_HEADERS.has(header) || knownHeaders.has(header);
      if (!isKnown) {
        diagnostics.push({
          severity: 'warning',
          source: 'lint',
          file: filePath,
          line: li + 1,
          code: 'C-INC',
          message: `Header '${header}' not found in firmware/include/ or standard C headers.`,
        });
      }
    }

    // Heuristic: large array allocation exceeding SRAM
    const arrMatch = /\b(?:uint8_t|char)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\[\s*(\d+)\s*\]/.exec(line);
    if (arrMatch) {
      const size = parseInt(arrMatch[2], 10);
      if (size > sramSizeBytes) {
        diagnostics.push({
          severity: 'warning',
          source: 'lint',
          file: filePath,
          line: li + 1,
          code: 'C-SRAM',
          message: `Array '${arrMatch[1]}[${size}]' exceeds target SRAM size (${sramSizeBytes} B).`,
        });
      }
    }

    // Heuristic: obvious missing semicolon on return/statement inside lines ending with literal/call
    const trimmed = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').trim();
    if (
      !inBlockComment &&
      trimmed &&
      !trimmed.startsWith('#') &&
      /^return\s+[^;{}]+$/.test(trimmed) &&
      !trimmed.endsWith('\\')
    ) {
      diagnostics.push({
        severity: 'error',
        source: 'lint',
        file: filePath,
        line: li + 1,
        code: 'C-SEMI',
        message: "Expected ';' at end of return statement.",
      });
    }
  }

  if (inBlockComment) {
    diagnostics.push({
      severity: 'error',
      source: 'lint',
      file: filePath,
      line: blockCommentStartLine,
      code: 'C-CMT',
      message: "Unclosed block comment '/*'.",
    });
  }

  for (const unclosed of stack.slice(-3)) {
    diagnostics.push({
      severity: 'error',
      source: 'lint',
      file: filePath,
      line: unclosed.line,
      column: unclosed.col,
      code: 'C-SYNTAX',
      message: `Unclosed '${unclosed.ch}'.`,
    });
  }

  if (filePath.endsWith('main.c') && !/\bint\s+main\s*\(/.test(code) && !/\bvoid\s+main\s*\(/.test(code)) {
    diagnostics.push({
      severity: 'warning',
      source: 'lint',
      file: filePath,
      line: 1,
      code: 'C-MAIN',
      message: 'No main() entry function found in main.c.',
    });
  }

  return diagnostics;
}
