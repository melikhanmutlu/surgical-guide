"""End-to-end test for yolmed_server.py: starts the server on a free port, exercises /health, /segment,
every /cases endpoint and /guide with a synthetic bone (oblique crop, closed inner cavity).

    python test_yolmed_server.py
"""
import base64
import io
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

import numpy as np
import trimesh

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import yolmed_server  # noqa: E402


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def call(base, method, path, obj=None, raw=None, headers=None):
    data = raw if raw is not None else (json.dumps(obj).encode() if obj is not None else None)
    req = urllib.request.Request(base + path, data=data, method=method, headers=headers or {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def J(res):
    return res[0], json.loads(res[2])


def contains(tm, pts):
    """Point-in-mesh by ray parity (Moller-Trumbore, numpy only; trimesh.contains needs rtree)."""
    tri = tm.triangles
    v0, e1, e2 = tri[:, 0], tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]
    out = []
    for pt in np.asarray(pts, float):
        votes = 0
        for dvec in ([0.3141, 0.7071, 0.6332], [-0.577, 0.211, 0.789], [0.123, -0.913, 0.389]):
            dvec = np.asarray(dvec) / np.linalg.norm(dvec)
            h = np.cross(dvec, e2); a = np.einsum("ij,ij->i", e1, h)
            ok = np.abs(a) > 1e-12; f = np.zeros_like(a); f[ok] = 1 / a[ok]
            sv = pt - v0; u = f * np.einsum("ij,ij->i", sv, h)
            q = np.cross(sv, e1); v = f * (q @ dvec); t = f * np.einsum("ij,ij->i", e2, q)
            hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 0)
            votes += hit.sum() % 2
        out.append(votes >= 2)
    return np.array(out)


