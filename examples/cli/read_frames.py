"""Read completed labgeo scans or public observations without NumPy."""
import json
import math
from pathlib import Path
import re
import struct
import sys


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def read_index(filename):
    path = Path(filename)
    require(path.name == "manifest.json", "Expected manifest.json")
    m = json.loads(path.read_bytes())
    require(m["api_version"] == 1 and m["status"] == "complete", "Incomplete manifest")
    grid = m["grid"]
    require((grid["axes"], grid["dtype"], grid["unit"]) == ("vu", "<f8", "relative"), "Wrong encoding")
    roi = grid["roi"]
    u, v, w, h = [roi[k] for k in ("u0", "v0", "width", "height")]
    nu, nv = grid["pixels"]
    require(all(type(x) is int for x in [u, v, w, h, nu, nv]) and min(w, h) > 0 and
            min(u, v) >= 0 and u+w <= nu and v+h <= nv, "Invalid pixel bounds")
    require(grid["scope"] == "roi" or (grid["scope"] == "board" and (w, h) == (nu, nv)), "Wrong scope")
    sizes = {}
    for file in m["files"]:
        name = file["path"]
        require(name not in sizes and re.fullmatch(r"[a-z0-9-]+\.(json|f64)", name), "Invalid artifact path")
        f = path.parent / name
        require(not f.is_symlink() and f.is_file() and f.stat().st_size == file["bytes"], "Truncated artifact")
        sizes[name] = file["bytes"]
    frames = m["frames"]
    require(len(frames) == m["frame_count"] > 0, "Incomplete frame count")
    require(len(set(f["id"] for f in frames)) == len(frames), "Duplicate ID")
    private = m["command"] in ("predict", "scan")
    require(private or m["command"] == "export-observations", "Unknown frame type")
    if private:
        require(m["command"] != "predict" or len(frames) == 1, "Expected one prediction")
        require("request.json" in sizes and "scene.json" in sizes, "Missing inputs")
        req = json.loads((path.parent / "request.json").read_bytes())
        scene = json.loads((path.parent / "scene.json").read_bytes())
        detector = next(d["detector"] for d in scene["devices"]["devices"]
                        if d["id"] == scene["diffraction"]["detector_id"])
        require(detector["pixels"] == grid["pixels"] and detector["pixel_size_mm"] == grid["pixel_size_mm"], "Panel mismatch")
        require(req["api_version"] == 1 and len(req["poses"]) == len(frames)
                and all(req[k] == m[k] for k in ("axis", "psi0_deg", "source", "sign")), "Plan mismatch")
        require(req.get("raw_roi") == (roi if grid["scope"] == "roi" else None), "Scope mismatch")
        require(("hkls" in req) == (m["selection"] == "subset"), "Selection mismatch")
    for i, frame in enumerate(frames):
        stem = f"frame-{i:05d}"
        require(frame["index"] == i and frame["status"] == "complete" and frame["raw"] == stem+".f64"
                and sizes[frame["raw"]] == frame["bytes"] == 8*w*h, "Bad frame order or length")
        require(all(math.isfinite(frame[k]) for k in ("psi_deg", "delta_deg")), "Bad angle")
        if private:
            p = req["poses"][i]
            delta = p["delta_deg"] if "delta_deg" in p else p["psi_deg"]-req["psi0_deg"]
            q0 = scene["experiment_state"]["joints"][req["axis"]]
            require(frame["report"] == stem+".json" and frame["report"] in sizes and p["id"] == frame["id"]
                    and frame["delta_deg"] == delta and frame["psi_deg"] == p.get("psi_deg", req["psi0_deg"]+delta)
                    and frame["q0_deg"] == q0 and frame["q_deg"] == q0+req["sign"]*delta, "Pose mismatch")
            report = json.loads((path.parent / frame["report"]).read_bytes())
            require(report["integration_status"] == "resolved" and
                    all(report[k] == frame[k] for k in ("index", "id", "q_deg", "pixel_sum")), "Report mismatch")
        else:
            require(len(sizes) == len(frames), "Unexpected public artifact")
            require(frame["id"] == stem and math.isclose(frame["psi_deg"]-m["psi0_deg"], frame["delta_deg"], abs_tol=1e-10),
                    "Public frame mismatch")
    return m


def rows(filename, index=0):
    """Yield (global raw u0, global raw v, values left to right)."""
    m = read_index(filename)
    roi = m["grid"]["roi"]
    row = struct.Struct(f'<{roi["width"]}d')
    with (Path(filename).parent / m["frames"][index]["raw"]).open("rb") as raw:
        for j in range(roi["height"]):
            values = row.unpack(raw.read(row.size))
            require(all(map(math.isfinite, values)), "Nonfinite raw signal")
            yield roi["u0"], roi["v0"]+j, values


if __name__ == "__main__":
    for i, item in enumerate(read_index(sys.argv[1])["frames"]):
        total = math.fsum(math.fsum(row) for _, _, row in rows(sys.argv[1], i))
        print(item["id"], item["psi_deg"], total)
