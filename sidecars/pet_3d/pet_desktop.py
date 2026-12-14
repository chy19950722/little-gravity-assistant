import argparse
import ctypes
import json
import os
import secrets
import subprocess
import tempfile
import threading
import time
import traceback

import webview

PID_FILE = os.path.join(tempfile.gettempdir(), "little_gravity_pet.pid")
LOG_FILE = os.path.join(tempfile.gettempdir(), "little_gravity_pet.log")


class PetDesktopApi:
    def __init__(self, bridge_token=""):
        self._window = None
        self._on_top = True
        self._compact = False
        self._bridge_token = bridge_token

    def get_bridge_token(self):
        return self._bridge_token

    def attach(self, window):
        self._window = window

    def close_pet(self):
        if self._window:
            self._window.destroy()

    def minimize_pet(self):
        if self._window:
            self._window.minimize()

    def toggle_top(self):
        if self._window:
            self._on_top = not self._on_top
            self._window.on_top = self._on_top
        return {"onTop": self._on_top}

    def set_compact(self, compact: bool):
        self._compact = bool(compact)
        if self._window:
            if self._compact:
                self._window.resize(300, 350)
            else:
                self._window.resize(380, 520)
        return {"compact": self._compact}


def apply_win11_rounded_style(pywebview_window):
    """Apply native Windows 11 rounded corners to the frameless desktop pet window."""
    try:
        from webview.platforms.winforms import BrowserView

        form = BrowserView.instances.get(pywebview_window.uid)
        if form is None:
            return
        hwnd = form.Handle.ToInt32()
        DWMWA_WINDOW_CORNER_PREFERENCE = 33
        DWMWCP_ROUND = 2
        val = ctypes.c_int(DWMWCP_ROUND)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(
            hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ctypes.byref(val), ctypes.sizeof(val)
        )
    except Exception:
        pass


def start_local_server(bridge_token):
    here = os.path.dirname(os.path.abspath(__file__))
    main_mjs = os.path.join(here, "main.mjs")
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    env = os.environ.copy()
    env["PET_BRIDGE_TOKEN"] = bridge_token
    proc = subprocess.Popen(
        ["node.exe", main_mjs, "--standalone", "--port", "0"],
        cwd=here,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=creationflags,
    )

    ready_event = threading.Event()
    result = {"url": None, "logs": []}

    def _drain_stdout():
        try:
            for line in iter(proc.stdout.readline, ""):
                if not line:
                    break
                if result["url"] is None:
                    result["logs"].append(line.rstrip())
                    if line.startswith("PET_3D_URL="):
                        result["url"] = line.strip().split("=", 1)[1] + "?mode=floating"
                        ready_event.set()
        except Exception:
            pass
        finally:
            ready_event.set()

    reader = threading.Thread(target=_drain_stdout, daemon=True)
    reader.start()

    ready_event.wait(timeout=10.0)
    if not result["url"]:
        proc.terminate()
        raise RuntimeError(f"pet_3d HTTP server failed to start: {'; '.join(result['logs'])}")
    return proc, result["url"]


def write_pid():
    try:
        with open(PID_FILE, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))
    except Exception:
        pass


def clear_pid():
    try:
        if os.path.exists(PID_FILE):
            with open(PID_FILE, "r", encoding="utf-8") as f:
                if f.read().strip() == str(os.getpid()):
                    os.remove(PID_FILE)
    except Exception:
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="", help="Optional existing pet_3d URL")
    parser.add_argument("--smoke-test", action="store_true", help="Exit automatically after 2.5s for verification")
    args = parser.parse_args()

    write_pid()
    proc = None
    try:
        bridge_token = os.environ.get("PET_BRIDGE_TOKEN", "").strip() or secrets.token_hex(24)
        url = args.url.strip()
        if not url:
            proc, url = start_local_server(bridge_token)

        api = PetDesktopApi(bridge_token=bridge_token)
        win_w, win_h = 380, 520
        x, y = None, None
        try:
            screens = webview.screens
            if screens:
                primary = screens[0]
                x = max(20, primary.width - win_w - 28)
                y = max(20, primary.height - win_h - 68)
        except Exception:
            pass

        window = webview.create_window(
            "小重力 3D 桌宠",
            url=url,
            js_api=api,
            width=win_w,
            height=win_h,
            x=x,
            y=y,
            frameless=True,
            easy_drag=False,
            shadow=True,
            on_top=True,
            transparent=False,
            background_color="#EFF7FF",
        )
        api.attach(window)
        window.events.shown += lambda: apply_win11_rounded_style(window)
        window.events.loaded += lambda: window.evaluate_js(
            f"window.__PET_RUNTIME_TOKEN__ = {json.dumps(bridge_token)};"
        )

        def on_started():
            apply_win11_rounded_style(window)
            if args.smoke_test:
                time.sleep(2.5)
                try:
                    window.destroy()
                except Exception:
                    pass

        webview.start(on_started, gui="edgechromium")
    except Exception:
        try:
            with open(LOG_FILE, "w", encoding="utf-8") as f:
                f.write(traceback.format_exc())
        except Exception:
            pass
        raise
    finally:
        clear_pid()
        if proc and proc.poll() is None:
            proc.terminate()


if __name__ == "__main__":
    main()
