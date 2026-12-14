"""Stamp one asset version on index.html and every relative ES-module import.

GitHub Pages caches files for ~10 minutes and module imports are fetched by URL, so a deploy
must change every URL at once. All files get the same version, otherwise a module could load
twice (two copies of store.js = two diverging states).

Usage:  python3 build/bump.py            # version = short hash of docs/js + docs/style.css
"""
import hashlib
import re
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"
IMPORT = re.compile(r"""(from\s+['"])(\.{1,2}/[^'"?]+\.js)(?:\?v=[\w]+)?(['"])""")

files = sorted((DOCS / "js").rglob("*.js"))
h = hashlib.sha1()
for f in files + [DOCS / "style.css"]:
    h.update(IMPORT.sub(r"\1\2\3", f.read_text()).encode())  # hash without existing stamps
v = h.hexdigest()[:8]
for f in files:
    s = f.read_text()
    t = IMPORT.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={v}{m.group(3)}", s)
    if t != s:
        f.write_text(t)
idx = DOCS / "index.html"
s = idx.read_text()
s = re.sub(r"(style\.css|js/app\.js)\?v=\w+", lambda m: f"{m.group(1)}?v={v}", s)
idx.write_text(s)
print("asset version", v)
