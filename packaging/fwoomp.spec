# pyinstaller packaging/fwoomp.spec
# Two programs share one folder: Fwoomp.exe is the app, fwoomp-cli.exe has a console
# for scripts and for AI assistants, which talk to it over stdin and stdout.
from pathlib import Path

root = Path(SPECPATH).parent
icon = str(root / "src/fwoomp/static/fwoomp.ico")
options = dict(
    pathex=[str(root / "src")],
    datas=[(str(root / "src/fwoomp/static"), "fwoomp/static")],
    excludes=["tkinter", "matplotlib", "PIL", "pytest", "IPython", "pandas"],
)
window = Analysis(["app.py"], **options)
console = Analysis(["console.py"], **options)
window_exe = EXE(PYZ(window.pure), window.scripts, exclude_binaries=True, name="Fwoomp", icon=icon, console=False)
console_exe = EXE(PYZ(console.pure), console.scripts, exclude_binaries=True, name="fwoomp-cli", icon=icon)
COLLECT(window_exe, console_exe, window.binaries, window.datas, console.binaries, console.datas, name="Fwoomp")
