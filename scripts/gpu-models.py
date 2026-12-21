#!/usr/bin/env python3
"""Refresh the offline graphics names with python3 scripts/gpu-models.py /usr/share/misc/pci.ids."""
import re
import sys
from pathlib import Path

# Only keep graphics families. Skip subsystem descriptions and unrelated
# functions of a GPU (audio controllers, USB ports, etc.).
vendors = {"1002": "AMD", "10de": "NVIDIA", "8086": "Intel"}
graphics = re.compile(r"GeForce|Quadro|Tesla|TITAN|RTX|Radeon|FirePro|FireGL|Graphics|Iris|Arc [AB]\d|Instinct|Data Center GPU", re.I)
source = Path(sys.argv[1]).read_text()
version = re.search(r"Version: +([\d.]+)", source)[1]
rows = []
vendor = None
for line in source.splitlines():
    if re.match(r"^[0-9a-f]{4}  ", line):
        vendor = line[:4]
    if vendor not in vendors or not re.match(r"^\t[0-9a-f]{4}  ", line):
        continue
    device, desc = line.strip().split(None, 1)
    if not graphics.search(desc) or re.search("audio|controller hub|USB|bridge", desc, re.I):
        continue
    name = next((s for s in re.findall(r"\[([^]]+)\]", desc) if graphics.search(s)), desc)
    brand = vendors[vendor]
    name = name.removeprefix(brand + " ").strip()
    if name in {"Graphics", "UHD Graphics", "Radeon Graphics"} and " [" in desc:
        name = f"{name} ({desc.split(' [')[0]})"
    rows.append(f"{vendor}:{device} {brand} {name}")

target = Path(__file__).resolve().parents[1] / "src/host/gpu-models.txt"
notice = target.read_text().split("# PCI IDs version")[0]
target.write_text(notice + f"# PCI IDs version {version}\n" + "\n".join(sorted(rows)) + "\n")
