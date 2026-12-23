"""A native window with its own icon, for installs that include pywebview."""

import sys
import threading
from pathlib import Path

ICON = Path(__file__).with_name("static") / "fwoomp.ico"
APP_ID = "Fwoomp.Fwoomp"


def available():
    try:
        import webview  # noqa: F401
    except ImportError:
        return False
    return True


def claim_taskbar():
    """Give Windows our own taskbar group, so the button is not filed under Python."""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_ID)


def set_window_icon(window):
    if sys.platform != "win32":
        return
    from System import Action
    from System.Drawing import Icon

    form = window.native
    form.Invoke(Action(lambda: setattr(form, "Icon", Icon(str(ICON)))))


def alert(message):
    """The windowed build has no console, so problems need a dialog."""
    if sys.platform == "win32":
        import ctypes

        ctypes.windll.user32.MessageBoxW(0, message, "Fwoomp", 0x10)
    else:
        print(message, file=sys.stderr)


def open_app(url, server, storage):
    """Blocks until the window closes. `server` is None when another Fwoomp already serves."""
    import webview

    claim_taskbar()
    if server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    window = webview.create_window(
        "Fwoomp", url, width=1440, height=930, min_size=(1000, 640), background_color="#101216"
    )
    window.events.shown += lambda: set_window_icon(window)
    # Private mode would forget the finished tutorial and other interface choices.
    webview.start(private_mode=False, storage_path=str(storage))
    if server:
        server.shutdown()
