#!/usr/bin/env bash
# SoC Studio — Ubuntu / Debian / WSL2 Installer
# Installs Yocto Project build essentials, LiteX + LiteX-Boards, oss-cad-suite (Yosys/nextpnr-gowin),
# openFPGALoader, and RISC-V GCC toolchain for Sipeed Tang Nano 9K.

set -euo pipefail

echo "[1/4] Installing Ubuntu/Debian Yocto & Build Essentials..."
sudo apt-get update
sudo apt-get install -y \
  gawk wget git diffstat unzip texinfo gcc g++ build-essential \
  chrpath socat cpio python3 python3-pip python3-pexpect python3-venv \
  xz-utils debianutils iputils-ping python3-git python3-jinja2 \
  libegl1-mesa libsdl1.2-dev pylint xterm python3-subunit mesa-common-dev \
  zstd liblz4-tool openfpgaloader

echo "[2/4] Installing OSS CAD Suite (Yosys, nextpnr-gowin, gowin_pack, RISC-V GCC)..."
OSS_DIR="${HOME}/oss-cad-suite"
if [ ! -d "${OSS_DIR}" ]; then
  mkdir -p "${HOME}/Downloads"
  echo "Download latest oss-cad-suite release from https://github.com/YosysHQ/oss-cad-suite-build/releases"
  echo "and extract to ${OSS_DIR}, then add ${OSS_DIR}/bin to your PATH."
fi

echo "[3/4] Installing LiteX & LiteX-Boards..."
LITEX_DIR="${HOME}/litex-workspace"
mkdir -p "${LITEX_DIR}"
cd "${LITEX_DIR}"
if [ ! -f "litex_setup.py" ]; then
  wget -q https://raw.githubusercontent.com/enjoy-digital/litex/master/litex_setup.py
  chmod +x litex_setup.py
fi
python3 -m pip install --user meson ninja pyserial
./litex_setup.py --init --install --user --config=standard

echo "[4/4] Cloning Poky & meta-riscv for Yocto Tang Nano 9K BSP..."
YOCTO_DIR="${HOME}/yocto-tangnano9k"
mkdir -p "${YOCTO_DIR}"
if [ ! -d "${YOCTO_DIR}/poky" ]; then
  git clone -b scarthgap git://git.yoctoproject.org/poky "${YOCTO_DIR}/poky"
fi
if [ ! -d "${YOCTO_DIR}/meta-riscv" ]; then
  git clone -b scarthgap https://github.com/riscv/meta-riscv.git "${YOCTO_DIR}/meta-riscv"
fi

echo "Done! Add ${OSS_DIR}/bin to PATH and run ./scripts/check_deps.sh to verify."
