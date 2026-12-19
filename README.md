<div align="center">
  <img src="./docs/logo.svg" alt="SoC Studio Logo" width="84" height="84" />
  <h1>SoC Studio</h1>
  <p>
    Visual SoC block editor and code generator for <strong>LiteX + PicoRV32 / VexRiscv</strong> FPGA systems
    targeting the <strong>Sipeed Tang Nano 9K (Gowin GW1NR-9C)</strong>.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Target-Sipeed_Tang_Nano_9K-CE3B34?style=flat-square" alt="Target Sipeed Tang Nano 9K" />
    <img src="https://img.shields.io/badge/FPGA-Gowin_GW1NR--9C-1E3A5F?style=flat-square" alt="FPGA Gowin GW1NR-9C" />
    <img src="https://img.shields.io/badge/SoC-LiteX_Wishbone-2563EB?style=flat-square" alt="SoC LiteX" />
    <img src="https://img.shields.io/badge/CPU-PicoRV32_%7C_VexRiscv-059669?style=flat-square" alt="RISC-V CPU" />
    <img src="https://img.shields.io/badge/Frontend-React_19_%7C_Fluent_UI-0078D4?style=flat-square" alt="React 19 Fluent UI" />
    <img src="https://img.shields.io/badge/Database-SQLite-0F172A?style=flat-square" alt="SQLite" />
  </p>

  <p>
    <a href="https://colab.research.google.com/github/Muhammad-Yunus/SoC-Studio/blob/main/SoC_Studio_Colab_Runtime.ipynb" target="_blank" rel="noopener noreferrer">
      <img src="https://colab.research.google.com/assets/colab-badge.svg" alt="Open In Colab" height="28" />
    </a>
  </p>
</div>

<p align="center">
  <img src="./docs/soc_studio_screenshot.jpg" alt="SoC Studio Design Workbench" width="100%" />
</p>
<p align="center">
  <img src="./docs/soc_studio_code_view.jpg" alt="SoC Studio Code View" width="100%" />
</p>
<p align="center">
  <img src="./docs/soc_studio_firmware_view.png" alt="SoC Studio Firmware SDK View" width="100%" />
</p>

## Features

- **Visual Schematic Workbench (`Design` Tab):** Sharp-cornered PSoC-style blocks on a 16px orthogonal dotted grid with a central Wishbone interconnect crossbar, drag-and-drop **LiteX Block Library**, orthogonal signal routing, zoom controls, and real-time Design Rule Check (DRC).
- **Board View (Sipeed Tang Nano 9K):** Top-down hardware PCB view with interactive active pin callouts (`GPIO17`, `GPIO18`, `GPIO10`, `GPIO11`, `GPIO13`) and editable package pin mappings synced to `.cst` constraints.
- **Component Properties Inspector:** Edit instance names, Wishbone/CSR base addresses, baud rates, clock frequencies, and register parameters live.
- **Real Code Generation (`Code` Tab):** Generates downloadable artifacts inside a sandboxed `.workspace/<project>/` directory:
  - `target_tang_nano_9k.py` (`SoCCore` + `GW1NPLL` + peripherals)
  - `tang_nano_9k.cst` (Gowin physical pin constraints)
  - `generated/csr.h` & `generated/csr.json`
- **Firmware SDK View (`Firmware` Mode):** Embedded bare-metal C/assembly sub-project (`firmware/`) inside each SoC project with a file explorer, syntax-highlighted editor, real-time C linting, symbol Outline (functions, macros, variables), `soc_config.h` / `generated/csr.h` header sync, `riscv-none-elf-gcc` build pipeline, and UART upload via `litex_term`.
- **Real Toolchain Integration & Diagnostics:** Checks and runs `litex`, `yosys`, `nextpnr-himbaechel`/`nextpnr-gowin`, `openFPGALoader`, and RISC-V GCC directly with strict argument-array execution (`execFile` / `Command::new`) and zero simulated fallbacks.
- **Persistent SQLite Storage:** Stores projects, schematic blocks, nets, pin mappings, build jobs, and logs in SQLite (WAL mode + `PRAGMA foreign_keys = ON`).

## Project Structure

