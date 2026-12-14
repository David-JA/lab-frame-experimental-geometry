"""Run from the checkout root after npm run build:cli."""
import json
from pathlib import Path
import subprocess
import sys


def labgeo(*args):
    p = subprocess.run(["node", "build-cli/labgeo.mjs", *args], capture_output=True, check=False)
    reply = json.loads(p.stdout)
    if p.returncode or reply["status"] != "complete" or reply["api_version"] != 1:
        raise RuntimeError(reply)
    return reply["summary"]


if __name__ == "__main__":
    scene = Path(sys.argv[1])
    data = labgeo("inspect", scene, "examples/cli/query.json")
    print(data["transform"])
    print(data["active"]["illumination"])
