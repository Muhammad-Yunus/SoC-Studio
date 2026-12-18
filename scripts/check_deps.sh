#!/usr/bin/env bash
# SoC Studio — Comprehensive After-Process Dependency & Integration Checker
# Usage: ./scripts/check_deps.sh [--strict]

set -uo pipefail

STRICT=0
if [[ "${1:-}" == "--strict" ]]; then
  STRICT=1
fi

TOOLCHAIN_ROOT="${HOME}/.ecs-toolchain"
if [[ -f "${TOOLCHAIN_ROOT}/env.sh" ]]; then
  # shellcheck disable=SC1091
  source "${TOOLCHAIN_ROOT}/env.sh"
fi

PASS=0
FAIL=0

report_ok() {
  PASS=$((PASS + 1))
  printf "[PASS] %-40s | %-28s | %s\n" "$1" "$2" "$3"
}

report_fail() {
  FAIL=$((FAIL + 1))
  printf "[FAIL] %-40s | %-28s | %s\n" "$1" "MISSING / ERROR" "$2"
}

check_bin() {
  local label="$1"
  local flag="$2"
  shift 2
  for cmd in "$@"; do
    if command -v "$cmd" >/dev/null 2>&1; then
      local bin_path ver
      bin_path=$(command -v "$cmd")
      ver=$("$cmd" "$flag" 2>&1 | head -n 1 | tr -d '\r' || true)
      report_ok "$label ($cmd)" "${ver:0:28}" "$bin_path"
      return 0
    fi
  done
  report_fail "$label" "Tried: $*"
  return 1
}

echo "========================================================================================="
echo "  SoC Studio — Post-Install Toolchain & Runtime Verification"
echo "========================================================================================="

# 1. Node.js 22+ & node:sqlite
if command -v node >/dev/null 2>&1; then
  NODE_VER=$(node -v)
  NODE_MAJOR=$(echo "$NODE_VER" | sed -E 's/^v([0-9]+).*/\1/')
  if [[ "$NODE_MAJOR" -ge 22 ]] && node -e "import('node:sqlite').then(()=>process.exit(0)).catch(()=>process.exit(1))" 2>/dev/null; then
    report_ok "Node.js & node:sqlite" "$NODE_VER" "$(command -v node)"
  else
    report_fail "Node.js >= 22 + node:sqlite" "Found $NODE_VER (Node 22+ required)"
  fi
else
  report_fail "Node.js 22+" "node not found"
fi

check_bin "npm CLI" "-v" "npm"

# 2. Python & LiteX Stack
PYTHON_BIN=$(command -v python3 || true)
if [[ -x "${TOOLCHAIN_ROOT}/venv/bin/python3" ]]; then
  PYTHON_BIN="${TOOLCHAIN_ROOT}/venv/bin/python3"
fi

if [[ -n "$PYTHON_BIN" ]]; then
  PY_VER=$("$PYTHON_BIN" --version 2>&1 | head -n 1)
  report_ok "Python 3 Runtime" "$PY_VER" "$PYTHON_BIN"

  if "$PYTHON_BIN" -c "import migen, litex, litex_boards.platforms.sipeed_tang_nano_9k as p; plat = p.Platform(); assert 'GW1NR' in plat.device; print(plat.device)" >/tmp/ecs_litex_chk.out 2>/tmp/ecs_litex_chk.err; then
    report_ok "LiteX + Migen + Tang Nano 9K" "$(cat /tmp/ecs_litex_chk.out)" "$PYTHON_BIN"
  else
    report_fail "LiteX + LiteX-Boards" "$(tail -n 2 /tmp/ecs_litex_chk.err | tr '\n' ' ')"
  fi

  if "$PYTHON_BIN" -c "import apycula; print('apycula imported')" >/dev/null 2>&1; then
    report_ok "Apicula Gowin Bitstream Lib" "installed" "$PYTHON_BIN"
  else
    report_fail "Apicula Gowin Bitstream Lib" "pip install apycula failed"
  fi
else
  report_fail "Python 3 Runtime" "python3 not found"
fi

# 3. Gowin FPGA Synthesis & PnR Tools
check_bin "Yosys RTL Synthesis" "-V" "yosys"
check_bin "nextpnr Gowin PnR" "--version" "nextpnr-himbaechel" "nextpnr-gowin"
check_bin "gowin_pack" "--help" "gowin_pack"
check_bin "openFPGALoader JTAG" "--Version" "openFPGALoader"

# 4. RISC-V Bare-Metal GCC
check_bin "RISC-V GCC Compiler" "--version" "riscv-none-elf-gcc" "riscv64-unknown-elf-gcc" "riscv32-unknown-elf-gcc"

# 5. Yocto Build Essentials & BitBake
check_bin "Git" "--version" "git"
check_bin "GCC Host Compiler" "--version" "gcc"
check_bin "Chrpath" "--version" "chrpath"
check_bin "Diffstat" "-V" "diffstat"
check_bin "Zstd" "--version" "zstd"
check_bin "LZ4" "--version" "lz4"
check_bin "Yocto BitBake" "--version" "bitbake"

echo "-----------------------------------------------------------------------------------------"
echo "Verification Summary: PASSED=${PASS}, FAILED=${FAIL}"
echo "-----------------------------------------------------------------------------------------"

if [[ "$STRICT" -eq 1 && "$FAIL" -gt 0 ]]; then
  echo "[ERROR] Strict verification failed (${FAIL} missing or broken dependencies)."
  exit 1
fi