def rot_z(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def synthetic_case(sp=0.3):
    """Bone: cylinder along world x, radius 8 mm, with a closed spherical cavity (must count as bone).
    Crop: ~40 x 30 x 40 mm, axes rotated 12 deg about z and 5 deg about x (oblique acquisition)."""
    Rc = rot_z(np.radians(12)) @ np.array([[1, 0, 0], [0, np.cos(.087), -np.sin(.087)], [0, np.sin(.087), np.cos(.087)]])
    axes = Rc.T                                  # rows = i, j, k unit vectors
    nx, ny, nz = int(40 / sp), int(30 / sp), int(40 / sp)
    center = np.array([nx, ny, nz]) * sp / 2
    origin = -(Rc @ center)
    k, j, i = np.meshgrid(np.arange(nz), np.arange(ny), np.arange(nx), indexing="ij")
    ijk = np.stack([i, j, k], -1) * sp
    w = ijk @ Rc.T + origin                       # world coords
    rr = np.hypot(w[..., 1], w[..., 2])
    bone = (rr <= 8.0) & ~((w[..., 0] ** 2 + w[..., 1] ** 2 + w[..., 2] ** 2) <= 3.0 ** 2)
    crop = {"nx": nx, "ny": ny, "nz": nz, "sp": [sp] * 3, "origin": origin.tolist(), "axes": axes.tolist()}
    return crop, bone.astype(np.uint8)


def r9_ok(r):
    """A clean guide answer: production-ready, no issues, the version stamped in the reply and the STL header."""
    head = base64.b64decode(r["stl_b64"])[:80]
    return r["production_ok"] is True and r["issues"] == [] and r["version"] and head.startswith(b"YOLMED guide ") and r["version"].encode() in head


def main():
    tmp = tempfile.mkdtemp(prefix="yolmed_test_")          # outside the checkout
    db = os.path.join(tmp, "cases.sqlite")
    port = free_port()
    srv = yolmed_server.make_server("127.0.0.1", port, db, token="", allow_origin="")   # whatever the environment says
    th = threading.Thread(target=srv.serve_forever, daemon=True); th.start()
    base = f"http://127.0.0.1:{port}"
    try:
        # ---- unchanged endpoints
        st, h, b = call(base, "GET", "/health")
        hb = json.loads(b)
        assert st == 200 and hb["backend"] == "threshold" and hb["store"] == "ok" and hb["version"], hb
        # same-origin by default: no CORS, no private-network grant
        assert "Access-Control-Allow-Origin" not in h and "Access-Control-Allow-Private-Network" not in h, dict(h)
        st, h, _ = call(base, "OPTIONS", "/cases", headers={"Origin": "http://evil.example", "Access-Control-Request-Private-Network": "true"})
        assert st == 204 and "Access-Control-Allow-Origin" not in h and "Access-Control-Allow-Private-Network" not in h, dict(h)
        hu = np.full((8, 10, 12), -1000, np.int16); hu[2:6, 3:7, 4:9] = 1200
        st, h, b = call(base, "POST", "/segment?nx=12&ny=10&nz=8&sp=1,1,1&origin=0,0,0&axes=1,0,0,0,1,0,0,0,1",
                        raw=hu.tobytes(), headers={"Content-Type": "application/octet-stream"})
        lab = np.frombuffer(b, np.uint8).reshape(8, 10, 12)
        assert st == 200 and (lab > 0).sum() == 4 * 4 * 5 and json.loads(h["X-Structures"])[0]["label"] == 1
        print("health/segment OK")

        # ---- case store
        st, r = J(call(base, "POST", "/cases", {"name": "Hasta A - mandibula", "kind": "mandible", "fingerprint": "fp1"}))
        assert st == 200 and isinstance(r["id"], str); a = r["id"]
        time.sleep(0.01)
        st, r = J(call(base, "POST", "/cases", {"name": "Hasta B", "kind": "fibula", "fingerprint": "fp2"})); b_id = r["id"]
        st, lst = J(call(base, "GET", "/cases"))
        assert [c["id"] for c in lst] == [b_id, a] and lst[0]["n_versions"] == 0
        assert set(lst[0]) == {"id", "name", "kind", "fingerprint", "updated_at", "n_versions", "rev"}
        st, c = J(call(base, "GET", f"/cases/{a}"))
        assert c["draft"] is None and c["name"] == "Hasta A - mandibula" and c["updated_at"].endswith("Z")
        plan = {"planes": [{"p": [0, 0, 0], "N": [1, 0, 0]}], "segments": 2, "not": "çğış"}
        st, r = J(call(base, "PUT", f"/cases/{a}/draft", {"plan": plan})); assert r["ok"] is True
        st, c = J(call(base, "GET", f"/cases/{a}")); assert c["draft"] == plan and c["updated_at"] == r["updated_at"]
        st, lst = J(call(base, "GET", "/cases")); assert lst[0]["id"] == a       # newest first by update
        st, r1 = J(call(base, "POST", f"/cases/{a}/versions", {"plan": plan, "note": "ilk", "author": "dr x"}))
        st, r2 = J(call(base, "POST", f"/cases/{a}/versions", {"plan": {"v": 2}, "note": "ikinci", "author": "dr y"}))
        assert (r1["n"], r2["n"]) == (1, 2)
        st, r3 = J(call(base, "POST", f"/cases/{b_id}/versions", {"plan": {"x": 1}, "note": "", "author": "z"}))
        assert r3["n"] == 1
        st, vs = J(call(base, "GET", f"/cases/{a}/versions"))
        assert [v["n"] for v in vs] == [2, 1] and set(vs[0]) == {"n", "note", "author", "created_at"}
        st, v1 = J(call(base, "GET", f"/cases/{a}/versions/1")); assert v1["plan"] == plan and v1["note"] == "ilk"
        st, lst = J(call(base, "GET", "/cases")); assert {c["id"]: c["n_versions"] for c in lst} == {a: 2, b_id: 1}
        for path, m, body in [(f"/cases/nope", "GET", None), (f"/cases/nope/draft", "PUT", {"plan": {}}),
                              (f"/cases/nope/versions", "GET", None), (f"/cases/nope/versions", "POST", {"plan": {}}),
                              (f"/cases/{a}/versions/9", "GET", None), ("/nothing", "GET", None)]:
            st, r = J(call(base, m, path, body)); assert st == 404 and "error" in r, (path, st, r)
        st, r = J(call(base, "PUT", f"/cases/{a}/versions/1", {"plan": {}})); assert st == 405   # immutable
        print("cases OK")

        # ---- wrong field types are 400 (not a database error), an over-size upload can still read its 413, error answers carry CORS
        st, r = J(call(base, "POST", "/cases", {"name": "x", "kind": {"a": 1}, "fingerprint": [1]})); assert st == 400, (st, r)
        st, r = J(call(base, "POST", f"/cases/{a}/versions", {"plan": {}, "note": {"x": 1}, "author": ["a"]})); assert st == 400, (st, r)
        st, r = J(call(base, "PUT", f"/cases/{a}/draft", {"plan": {"blob": "x" * yolmed_server.MAX_PLAN_BODY}})); assert st == 413, (st, r)
        st, h, _ = call(base, "POST", "/segment?nx=1&ny=1&nz=1", raw=b"", headers={"Content-Type": "application/octet-stream"})
        assert st == 400 and h.get("Content-Type", "").startswith("application/json"), (st, dict(h))
        req_, _m = synthetic_case(0.6)
        st, r = J(call(base, "POST", "/guide", {"crop": req_, "mask_b64": "", "frame": {}, "g": {}, "planes": [{}] * (yolmed_server.MAX_PLANES + 1)}))
        assert st == 400, (st, r)
        print("robustness OK")

        # ---- guide
        crop, mask = synthetic_case()
        cw = 0.3 + 3.0
        req = {
            "crop": crop, "mask_b64": base64.b64encode(mask.tobytes()).decode(),
            "frame": {"p": [0, 0, 8], "u": [1, 0, 0], "v": [0, 1, 0], "n": [0, 0, 1]},
            "g": {"L": 30, "W": 16, "wrap": 4, "wall": 3, "clear": 0.3, "bridge": 3, "side": 1},
            "planes": [{"p": [-6, 0, 0], "N": [1, 0, 0], "w": 1.2},
                       {"p": [6, 0, 0], "N": [0.966, 0, 0.259], "w": 1.2}],
            "screws": [{"entry": [-11, 0, 8], "dir": [0, 0, -1], "d": 2.0, "D": 5.0, "sleeveH": 5.0},
                       {"entry": [11, -2, 7.75], "dir": [0, 0.25, -0.97], "d": 2.0, "D": 5.0, "sleeveH": 4.0}],
            "resolution": 0.2,
        }
        t = time.perf_counter()
        st, r = J(call(base, "POST", "/guide", req))
        wall_ms = (time.perf_counter() - t) * 1000
        assert st == 200, r
        print(f"guide: server {r['ms']} ms, round-trip {wall_ms:.0f} ms, stages {r['stage_ms']}, grid {r['grid']}")
        print(f"guide: faces {r['faces']}, volume {r['volume_mm3']:.1f} mm3, bodies {r['bodies']}, "
              f"watertight {r['watertight']}, dropped {r['dropped_fragments']}, STL {len(r['stl_b64']) * 3 // 4 / 1e6:.1f} MB")
        assert r["watertight"] is True and r["bodies"] == 1 and r9_ok(r), (r.get("issues"), r.get("repair"))
        tm = trimesh.load(io.BytesIO(base64.b64decode(r["stl_b64"])), file_type="stl")
        assert tm.is_watertight and tm.body_count == 1 and abs(tm.volume - r["volume_mm3"]) < 1e-3 * r["volume_mm3"]
        lo, hi = tm.bounds
        assert lo[0] >= -15.01 and hi[0] <= 15.01, tm.bounds              # |uu| <= L/2
        assert lo[1] >= -8.01 and hi[1] <= 8.01, tm.bounds                # |vv| <= W/2
        # nn >= -wrap: the wrap line is measured from the bone top found in the grid (as the preview does), so it may lie
        # a fraction of the 0.2 mm grid below the anchor plane
        assert lo[2] >= 8 - 4 - 0.1, tm.bounds
        R0 = 8.0
        probes = {
            "shell mid-wall (x=0)":            ([0, 0, R0 + 0.3 + 1.5], True),
            "clearance gap (x=0)":             ([0, 0, R0 + 0.1], False),
            "outside wall (x=0)":              ([0, 0, R0 + cw + 0.5], False),
            "slot 1, shell part (vv=0)":       ([-6, 0, R0 + 1.8], False),
            "slot 1, bridge part (vv=6.5)":      ([-6, 6.5, np.sqrt((R0 + cw + 1.0) ** 2 - 6.5 ** 2)], True),
            "drill hole axis in sleeve":       ([-11, 0, R0 + cw + 2.0], False),
            "sleeve wall":                     ([-11 + 2.0, 0, R0 + cw + 2.0], True),
            "sleeve does not enter clearance": ([-11 + 2.0, 0, R0 + 0.1], False),
            "beyond L/2":                      ([15.5, 0, R0 + 1.8], False),
        }
        inside = contains(tm, np.array([p for p, _ in probes.values()], float))
        for (name, (_, want)), got in zip(probes.items(), inside):
            assert bool(got) == want, f"probe '{name}': expected {want}, got {got}"
        print("guide geometry probes OK")
        # slot width follows the request's w (the fibula plan sends its slot width apart from the blade)
        for w, open_at_07 in ((0.8, False), (1.8, True)):
            rq = dict(req, planes=[dict(req["planes"][0], w=w), req["planes"][1]])
            st, rw = J(call(base, "POST", "/guide", rq)); assert st == 200 and rw["bodies"] == 1, (st, rw.get("bodies"))
            tw = trimesh.load(io.BytesIO(base64.b64decode(rw["stl_b64"])), file_type="stl")
            c0, cm, cp = contains(tw, np.array([[-6, 0, R0 + 1.8], [-6 - 0.7, 0, R0 + 1.8], [-6 + 0.7, 0, R0 + 1.8]], float))
            assert not bool(c0) and bool(cm) != open_at_07 and bool(cp) != open_at_07, (w, c0, cm, cp)
        print("slot width OK (0.8 / 1.8 mm)")
        # two separate guides: nothing between the cuts beyond a 3 mm flange, one body per side
        req2 = dict(req, gap={"A": req["planes"][0], "B": req["planes"][1], "flange": 3.0})
        st, r2 = J(call(base, "POST", "/guide", req2))
        assert st == 200 and r2["watertight"] is True and r2["bodies"] == 2, (st, r2.get("bodies"))
        tm2 = trimesh.load(io.BytesIO(base64.b64decode(r2["stl_b64"])), file_type="stl")
        got = contains(tm2, np.array([[-1, 0, R0 + 0.3 + 1.5], [-6 + 0.6 + 1.5, 0, R0 + 0.3 + 1.5], [-11 + 2.0, 0, R0 + cw + 2.0]], float))
        assert list(map(bool, got)) == [False, True, True], got
        print(f"split guide OK: bodies {r2['bodies']}, volume {r2['volume_mm3']:.1f} mm3")
        # wrap depth that follows the bone: a deeper limit at one end, never shallower than the plain wrap
        req3 = dict(req, wrap_profile=[[-15, -4], [0, -4], [15, -7]], g=dict(req["g"], W=24))
        st, r3 = J(call(base, "POST", "/guide", req3))
        assert st == 200 and r3["watertight"] is True and r3["bodies"] == 1, (st, r3.get("bodies"), r3.get("error"))
        tm3 = trimesh.load(io.BytesIO(base64.b64decode(r3["stl_b64"])), file_type="stl")
        assert tm3.bounds[0][2] >= 8 - 7 - 0.01, tm3.bounds
        deep_end, shallow_end = contains(tm3, np.array([[13, 10.6, 2.6], [-13, 10.6, 2.6]], float))
        assert bool(deep_end) and not bool(shallow_end), (deep_end, shallow_end)
        st, r = J(call(base, "POST", "/guide", dict(req, wrap_profile=[[0, -4], [0, -5]]))); assert st == 400, r
        print("wrap profile OK")
        # optional stop past the +v edge: the shell reaches around the bone edge there, not on the other side
        req4 = dict(req, stops={"pos": [4, 10], "neg": None})
        st, r4 = J(call(base, "POST", "/guide", req4))
        assert st == 200 and r4["watertight"] is True and r4["bodies"] == 1, (st, r4.get("bodies"), r4.get("error"))
        tm4 = trimesh.load(io.BytesIO(base64.b64decode(r4["stl_b64"])), file_type="stl")
        pos_lip, neg_lip = contains(tm4, np.array([[0, 9.8, 1.0], [0, -9.8, 1.0]], float))
        plain = contains(tm, np.array([[0, 9.8, 1.0]], float))[0]
        assert bool(pos_lip) and not bool(neg_lip) and not bool(plain), (pos_lip, neg_lip, plain)
        # never under the bone's bulge (no undercut): this shell point has bone above it along the seating normal
        assert not bool(contains(tm4, np.array([[0, 7.5, -4.5]], float))[0])
        st, r = J(call(base, "POST", "/guide", dict(req, stops={"pos": [40, 6]}))); assert st == 400, r
        print("stops OK")
        # ---- the preview's adaptive body (web/app.js buildGuide): the same request fields the studio sends
        # seat_dir: the insertion direction the preview chose is used as given (tilt 10 deg, azimuth 0 = towards +u)
        st, r5 = J(call(base, "POST", "/guide", dict(req, seat_dir={"tilt": 10, "az": 0})))
        assert st == 200 and r5["watertight"] and r5["bodies"] == 1 and r5["seat_dir"]["forced"] and (r5["seat_dir"]["tilt"], r5["seat_dir"]["az"]) == (10, 0), (st, r5.get("seat_dir"), r5.get("error"))
        assert r5["pieces"] == 1 and len(r5["screws"]) == 2 and all(s["ok"] for s in r5["screws"]), r5["screws"]
        st, r = J(call(base, "POST", "/guide", dict(req, seat_dir=[1, 2]))); assert st == 400, r
        # g.wrapU: a per-position wrap profile (the automatic sizing's), shallower towards +u: the body ends higher there
        req6 = dict(req, g=dict(req["g"], W=24, wrapU=[[-15, 4], [0, 4], [15, 2]]))
        st, r6 = J(call(base, "POST", "/guide", req6))
        assert st == 200 and r6["watertight"] and r6["bodies"] == 1, (st, r6.get("error"))
        tm6 = trimesh.load(io.BytesIO(base64.b64decode(r6["stl_b64"])), file_type="stl")
        deep_end, shallow_end = contains(tm6, np.array([[-13, 10.6, 5.0], [13, 10.6, 5.0]], float))     # nn = -3: inside the 4 mm wrap, outside the 2 mm one
        assert bool(deep_end) and not bool(shallow_end), (deep_end, shallow_end)
        # g.vc: the body centred 3 mm towards +v (the bone's lateral centre found by the sizing)
        req7 = dict(req, g=dict(req["g"], vc=3))
        st, r7 = J(call(base, "POST", "/guide", req7))
        assert st == 200 and r7["watertight"] and r7["bodies"] == 1, (st, r7.get("error"))
        tm7 = trimesh.load(io.BytesIO(base64.b64decode(r7["stl_b64"])), file_type="stl")
        # shell points on the bone: vv = -5.9 lies in the centred body only, vv = 8.5 in the shifted one only
        shifted = contains(tm7, np.array([[0, -5.88, 7.84], [0, 8.5, 4.9]], float)); centred = contains(tm, np.array([[0, -5.88, 7.84], [0, 8.5, 4.9]], float))
        assert list(map(bool, shifted)) == [False, True] and list(map(bool, centred)) == [True, False], (shifted, centred)
        # a screw whose sleeve would float (entry 30 mm beyond the guide): no sleeve, no hole, reported as no_body
        req8 = dict(req, screws=req["screws"] + [{"entry": [60, 0, 8], "dir": [0, 0, -1], "d": 2.0, "D": 5.0, "sleeveH": 5.0}])
        st, r8 = J(call(base, "POST", "/guide", req8))
        assert st == 200 and r8["watertight"] and r8["bodies"] == 1 and len(r8["screws"]) == 3 and r8["screws"][2].get("no_body") is True, (st, r8.get("screws"), r8.get("error"))
        # ... and the answer says the STL is not production-ready, naming the screw (the studio blocks the package)
        assert r8["production_ok"] is False and {"code": "screw_no_body", "screw": 2} in r8["issues"] and r8["screws_missing"] == 1, r8["issues"]
        assert r9_ok(r5), r5.get("issues")
        # the same request gives the same STL (deterministic production)
        st, r9 = J(call(base, "POST", "/guide", req))
        assert r9["stl_b64"] == J(call(base, "POST", "/guide", req))[1]["stl_b64"]
        print("adaptive body fields OK")
        st, r = J(call(base, "POST", "/guide", {"crop": crop})); assert st == 400 and "error" in r
        # the connecting bar (kind "bar"): rod path + two pads with holes -> one closed body, the holes open, clearance
        # from the bone the request carries (here a slab 10 mm below the rod)
        bar = {"path": [[-20, 0, 0], [-20, 0, -8], [20, 0, -8], [20, 0, 0]], "r": 2.0,
               "pads": [{"c": [-20, 0, 2], "axis": [0, 0, 1], "R": 3.5, "T": 4, "hole": 1.1}, {"c": [20, 0, 2], "axis": [0, 0, 1], "R": 3.5, "T": 4, "hole": 1.1}]}
        bsp = 0.5; bn = (100, 30, 60)
        bmask = np.zeros(bn[::-1], np.uint8)
        bz = (np.arange(bn[2]) * bsp - 30.0); bmask[(bz < -20), :, :] = 1
        bcrop = {"nx": bn[0], "ny": bn[1], "nz": bn[2], "sp": [bsp] * 3, "origin": [-25.0, -7.5, -30.0], "axes": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}
        st, rb = J(call(base, "POST", "/guide", {"kind": "bar", "resolution": 0.2, "bar": bar, "crop": bcrop, "mask_b64": base64.b64encode(bmask.tobytes()).decode()}))
        assert st == 200 and rb["watertight"] and rb["bodies"] == 1, (st, rb.get("error"))
        tmb = trimesh.load(io.BytesIO(base64.b64decode(rb["stl_b64"])), file_type="stl")
        hole, rod, pad = contains(tmb, np.array([[-20, 0, 2], [0, 0, -8], [-22.5, 0, 2]], float))
        assert not bool(hole) and bool(rod) and bool(pad), (hole, rod, pad)
        assert rb["in_bone_verts"] == 0 and 9.0 < rb["bone_clear_mm"] < 10.5, (rb["bone_clear_mm"], rb["in_bone_verts"])
        st, r = J(call(base, "POST", "/guide", {"kind": "bar", "bar": dict(bar, r=-1)})); assert st == 400 and "error" in r
        print("connecting bar OK")
    finally:
        srv.shutdown(); srv.server_close()
        shutil.rmtree(tmp, ignore_errors=True)
    print("ALL TESTS PASSED")


if __name__ == "__main__":
    main()
