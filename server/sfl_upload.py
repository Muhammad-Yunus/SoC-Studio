#!/usr/bin/env python3
"""
Paced LiteX SFL (Serial File Loader) uploader for Tang Nano 9K / PicoRV32.

Why this exists:
  Unmodified `litex_term.exe --safe` sends 64-byte SFL frames (72 B on wire) in
  one burst with zero pacing. On Windows COM ports (BL702 USB-UART) talking to
  PicoRV32 @ 27 MHz, transfers empirically stall around ~294-300 B when the host
  bursts faster than the soft-core/USB bridge drains packets.

  This uploader imports the exact SFL protocol constants & CRC from the user's
  installed `litex.tools.litex_term` module, forces strict stop-and-wait
  (outstanding=1, default 32-byte payload), writes in 8-byte paced sub-chunks
  with flow control disabled, retries CRC/timeout errors cleanly, and streams
  live UART boot output after jumping to SRAM.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from typing import Tuple

try:
    import serial  # type: ignore
except ImportError:
    print(
        "[LITEX-TERM] Missing Python package 'pyserial'. Install it in the LiteX venv: pip install pyserial",
        flush=True,
    )
    raise SystemExit(2)

try:
    from litex.tools import litex_term as lt  # type: ignore
except ImportError:
    print(
        "[LITEX-TERM] Missing Python module 'litex.tools.litex_term'. Run with the LiteX venv Python.",
        flush=True,
    )
    raise SystemExit(2)


def _as_bytes(val, fallback: bytes) -> bytes:
    if val is None:
        return fallback
    if isinstance(val, (bytes, bytearray)):
        return bytes(val)
    if isinstance(val, str):
        return val.encode("ascii")
    return fallback


def _get_sfl_constants() -> Tuple[bytes, bytes, bytes, bytes, bytes, bytes, bytes, bytes]:
    magic_req = _as_bytes(getattr(lt, "sfl_magic_req", None), b"sL5DdSMmkekro\n")
    magic_ack = _as_bytes(getattr(lt, "sfl_magic_ack", None), b"z6IHG7cJfRATv\n")
    cmd_load = _as_bytes(getattr(lt, "sfl_cmd_load", None), b"\x01")
    cmd_jump = _as_bytes(getattr(lt, "sfl_cmd_jump", None), b"\x02")
    ack_ok = _as_bytes(getattr(lt, "sfl_ack_success", None), b"K")
    ack_crc = _as_bytes(getattr(lt, "sfl_ack_crcerror", None), b"C")
    ack_unk = _as_bytes(getattr(lt, "sfl_ack_unknown", None), b"U")
    ack_err = _as_bytes(getattr(lt, "sfl_ack_error", None), b"E")
    return magic_req, magic_ack, cmd_load, cmd_jump, ack_ok, ack_crc, ack_unk, ack_err


def _encode_frame(cmd: bytes, payload: bytes) -> bytes:
    frame_cls = getattr(lt, "SFLFrame", None)
    if frame_cls is not None:
        frame = frame_cls()
        frame.cmd = cmd
        frame.payload = payload
        return frame.encode()
    crc = lt.crc16(cmd + payload)
    return bytes([len(payload)]) + crc.to_bytes(2, "big") + cmd + payload


def _paced_write(
    ser: serial.Serial,
    data: bytes,
    sub_chunk: int,
    byte_delay_s: float,
) -> None:
    if sub_chunk <= 0:
        ser.write(data)
        ser.flush()
        return
    for i in range(0, len(data), sub_chunk):
        ser.write(data[i : i + sub_chunk])
        ser.flush()
        if byte_delay_s > 0 and i + sub_chunk < len(data):
            time.sleep(byte_delay_s)


def _print_progress(uploaded: int, total: int) -> None:
    bar_width = 50
    pct = 100 if total <= 0 else min(100, int((uploaded * 100) / total))
    filled = int((bar_width * pct) / 100)
    if filled >= bar_width:
        bar = "=" * bar_width
    else:
        bar = "=" * filled + ">" + " " * (bar_width - filled - 1)
    print(f"|{bar}| {pct}%", flush=True)


def _open_serial(port: str, baud: int) -> serial.Serial:
    ser = serial.Serial()
    ser.port = port
    ser.baudrate = baud
    ser.bytesize = serial.EIGHTBITS
    ser.parity = serial.PARITY_NONE
    ser.stopbits = serial.STOPBITS_ONE
    ser.timeout = 0.08
    ser.write_timeout = 2.5
    ser.xonxoff = False
    ser.rtscts = False
    ser.dsrdtr = False
    # Prevent unintended DTR/RTS glitches on BL702 / USB-UART bridges
    ser.dtr = False
    ser.rts = False
    ser.open()
    try:
        ser.reset_input_buffer()
        ser.reset_output_buffer()
    except Exception:
        pass
    return ser


def _wait_for_ack(
    ser: serial.Serial,
    ack_ok: bytes,
    ack_crc: bytes,
    ack_unk: bytes,
    ack_err: bytes,
    timeout_s: float,
) -> Tuple[str, bytes]:
    deadline = time.monotonic() + timeout_s
    unexpected = bytearray()
    while time.monotonic() < deadline:
        b = ser.read(1)
        if not b:
            continue
        if b == ack_ok:
            return "ok", b""
        if b == ack_crc:
            return "crc", b""
        if b == ack_unk:
            return "unknown", b""
        if b == ack_err:
            return "error", b""
        unexpected.extend(b)
        if len(unexpected) >= 32:
            return "unexpected", bytes(unexpected)
    if unexpected:
        return "unexpected", bytes(unexpected)
    return "timeout", b""


def _emit_line(buf: bytearray) -> None:
    if not buf:
        return
    text = buf.decode("utf-8", errors="replace").rstrip("\r\n")
    buf.clear()
    if text:
        print(text, flush=True)


def _stream_console(ser: serial.Serial, duration_s: float) -> None:
    deadline = time.monotonic() + duration_s
    line_buf = bytearray()
    while time.monotonic() < deadline:
        chunk = ser.read(256)
        if not chunk:
            continue
        for byte in chunk:
            if byte == 0x0A:  # \n
                _emit_line(line_buf)
            elif byte != 0x0D:  # skip \r
                line_buf.append(byte)
    _emit_line(line_buf)


def main() -> int:
    parser = argparse.ArgumentParser(description="Paced LiteX SFL firmware uploader")
    parser.add_argument("--port", required=True)
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--kernel", required=True)
    parser.add_argument("--kernel-adr", required=True)
    parser.add_argument("--chunk-size", type=int, default=32)
    parser.add_argument("--sub-chunk", type=int, default=8)
    parser.add_argument("--byte-delay-ms", type=float, default=1.0)
    parser.add_argument("--frame-delay-ms", type=float, default=4.0)
    parser.add_argument("--wait-timeout", type=float, default=40.0)
    parser.add_argument("--post-boot-s", type=float, default=5.0)
    parser.add_argument("--retries", type=int, default=5)
    args = parser.parse_args()

    if not os.path.isfile(args.kernel):
        print(f"[LITEX-TERM] Kernel binary not found: {args.kernel}", flush=True)
        return 2

    try:
        kernel_addr = int(args.kernel_adr, 0)
    except ValueError:
        print(f"[LITEX-TERM] Invalid kernel address: {args.kernel_adr}", flush=True)
        return 2

    with open(args.kernel, "rb") as f:
        fw_data = f.read()

    total_len = len(fw_data)
    chunk_size = max(8, min(64, args.chunk_size))
    sub_chunk = max(1, min(chunk_size, args.sub_chunk))
    byte_delay_s = max(0.0, args.byte_delay_ms / 1000.0)
    frame_delay_s = max(0.0, args.frame_delay_ms / 1000.0)

    (
        magic_req,
        magic_ack,
        cmd_load,
        cmd_jump,
        ack_ok,
        ack_crc,
        ack_unk,
        ack_err,
    ) = _get_sfl_constants()

    try:
        ser = _open_serial(args.port, args.baud)
    except Exception as exc:
        print(f"[LITEX-TERM] Failed to open {args.port}: {exc}", flush=True)
        return 1

    try:
        # Phase 1: wait for BIOS serial boot magic request
        magic_deadline = time.monotonic() + args.wait_timeout
        magic_window = bytearray()
        line_buf = bytearray()
        magic_matched = False

        magic_req_norm = magic_req.replace(b"\r", b"")

        # Send a single newline in case BIOS prompt is waiting; harmless during boot
        while time.monotonic() < magic_deadline:
            raw = ser.read(64)
            if not raw:
                continue
            for byte in raw:
                if byte == 0x0A:
                    _emit_line(line_buf)
                elif byte != 0x0D:
                    line_buf.append(byte)

                # Ignore CR so both LF and CRLF BIOS line endings match magic_req reliably
                if byte == 0x0D:
                    continue
                magic_window.append(byte)
                if len(magic_window) > len(magic_req_norm):
                    del magic_window[0]
                if bytes(magic_window) == magic_req_norm:
                    _emit_line(line_buf)
                    magic_matched = True
                    break
            if magic_matched:
                break

        if not magic_matched:
            _emit_line(line_buf)
            print(
                f"[LITEX-TERM] Timed out after {int(args.wait_timeout)}s waiting for SFL boot request. "
                "Close other serial terminals and press S2 AFTER starting upload.",
                flush=True,
            )
            return 1

        _paced_write(ser, magic_ack, sub_chunk=len(magic_ack), byte_delay_s=0.0)
        time.sleep(0.01)
        print("[LITEX-TERM] Received firmware download request from the device.", flush=True)
        print(
            f"[LITEX-TERM] Uploading {args.kernel} to 0x{kernel_addr:08x} ({total_len} bytes) "
            f"[paced safe mode: chunk={chunk_size}B, sub={sub_chunk}B, outstanding=1]...",
            flush=True,
        )

        # Phase 2: paced stop-and-wait SFL_CMD_LOAD upload
        start_time = time.monotonic()
        uploaded = 0
        last_pct = -1

        while uploaded < total_len:
            chunk = fw_data[uploaded : uploaded + chunk_size]
            addr = kernel_addr + uploaded
            payload = addr.to_bytes(4, "big") + chunk
            encoded = _encode_frame(cmd_load, payload)

            sent_ok = False
            last_status = "timeout"
            last_extra = b""

            for attempt in range(1, args.retries + 1):
                cur_sub = sub_chunk if attempt == 1 else max(1, sub_chunk // (2 ** min(attempt - 1, 3)))
                cur_delay = byte_delay_s if attempt == 1 else max(byte_delay_s, 0.001) * attempt
                if attempt > 1:
                    time.sleep(0.02 * attempt)
                    try:
                        ser.reset_input_buffer()
                    except Exception:
                        pass
                try:
                    _paced_write(ser, encoded, sub_chunk=cur_sub, byte_delay_s=cur_delay)
                except serial.SerialTimeoutException:
                    last_status = "write_timeout"
                    continue
                except Exception as exc:
                    print(f"[LITEX-TERM] Serial write error at byte {uploaded}/{total_len}: {exc}", flush=True)
                    return 1

                status, extra = _wait_for_ack(
                    ser, ack_ok, ack_crc, ack_unk, ack_err, timeout_s=2.5
                )
                last_status = status
                last_extra = extra
                if status == "ok":
                    sent_ok = True
                    break
                if status in ("crc", "unknown", "error", "timeout", "unexpected"):
                    continue

            if not sent_ok:
                extra_repr = f" ({last_extra!r})" if last_extra else ""
                print(
                    f"[LITEX-TERM] Upload stalled at {uploaded}/{total_len} bytes "
                    f"(addr 0x{addr:08x}): status={last_status}{extra_repr} after {args.retries} retries.",
                    flush=True,
                )
                return 1

            uploaded += len(chunk)
            pct = 100 if total_len == 0 else min(100, int((uploaded * 100) / total_len))
            if pct != last_pct:
                _print_progress(uploaded, total_len)
                last_pct = pct

            if frame_delay_s > 0 and uploaded < total_len:
                time.sleep(frame_delay_s)

        elapsed = max(0.001, time.monotonic() - start_time)
        kbps = (total_len / 1024.0) / elapsed
        print(
            f"[LITEX-TERM] Upload complete ({total_len}/{total_len} bytes, {kbps:.1f} KB/s).",
            flush=True,
        )

        # Phase 3: jump to SRAM entry point
        jump_frame = _encode_frame(cmd_jump, kernel_addr.to_bytes(4, "big"))
        _paced_write(ser, jump_frame, sub_chunk=sub_chunk, byte_delay_s=byte_delay_s)
        status, _ = _wait_for_ack(ser, ack_ok, ack_crc, ack_unk, ack_err, timeout_s=1.0)
        if status == "ok":
            print("[LITEX-TERM] Booting the device.", flush=True)
        print(f"Executing booted program at 0x{kernel_addr:08x}", flush=True)

        # Phase 4: stream live boot banner & initial ticks
        if args.post_boot_s > 0:
            _stream_console(ser, args.post_boot_s)

        return 0
    finally:
        try:
            ser.close()
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