```text
├── src/                         # React 19 + TypeScript + Fluent UI + Tailwind CSS v4 frontend
├── server.ts                    # Express + Vite server with node:sqlite persistence & toolchain API
├── server/                      # SQLite schema helpers & LiteX code generator
├── backend/                     # Rust (Axum + Diesel + SQLite) backend implementation
├── scripts/
│   ├── install_full_stack_colab.sh  # Full-stack installer (LiteX, OSS CAD Suite, RISC-V GCC)
│   ├── install_deps_ubuntu.sh       # Ubuntu / Debian / WSL2 setup script
│   ├── check_deps.sh                # Post-install dependency & LiteX verification script
│   ├── install_windows.ps1          # Native Windows installer (no WSL, auto-detect OSS CAD Suite)
│   └── check_deps_windows.ps1       # Native Windows dependency & LiteX verification script
├── docs/
│   ├── soc_studio_screenshot.jpg    # Design workbench screenshot
│   ├── soc_studio_code_view.jpg     # Code view screenshot
│   └── soc_studio_firmware_view.png # Firmware SDK view screenshot
└── SoC_Studio_Colab_Runtime.ipynb   # Google Colab runtime notebook with ngrok hosting
```

## Quick Start

### Local Development (Node.js 22+)

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Configure `.env` from `.env.example` as needed.

### Full-Stack Toolchain Installation (Ubuntu / Debian / WSL2)

```bash
chmod +x scripts/install_full_stack_colab.sh scripts/check_deps.sh
./scripts/install_full_stack_colab.sh
./scripts/check_deps.sh --strict
```

### Windows (Native, Without WSL)

Run the PowerShell installer directly on Windows 10/11 (x64) without WSL. It auto-detects any existing `oss-cad-suite` installation and lets you reuse it, enter a custom path, or download a fresh release, with full logging saved to `%USERPROFILE%\.ecs-toolchain\install_windows.log`.

```powershell
# Interactive (auto-detects existing oss-cad-suite or offers fresh install)
powershell -ExecutionPolicy Bypass -File .\scripts\install_windows.ps1

# Explicitly reuse an existing oss-cad-suite folder
powershell -ExecutionPolicy Bypass -File .\scripts\install_windows.ps1 -OssCadSuitePath "C:\oss-cad-suite"

# Run strict verification separately
powershell -ExecutionPolicy Bypass -File .\scripts\check_deps_windows.ps1 -Strict
```

#### USB-JTAG Driver Setup (Sipeed Tang Nano 9K on Windows)

The Tang Nano 9K uses an onboard **BL702** USB bridge that emulates an FT2232 dual-channel device (`0403:6010`). If `openFPGALoader` fails with `unable to open ftdi device: -4 (usb_open() failed)`, bind **Interface 0** to `WinUSB` once using [Zadig](https://zadig.akeo.ie/):

1. Plug in the Tang Nano 9K and open **Zadig**.
2. Click **Options** -> check **List All Devices**.
3. Select **`Dual RS232-HS (Interface 0)`** (`0403 6010`). **Leave Interface 1 unchanged** so the USB-UART COM port continues working.
4. Set the target driver to **`WinUSB`** and click **Replace Driver**.
5. Verify detection in PowerShell:

```powershell
openFPGALoader -b tangnano9k --detect
```

Once `GW1N(R)-9C` (`idcode 0x100481b`) is listed, run **Build & Flash -> Flash via JTAG** from SoC Studio (SRAM load) or flash persistently with `openFPGALoader -b tangnano9k -f <file.fs>`.

#### Verified Hardware Boot Log (Onboard USB-UART @ 115200)

Pins `17` (TX) and `18` (RX) are wired internally on the Tang Nano 9K PCB to the onboard **BL702** USB-UART bridge (**Interface 1**), so no external USB-TTL adapter is required. Open the board's COM port at **`115200` baud (`8N1`, no flow control)** and press `Enter` (or reset button **`S2` / Pin 3**):

```text
        __   _ __      _  __
       / /  (_) /____ | |/_/
      / /__/ / __/ -_)>  <
     /____/_/\__/\__/_/|_|
   Build your hardware, easily!

 (c) Copyright 2012-2024 Enjoy-Digital
 (c) Copyright 2007-2015 M-Labs

 BIOS CRC passed (1a02fe0d)

 LiteX git sha1: --------

--=============== SoC ==================--
CPU:            PicoRV32 @ 27MHz
BUS:            wishbone 32-bit @ 4GiB
CSR:            32-bit data
ROM:            32.0KiB
SRAM:           16.0KiB


--============== Boot ==================--
Booting from serial...
Press Q or ESC to abort boot completely.
sL5DdSMmkekro
             Timeout
No boot medium found

--============= Console ================--

litex>
```

### Google Colab Hosting

Open `SoC_Studio_Colab_Runtime.ipynb` in Google Colab, run each cell sequentially to install Node.js 22, LiteX, OSS CAD Suite, and RISC-V GCC, verify the installation, build the frontend, and expose the server via ngrok.
