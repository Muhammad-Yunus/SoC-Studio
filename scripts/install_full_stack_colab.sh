#!/usr/bin/env bash
# SoC Studio — Full-Stack Dependency Installer for Google Colab / Ubuntu / Debian
# Installs:
#   1. Ubuntu Yocto & build essentials (apt)
#   2. Python venv ($HOME/.ecs-toolchain/venv) with LiteX, Migen, litex-boards, PicoRV32/VexRiscv, Apicula
#   3. YosysHQ OSS CAD Suite (yosys, nextpnr-himbaechel, gowin_pack, openFPGALoader)
#   4. xPack RISC-V Embedded GCC (riscv-none-elf-gcc)
#   5. Yocto Poky (scarthgap) + meta-riscv
#   6. Runs comprehensive after-process verification (scripts/check_deps.sh --strict)

set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLCHAIN_ROOT="${HOME}/.ecs-toolchain"
LOG_FILE="${TOOLCHAIN_ROOT}/install.log"
mkdir -p "${TOOLCHAIN_ROOT}"

on_error() {
  local exit_code=$?
  local line_no=$1
  echo ""
  echo "[ERROR] Installation failed at line ${line_no} (exit code ${exit_code})."
  echo "[TRACE] Last 25 lines of ${LOG_FILE}:"
  tail -n 25 "${LOG_FILE}" 2>/dev/null || true
  exit "${exit_code}"
}
trap 'on_error $LINENO' ERR

exec > >(tee -a "${LOG_FILE}") 2>&1

echo "=== [1/6] Installing Ubuntu / Debian Yocto & Build Prerequisites ==="
SUDO=""
if command -v sudo >/dev/null 2>&1 && [[ "$(id -u)" -ne 0 ]]; then
  SUDO="sudo"
fi

${SUDO} apt-get update -qq
DEBIAN_FRONTEND=noninteractive ${SUDO} apt-get install -y -qq \
  gawk wget curl git diffstat unzip texinfo gcc g++ build-essential \
  chrpath socat cpio python3 python3-pip python3-pexpect python3-venv \
  xz-utils debianutils iputils-ping python3-git python3-jinja2 \
  libegl1-mesa pylint xterm python3-subunit mesa-common-dev \
  zstd liblz4-tool lz4 file locales

echo "=== [2/6] Setting up Isolated Python Virtualenv & LiteX Stack ==="
VENV_DIR="${TOOLCHAIN_ROOT}/venv"
if [[ ! -x "${VENV_DIR}/bin/python3" ]]; then
  python3 -m venv --without-pip "${VENV_DIR}"
fi
if [[ ! -x "${VENV_DIR}/bin/pip" ]]; then
  curl -fsSL --retry 3 https://bootstrap.pypa.io/get-pip.py -o /tmp/ecs_get_pip.py
  "${VENV_DIR}/bin/python3" /tmp/ecs_get_pip.py
  rm -f /tmp/ecs_get_pip.py
fi

"${VENV_DIR}/bin/pip" install --upgrade pip setuptools wheel
"${VENV_DIR}/bin/pip" install --no-cache-dir \
  meson ninja pyserial requests migen litex litex-boards \
  pythondata-cpu-picorv32 pythondata-cpu-vexriscv \
  pythondata-software-compiler_rt pythondata-software-picolibc \
  apycula pyngrok

echo "=== [3/6] Installing YosysHQ OSS CAD Suite (Yosys, nextpnr-himbaechel, openFPGALoader) ==="
OSS_DIR="${TOOLCHAIN_ROOT}/oss-cad-suite"
if [[ ! -x "${OSS_DIR}/bin/yosys" ]]; then
  OSS_URL=$(curl -fsSL --retry 3 https://api.github.com/repos/YosysHQ/oss-cad-suite-build/releases/latest \
    | python3 -c "import sys, json; assets=json.load(sys.stdin)['assets']; print(next(a['browser_download_url'] for a in assets if 'linux-x64' in a['name'] and a['name'].endswith('.tgz')))")
  echo "Downloading OSS CAD Suite from ${OSS_URL}..."
  curl -fL --retry 3 "${OSS_URL}" -o /tmp/oss-cad-suite.tgz
  tar -xzf /tmp/oss-cad-suite.tgz -C "${TOOLCHAIN_ROOT}"
  rm -f /tmp/oss-cad-suite.tgz
fi

echo "=== [4/6] Installing xPack GNU RISC-V Embedded GCC (riscv-none-elf-gcc) ==="
RISCV_DIR="${TOOLCHAIN_ROOT}/riscv-gcc"
if [[ ! -x "${RISCV_DIR}/bin/riscv-none-elf-gcc" ]]; then
  RISCV_URL=$(curl -fsSL --retry 3 https://api.github.com/repos/xpack-dev-tools/riscv-none-elf-gcc-xpack/releases/latest \
    | python3 -c "import sys, json; assets=json.load(sys.stdin)['assets']; print(next(a['browser_download_url'] for a in assets if 'linux-x64.tar.gz' in a['name']))")
  echo "Downloading RISC-V GCC from ${RISCV_URL}..."
  mkdir -p "${RISCV_DIR}"
  curl -fL --retry 3 "${RISCV_URL}" -o /tmp/xpack-riscv-gcc.tar.gz
  tar -xzf /tmp/xpack-riscv-gcc.tar.gz --strip-components=1 -C "${RISCV_DIR}"
  rm -f /tmp/xpack-riscv-gcc.tar.gz
fi

echo "=== [5/6] Cloning Yocto Project Poky & meta-riscv (scarthgap) ==="
POKY_DIR="${TOOLCHAIN_ROOT}/poky"
if [[ ! -d "${POKY_DIR}/.git" ]]; then
  git clone --depth 1 -b scarthgap https://git.yoctoproject.org/poky "${POKY_DIR}"
fi
if [[ ! -d "${TOOLCHAIN_ROOT}/meta-riscv/.git" ]]; then
  git clone --depth 1 -b scarthgap https://github.com/riscv/meta-riscv.git "${TOOLCHAIN_ROOT}/meta-riscv"
fi

echo "=== [6/6] Writing Environment Profile & Running Strict After-Process Check ==="
cat > "${TOOLCHAIN_ROOT}/env.sh" <<EOF
export ECS_TOOLCHAIN_ROOT="${TOOLCHAIN_ROOT}"
export LITEX_PYTHON="${VENV_DIR}/bin/python3"
export LITEX_VENV_BIN="${VENV_DIR}/bin"
export PATH="${VENV_DIR}/bin:${OSS_DIR}/bin:${RISCV_DIR}/bin:${POKY_DIR}/bitbake/bin:\${PATH}"
EOF

chmod +x "${SCRIPT_DIR}/check_deps.sh"
"${SCRIPT_DIR}/check_deps.sh" --strict

echo ""
echo "[OK] Full-stack LiteX + Gowin OSS FPGA + RISC-V GCC + Yocto BitBake installed & verified!"
echo "     Source environment anytime with: source ${TOOLCHAIN_ROOT}/env.sh"
