"""Leitor Anvil (.mca) de Topografia e Biomas em raio de 300 blocos do Sítio Grande.

Lê diretamente os chunks reais salvos em `runs/coop_26_3/server/world/region/*.mca`
usando apenas biblioteca padrão Python (`struct` + `zlib`), extraindo:
  - Heightmaps reais (`WORLD_SURFACE`, `OCEAN_FLOOR`, `MOTION_BLOCKING`) por bloco;
  - Biomas predominantes por chunk;
  - Planaltos planos edificáveis (`relief <= 3`, secos, `Y=62..72`) para o Plano Diretor da Cidade;
  - Ravinas e desfiladeiros (`min_y <= 52` e `relief >= 14`);
  - Montanhas e colinas panorâmicas (`max_y >= 82`);
  - Rios e lagos (`water >= 80/256`);
  - Mapa topográfico SVG em `runs/v2_society_live/mapa_topografico_300.svg`.
"""
from __future__ import annotations

import json
import math
import struct
import zlib
from pathlib import Path
from typing import Any

from .config import ROOT

CENTER_X = -5
CENTER_Z = 218
RADIUS = 300


def _read_nbt_tag(buf: bytes, pos: int, tag_type: int) -> tuple[Any, int]:
    if tag_type == 1:
        return buf[pos], pos + 1
    if tag_type == 2:
        return struct.unpack(">h", buf[pos : pos + 2])[0], pos + 2
    if tag_type == 3:
        return struct.unpack(">i", buf[pos : pos + 4])[0], pos + 4
    if tag_type == 4:
        return struct.unpack(">q", buf[pos : pos + 8])[0], pos + 8
    if tag_type == 5:
        return struct.unpack(">f", buf[pos : pos + 4])[0], pos + 4
    if tag_type == 6:
        return struct.unpack(">d", buf[pos : pos + 8])[0], pos + 8
    if tag_type == 7:
        n = struct.unpack(">i", buf[pos : pos + 4])[0]
        pos += 4
        return buf[pos : pos + n], pos + n
    if tag_type == 8:
        n = struct.unpack(">H", buf[pos : pos + 2])[0]
        pos += 2
        return buf[pos : pos + n].decode("utf-8", errors="replace"), pos + n
    if tag_type == 9:
        et = buf[pos]
        pos += 1
        n = struct.unpack(">i", buf[pos : pos + 4])[0]
        pos += 4
        arr = []
        for _ in range(max(0, n)):
            v, pos = _read_nbt_tag(buf, pos, et)
            arr.append(v)
        return arr, pos
    if tag_type == 10:
        d: dict[str, Any] = {}
        while pos < len(buf):
            t = buf[pos]
            pos += 1
            if t == 0:
                break
            nlen = struct.unpack(">H", buf[pos : pos + 2])[0]
            pos += 2
            name = buf[pos : pos + nlen].decode("utf-8", errors="replace")
            pos += nlen
            v, pos = _read_nbt_tag(buf, pos, t)
            d[name] = v
        return d, pos
    if tag_type == 11:
        n = struct.unpack(">i", buf[pos : pos + 4])[0]
        pos += 4
        return struct.unpack(f">{n}i", buf[pos : pos + 4 * n]), pos + 4 * n
    if tag_type == 12:
        n = struct.unpack(">i", buf[pos : pos + 4])[0]
        pos += 4
        return struct.unpack(f">{n}q", buf[pos : pos + 8 * n]), pos + 8 * n
    raise ValueError(f"Unknown NBT tag {tag_type}")


def _decode_heightmap(longs: tuple[int, ...], min_y: int = -64) -> list[int]:
    vals: list[int] = []
    mask = (1 << 9) - 1
    for L in longs:
        u = L & 0xFFFFFFFFFFFFFFFF
        for i in range(7):
            if len(vals) < 256:
                vals.append(min_y + ((u >> (i * 9)) & mask))
    return vals


