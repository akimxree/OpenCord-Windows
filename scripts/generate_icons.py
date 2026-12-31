"""Compatibility entry point for the canonical OpenCord SVG icon renderer."""
from pathlib import Path
import subprocess

if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    subprocess.run(["node", str(root / "scripts" / "generate_icons.mjs")], cwd=root, check=True)
