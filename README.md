# SoC Studio

**SoC Studio** is a visual SoC block editor and code generator for **LiteX + PicoRV32 / VexRiscv** FPGA systems and **Yocto Project** RISC-V BSP configurations targeting the **Sipeed Tang Nano 9K (Gowin GW1NR-9C)**.

![SoC Studio Screenshot](./docs/soc_studio_screenshot.jpg)

## Features

- **Visual Schematic Workbench (`Design` Tab):** Sharp-cornered PSoC-style blocks on a 16px orthogonal dotted grid with a central Wishbone interconnect crossbar, drag-and-drop **LiteX Block Library**, orthogonal signal routing, zoom controls, and real-time Design Rule Check (DRC).
- **Board View (Sipeed Tang Nano 9K):** Top-down hardware PCB view with interactive active pin callouts (`GPIO17`, `GPIO18`, `GPIO10`, `GPIO11`, `GPIO13`) and editable package pin mappings synced to `.cst` constraints.
- **Component Properties Inspector:** Edit instance names, Wishbone/CSR base addresses, baud rates, clock frequencies, and register parameters live.
- **Real Code Generation (`Code` Tab):** Generates downloadable artifacts inside a sandboxed `.workspace/<project>/` directory:
  - `target_tang_nano_9k.py` (`SoCCore` + `GW1NPLL` + peripherals)
  - `tang_nano_9k.cst` (Gowin physical pin constraints)
  - `generated/csr.h` & `generated/csr.json`
  - `meta-tangnano9k/` Yocto Project meta-layer (`layer.conf`, `tangnano9k-picorv32.conf`, `litex-firmware_1.0.bb`)
- **Real Toolchain Integration & Diagnostics:** Checks and runs `litex`, `yosys`, `nextpnr-himbaechel`/`nextpnr-gowin`, `openFPGALoader`, RISC-V GCC, and Yocto `bitbake` directly with strict argument-array execution (`execFile` / `Command::new`) and zero simulated fallbacks.
- **Persistent SQLite Storage:** Stores projects, schematic blocks, nets, pin mappings, build jobs, and logs in SQLite (WAL mode + `PRAGMA foreign_keys = ON`).

## Project Structure

```text
├── src/                         # React 19 + TypeScript + Fluent UI + Tailwind CSS v4 frontend
├── server.ts                    # Express + Vite server with node:sqlite persistence & toolchain API
├── server/                      # SQLite schema helpers & LiteX/Yocto code generator
├── backend/                     # Rust (Axum + Diesel + SQLite) backend implementation
├── scripts/
│   ├── install_full_stack_colab.sh  # Full-stack installer (LiteX, OSS CAD Suite, RISC-V GCC, Yocto)
│   ├── install_deps_ubuntu.sh       # Ubuntu / Debian / WSL2 setup script
│   └── check_deps.sh                # Post-install dependency & LiteX verification script
├── docs/soc_studio_screenshot.jpg   # Application screenshot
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

### Google Colab Hosting

Open `SoC_Studio_Colab_Runtime.ipynb` in Google Colab, run each cell sequentially to install Node.js 22, LiteX, OSS CAD Suite, RISC-V GCC, and Yocto Poky/BitBake, verify the installation, build the frontend, and expose the server via ngrok.