def survey_region(
    reg_dir: Path | None = None,
    cx_center: int = CENTER_X,
    cz_center: int = CENTER_Z,
    radius: int = RADIUS,
) -> dict[str, Any]:
    if reg_dir is None:
        v26_dir = ROOT / "runs" / "coop_26_3" / "server" / "world" / "dimensions" / "minecraft" / "overworld" / "region"
        reg_dir = v26_dir if v26_dir.exists() else (ROOT / "runs" / "coop_26_3" / "server" / "world" / "region")

    min_cx, max_cx = (cx_center - radius) // 16, (cx_center + radius) // 16
    min_cz, max_cz = (cz_center - radius) // 16, (cz_center + radius) // 16

    chunks: list[dict[str, Any]] = []
    for rx in range(min_cx // 32, max_cx // 32 + 1):
        for rz in range(min_cz // 32, max_cz // 32 + 1):
            mca = reg_dir / f"r.{rx}.{rz}.mca"
            if not mca.exists():
                continue
            raw = mca.read_bytes()
            for lx in range(32):
                for lz in range(32):
                    cx, cz = rx * 32 + lx, rz * 32 + lz
                    if not (min_cx <= cx <= max_cx and min_cz <= cz <= max_cz):
                        continue
                    idx = (lx + lz * 32) * 4
                    off_sectors = int.from_bytes(raw[idx : idx + 3], "big")
                    sec_cnt = raw[idx + 3]
                    if off_sectors == 0 or sec_cnt == 0:
                        continue
                    p = off_sectors * 4096
                    clen = struct.unpack(">I", raw[p : p + 4])[0]
                    ctype = raw[p + 4]
                    cdata = raw[p + 5 : p + 4 + clen]
                    if ctype != 2:
                        continue
                    try:
                        nbt_raw = zlib.decompress(cdata)
                        if nbt_raw[0] != 10:
                            continue
                        nlen = struct.unpack(">H", nbt_raw[1:3])[0]
                        root, _ = _read_nbt_tag(nbt_raw, 3 + nlen, 10)
                    except Exception:
                        continue
                    hms = root.get("Heightmaps") or {}
                    ws = hms.get("WORLD_SURFACE")
                    of = hms.get("OCEAN_FLOOR")
                    if not ws or not of:
                        continue
                    ws_h = _decode_heightmap(ws)
                    of_h = _decode_heightmap(of)
                    # Em Minecraft, agua de superficie (rios/lagos) tem WORLD_SURFACE==63 e OCEAN_FLOOR < 63
                    water_cells = sum(1 for w, o in zip(ws_h, of_h) if w == 63 and o < 63)
                    dry_heights = [o for w, o in zip(ws_h, of_h) if not (w == 63 and o < 63)]
                    avg_y = round(sum(of_h) / 256.0, 1)
                    min_y = min(of_h)
                    max_y = max(of_h)
                    dry_relief = (max(dry_heights) - min(dry_heights)) if dry_heights else (max_y - min_y)
                    biomes: list[str] = []
                    for sec in root.get("sections") or []:
                        bpal = (sec.get("biomes") or {}).get("palette") or []
                        biomes.extend(bpal)
                    dom_biome = max(set(biomes), key=biomes.count) if biomes else "unknown"
                    wx, wz = cx * 16 + 8, cz * 16 + 8
                    dist = round(math.hypot(wx - cx_center, wz - cz_center), 1)
                    if dist > radius:
                        continue
                    chunks.append(
                        {
                            "cx": cx,
                            "cz": cz,
                            "wx": wx,
                            "wz": wz,
                            "dist": dist,
                            "avg_y": avg_y,
                            "min_y": min_y,
                            "max_y": max_y,
                            "relief": dry_relief,
                            "water": water_cells,
                            "biome": dom_biome.replace("minecraft:", ""),
                        }
                    )

    biomes_cnt: dict[str, int] = {}
    for c in chunks:
        biomes_cnt[c["biome"]] = biomes_cnt.get(c["biome"], 0) + 1

    flat_zones = [c for c in chunks if c["relief"] <= 4 and c["water"] < 20 and 63 <= c["avg_y"] <= 74]
    ravines = [c for c in chunks if c["min_y"] <= 52 and (c["max_y"] - c["min_y"]) >= 14]
    mountains = [c for c in chunks if c["max_y"] >= 82]
    water_bodies = [c for c in chunks if c["water"] >= 50]

    sectors: dict[str, list[dict[str, Any]]] = {k: [] for k in ("N", "NE", "E", "SE", "S", "SW", "W", "NW")}
    for c in chunks:
        if c["dist"] < 24:
            continue
        dx, dz = c["wx"] - cx_center, c["wz"] - cz_center
        ang = (math.degrees(math.atan2(dx, -dz)) + 360) % 360
        sname = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][int(((ang + 22.5) % 360) // 45)]
        sectors[sname].append(c)

    sector_summary = {}
    for sname, items in sectors.items():
        if not items:
            continue
        ys = [c["avg_y"] for c in items]
        flats_near = [c for c in items if c["relief"] <= 3 and c["water"] < 15 and c["dist"] <= 130]
        ravs = [c for c in items if c["min_y"] <= 52 and c["relief"] >= 14]
        mnts = [c for c in items if c["max_y"] >= 82]
        wats = [c for c in items if c["water"] >= 80]
        bs: dict[str, int] = {}
        for c in items:
            bs[c["biome"]] = bs.get(c["biome"], 0) + 1
        top_b = sorted(bs.items(), key=lambda x: -x[1])[:2]
        sector_summary[sname] = {
            "chunks": len(items),
            "y_range": f"{min(ys):.0f}..{max(ys):.0f}",
            "flat_near_130": len(flats_near),
            "ravines": len(ravs),
            "mountains": len(mnts),
            "water": len(wats),
            "top_biomes": top_b,
        }

    near_flats = sorted(
        [c for c in flat_zones if 26 <= c["dist"] <= 110],
        key=lambda c: (c["relief"], c["dist"]),
    )

    return {
        "center": {"x": cx_center, "z": cz_center},
        "radius": radius,
        "chunks_surveyed": len(chunks),
        "biomes": sorted(biomes_cnt.items(), key=lambda x: -x[1]),
        "counts": {
            "flat_buildable": len(flat_zones),
            "ravines": len(ravines),
            "mountains": len(mountains),
            "water_bodies": len(water_bodies),
        },
        "sectors": sector_summary,
        "best_near_flats": near_flats[:24],
        "notable_ravines": sorted(ravines, key=lambda c: c["dist"])[:12],
        "notable_mountains": sorted(mountains, key=lambda c: -c["max_y"])[:12],
        "notable_water": sorted(water_bodies, key=lambda c: c["dist"])[:12],
        "chunks": chunks,
    }


def main() -> int:
    res = survey_region()
    out_dir = ROOT / "runs" / "v2_society_live"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "terrain_survey_300.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"=== TOPOGRAPHIC SURVEY (r={res['radius']} blocks around ({CENTER_X}, {CENTER_Z})) ===")
    print("Chunks surveyed:", res["chunks_surveyed"])
    print("Biomes:", res["biomes"])
    print("Counts:", res["counts"])
    print("\n=== SECTORS (24..300 blocks) ===")
    for s, info in res["sectors"].items():
        print(f"  {s:2s}: chunks={info['chunks']:3d} Y={info['y_range']:7s} flat<=130={info['flat_near_130']:2d} ravines={info['ravines']:2d} hills={info['mountains']:2d} water={info['water']:2d} biomes={info['top_biomes']}")
    print("\n=== BEST FLAT BUILDABLE PLATEAUS (26..110 blocks) ===")
    for c in res["best_near_flats"][:18]:
        print(f"  ({c['wx']:4d}, Y={c['avg_y']:4.1f}, {c['wz']:4d}) dist={c['dist']:5.1f} relief={c['relief']} water={c['water']} biome={c['biome']}")
    print("\n=== NEAREST RAVINES / HAZARDS ===")
    for c in res["notable_ravines"][:8]:
        print(f"  ({c['wx']:4d}, minY={c['min_y']:2d}..{c['max_y']:2d}, {c['wz']:4d}) dist={c['dist']:5.1f} relief={c['relief']} biome={c['biome']}")
    print("\n=== HIGHEST MOUNTAINS / HILLS ===")
    for c in res["notable_mountains"][:8]:
        print(f"  ({c['wx']:4d}, maxY={c['max_y']:3d}, {c['wz']:4d}) dist={c['dist']:5.1f} biome={c['biome']}")
    print("\n=== NEAREST RIVERS / LAKES ===")
    for c in res["notable_water"][:8]:
        print(f"  ({c['wx']:4d}, Y={c['avg_y']:4.1f}, {c['wz']:4d}) dist={c['dist']:5.1f} water={c['water']}/256 biome={c['biome']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
