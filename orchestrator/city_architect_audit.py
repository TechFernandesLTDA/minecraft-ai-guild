"""Auditor Arquitetônico 3D Real da Cidade & Casas (Minecraft 26.4 Anvil .mca).

Executa `save-all flush` via RCON e lê diretamente os blocos 3D `(x, y, z)` das
seções NBT dos arquivos `.mca` para avaliar profundamente cada construção:
  - Casa Grande (telhado limpo, ausência de caixa de acácia colada, buracos no gramado);
  - As 5 Casas Individuais (fundações, paredes, telhado, portas, janelas/vidro,
    cama, baú, bancada, iluminação, buracos no chão);
  - Espaços Comuns (Praça Central, Biblioteca, Mercado);
  - Ruas & Calçadas (Avenida Leste, Avenida Oeste, Alameda Oeste).

Gera diagnóstico detalhado com notas (0–10) e recomendações cirúrgicas para a
próxima rodada de evolução dos agentes.
"""
from __future__ import annotations

import json
import math
import struct
import time
import zlib
from pathlib import Path
from typing import Any

from rcon.source import Client as RconClient

from .config import ROOT
from .terrain_survey import _read_nbt_tag

REG_DIR = ROOT / "runs" / "coop_26_3" / "server" / "world" / "dimensions" / "minecraft" / "overworld" / "region"
SERVER_PROPS = ROOT / "runs" / "coop_26_3" / "server" / "server.properties"
AUDIT_LOG = ROOT / "runs" / "v2_society_live" / "architect_audits.jsonl"


def flush_world_via_rcon() -> bool:
    try:
        props = SERVER_PROPS.read_text(encoding="utf-8")
        pw = [l.split("=", 1)[1].strip() for l in props.splitlines() if l.startswith("rcon.password=")][0]
        with RconClient("127.0.0.1", 25556, passwd=pw, timeout=5) as c:
            c.run("save-all flush")
        time.sleep(0.8)
        return True
    except Exception:
        return False


class WorldBlockReader:
    """Leitor sob demanda de blocos 3D em arquivos Anvil 26.4 (.mca)."""

    def __init__(self, reg_dir: Path = REG_DIR) -> None:
        self.reg_dir = reg_dir
        self._chunk_cache: dict[tuple[int, int], dict[int, tuple[list[str], list[int] | None]]] = {}

    def _load_chunk(self, cx: int, cz: int) -> dict[int, tuple[list[str], list[int] | None]]:
        key = (cx, cz)
        if key in self._chunk_cache:
            return self._chunk_cache[key]
        sections_map: dict[int, tuple[list[str], list[int] | None]] = {}
        rx, rz = cx // 32, cz // 32
        mca = self.reg_dir / f"r.{rx}.{rz}.mca"
        if not mca.exists():
            self._chunk_cache[key] = sections_map
            return sections_map
        raw = mca.read_bytes()
        lx, lz = cx % 32, cz % 32
        idx = (lx + lz * 32) * 4
        off = int.from_bytes(raw[idx : idx + 3], "big")
        cnt = raw[idx + 3]
        if off == 0 or cnt == 0:
            self._chunk_cache[key] = sections_map
            return sections_map
        p = off * 4096
        clen = struct.unpack(">I", raw[p : p + 4])[0]
        ctype = raw[p + 4]
        if ctype != 2:
            self._chunk_cache[key] = sections_map
            return sections_map
        try:
            nbt_raw = zlib.decompress(raw[p + 5 : p + 4 + clen])
            nlen = struct.unpack(">H", nbt_raw[1:3])[0]
            root, _ = _read_nbt_tag(nbt_raw, 3 + nlen, 10)
        except Exception:
            self._chunk_cache[key] = sections_map
            return sections_map

        for sec in root.get("sections") or []:
            sy = sec.get("Y")
            if sy is None:
                continue
            if sy > 127:
                sy -= 256
            bs = sec.get("block_states") or {}
            pal_raw = bs.get("palette") or []
            palette = [
                str(e.get("Name", "minecraft:air") if isinstance(e, dict) else e).replace("minecraft:", "")
                for e in pal_raw
            ]
            data_longs = bs.get("data")
            if not palette:
                continue
            if len(palette) == 1 or not data_longs:
                sections_map[sy] = (palette, None)
            else:
                bits = max(4, math.ceil(math.log2(len(palette))))
                per_long = 64 // bits
                mask = (1 << bits) - 1
                indices: list[int] = []
                for L in data_longs:
                    u = L & 0xFFFFFFFFFFFFFFFF
                    for i in range(per_long):
                        if len(indices) < 4096:
                            indices.append((u >> (i * bits)) & mask)
                sections_map[sy] = (palette, indices)

        self._chunk_cache[key] = sections_map
        return sections_map

    def get_block(self, x: int, y: int, z: int) -> str:
        cx, cz = x // 16, z // 16
        sy = y // 16
        secs = self._load_chunk(cx, cz)
        entry = secs.get(sy)
        if not entry:
            return "air"
        palette, indices = entry
        if indices is None:
            return palette[0]
        lx, ly, lz = x % 16, y % 16, z % 16
        bidx = (ly << 8) | (lz << 4) | lx
        if bidx >= len(indices):
            return "air"
        pi = indices[bidx]
        return palette[pi] if pi < len(palette) else "air"


def audit_structure(
    reader: WorldBlockReader,
    name: str,
    x1: int,
    x2: int,
    z1: int,
    z2: int,
    y_floor: int = 64,
    y_top: int = 71,
    kind: str = "house",
) -> dict[str, Any]:
    counts: dict[str, int] = {}
    wall_blocks = 0
    roof_blocks = 0
    floor_holes = 0
    doors = 0
    windows = 0
    beds = 0
    chests = 0
    tables = 0
    furnaces = 0
    bookshelves = 0
    lights = 0
    signs = 0

    for x in range(min(x1, x2), max(x1, x2) + 1):
        for z in range(min(z1, z2), max(z1, z2) + 1):
            b_ground = reader.get_block(x, y_floor - 1, z)
            if b_ground in ("air", "cave_air", "water"):
                floor_holes += 1
            for y in range(y_floor, y_top + 1):
                b = reader.get_block(x, y, z)
                if b in ("air", "cave_air", "short_grass", "tall_grass"):
                    continue
                counts[b] = counts.get(b, 0) + 1
                if b.endswith("_door"):
                    doors += 1
                elif "glass" in b:
                    windows += 1
                elif b.endswith("_bed"):
                    beds += 1
                elif b in ("chest", "barrel"):
                    chests += 1
                elif b == "crafting_table":
                    tables += 1
                elif b in ("furnace", "blast_furnace", "smoker"):
                    furnaces += 1
                elif b == "bookshelf":
                    bookshelves += 1
                elif "torch" in b or "lantern" in b:
                    lights += 1
                elif "sign" in b:
                    signs += 1
                elif b.endswith("_planks") or b.endswith("_log") or b in ("cobblestone", "stone_bricks", "andesite", "oak_stairs", "spruce_stairs", "acacia_stairs"):
                    if y <= y_floor + 2:
                        wall_blocks += 1
                    else:
                        roof_blocks += 1

    issues: list[str] = []
    score = 0.0
    if kind == "house":
        if wall_blocks >= 35:
            score += 3.0
        elif wall_blocks >= 12:
            score += 1.5
            issues.append(f"paredes parciais ({wall_blocks} blocos)")
        else:
            issues.append(f"quase sem paredes ({wall_blocks} blocos)")
        if roof_blocks >= 20:
            score += 2.0
        else:
            issues.append(f"telhado incompleto ({roof_blocks} blocos)")
        if doors >= 1:
            score += 1.0
        else:
            issues.append("sem porta")
        if windows >= 2:
            score += 1.0
        else:
            issues.append("sem janelas de vidro")
        if beds >= 1:
            score += 1.0
        else:
            issues.append("sem cama")
        if chests >= 1 and tables >= 1:
            score += 1.0
        else:
            issues.append("falta baú ou crafting_table")
        if lights >= 1:
            score += 0.5
        else:
            issues.append("sem iluminação interna")
        if signs >= 1:
            score += 0.5
        else:
            issues.append("sem placa identificadora")
        if floor_holes > 2:
            score = max(0.0, score - 1.0)
            issues.append(f"{floor_holes} buracos no piso")
    elif kind == "library":
        score += min(3.0, wall_blocks / 15.0)
        score += min(2.0, roof_blocks / 12.0)
        score += 2.0 if bookshelves >= 4 else (1.0 if bookshelves >= 1 else 0.0)
        score += 1.0 if doors >= 1 else 0.0
        score += 1.0 if windows >= 2 else 0.0
        score += 1.0 if lights >= 2 else 0.0
        if bookshelves == 0:
            issues.append("0 estantes (bookshelf)")
        if roof_blocks < 15:
            issues.append(f"telhado incompleto ({roof_blocks})")
        if doors == 0:
            issues.append("sem porta")
        if windows == 0:
            issues.append("sem janelas de vidro")
    elif kind == "market":
        score += min(4.0, (wall_blocks + roof_blocks) / 10.0)
        score += 3.0 if chests >= 2 else (1.5 if chests == 1 else 0.0)
        score += 2.0 if lights >= 2 else (1.0 if lights == 1 else 0.0)
        score += 1.0 if signs >= 1 else 0.0
        if chests < 2:
            issues.append(f"poucos baús de troca ({chests})")
        if lights < 2:
            issues.append(f"pouca iluminação ({lights})")
        if signs == 0:
            issues.append("sem placa identificadora")
    elif kind == "plaza":
        paved = 0
        for x in range(min(x1, x2), max(x1, x2) + 1):
            for z in range(min(z1, z2), max(z1, z2) + 1):
                b = reader.get_block(x, y_floor - 1, z)
                if b in ("cobblestone", "stone_bricks", "andesite", "oak_planks", "spruce_planks", "smooth_stone"):
                    paved += 1
        total_area = (abs(x2 - x1) + 1) * (abs(z2 - z1) + 1)
        pct = round((paved / max(1, total_area)) * 100, 1)
        score = min(10.0, (pct / 100.0) * 7.0 + min(3.0, lights * 0.75))
        if pct < 60:
            issues.append(f"pavimentação baixa ({pct}%)")
        if lights < 4:
            issues.append(f"faltam postes iluminados ({lights}/4)")
        return {
            "name": name,
            "score": round(score, 1),
            "paved_pct": pct,
            "lights": lights,
            "floor_holes": floor_holes,
            "issues": issues,
        }

    return {
        "name": name,
        "score": round(min(10.0, score), 1),
        "wall_blocks": wall_blocks,
        "roof_blocks": roof_blocks,
        "doors": doors,
        "windows": windows,
        "beds": beds,
        "chests": chests,
        "tables": tables,
        "bookshelves": bookshelves,
        "lights": lights,
        "signs": signs,
        "floor_holes": floor_holes,
        "issues": issues,
    }


def audit_road(reader: WorldBlockReader, name: str, x1: int, z1: int, x2: int, z2: int, y: int = 64) -> dict[str, Any]:
    paved = 0
    total = 0
    lights = 0
    holes = 0
    PAVE_SET = {"cobblestone", "stone_bricks", "andesite", "gravel", "oak_planks", "spruce_planks", "acacia_planks", "dirt_path"}
    for x in range(min(x1, x2), max(x1, x2) + 1):
        for z in range(min(z1, z2), max(z1, z2) + 1):
            total += 1
            b = reader.get_block(x, y - 1, z)
            if b in PAVE_SET:
                paved += 1
            elif b in ("air", "cave_air"):
                holes += 1
            for ly in (y, y + 1, y + 2):
                bl = reader.get_block(x, ly, z)
                if "torch" in bl or "lantern" in bl:
                    lights += 1
    pct = round((paved / max(1, total)) * 100, 1)
    return {
        "name": name,
        "paved_pct": pct,
        "paved_blocks": paved,
        "total_blocks": total,
        "lights": lights,
        "holes": holes,
    }


def run_full_audit() -> dict[str, Any]:
    flush_world_via_rcon()
    r = WorldBlockReader()

    # 1. Auditoria do Sítio Grande (caixa de acácia residual, lixo no telhado, buracos)
    acacia_box_left = 0
    roof_junk_left = 0
    lawn_holes = 0
    for x in range(-21, 19):
        for z in range(206, 236):
            if r.get_block(x, 63, z) in ("air", "cave_air"):
                lawn_holes += 1
            for y in range(64, 77):
                b = r.get_block(x, y, z)
                if b == "acacia_planks":
                    acacia_box_left += 1
                if y >= 69 and -14 <= x <= 4 and 216 <= z <= 230 and b in ("dirt", "cobblestone", "coarse_dirt"):
                    roof_junk_left += 1

    buildings = [
        audit_structure(r, "Casa Antigravity (-44,64,224)", -44, -38, 224, 230, 64, 71, "house"),
        audit_structure(r, "Casa Atlas (-58,64,210)", -58, -52, 210, 216, 64, 71, "house"),
        audit_structure(r, "Casa Orion (-58,64,234)", -58, -52, 234, 240, 64, 71, "house"),
        audit_structure(r, "Casa Flora (58,64,210)", 58, 64, 210, 216, 64, 71, "house"),
        audit_structure(r, "Casa Iris (58,64,228)", 58, 64, 228, 234, 64, 71, "house"),
        audit_structure(r, "Biblioteca (42,64,196)", 39, 45, 193, 199, 64, 71, "library"),
        audit_structure(r, "Mercado (42,64,236)", 37, 47, 234, 238, 64, 70, "market"),
        audit_structure(r, "Praça Central (42,64,216)", 38, 46, 212, 220, 64, 68, "plaza"),
    ]

    roads = [
        audit_road(r, "Avenida Leste (27..62, z=214..218)", 27, 214, 62, 218, 64),
        audit_road(r, "Avenida Oeste (-62..-27, z=214..218)", -62, 214, -27, 218, 64),
        audit_road(r, "Alameda Oeste (x=-58..-54, z=206..240)", -58, 206, -54, 240, 64),
    ]

    avg_score = round(sum(b["score"] for b in buildings) / max(1, len(buildings)), 2)
    report = {
        "ts": int(time.time()),
        "sitio_grande": {
            "acacia_box_blocks_left": acacia_box_left,
            "roof_junk_blocks_left": roof_junk_left,
            "lawn_holes": lawn_holes,
        },
        "avg_city_score": avg_score,
        "buildings": buildings,
        "roads": roads,
    }
    AUDIT_LOG.parent.mkdir(parents=True, exist_ok=True)
    with AUDIT_LOG.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(report, ensure_ascii=False) + "\n")
    return report


def main() -> int:
    rep = run_full_audit()
    sg = rep["sitio_grande"]
    print(f"=== AUDITORIA ARQUITETÔNICA 3D REAL (Nota Média da Cidade: {rep['avg_city_score']}/10) ===")
    print(f"Sítio Grande: caixa_acacia_restante={sg['acacia_box_blocks_left']} blocos | lixo_telhado={sg['roof_junk_blocks_left']} | buracos_gramado={sg['lawn_holes']}")
    print("\n--- EDIFÍCIOS & ESPAÇOS COMUNS ---")
    for b in rep["buildings"]:
        iss = ", ".join(b["issues"]) if b["issues"] else "impecável!"
        print(f"  {b['name']:32s} | Nota={b['score']:4.1f}/10 | {iss}")
    print("\n--- RUAS & CALÇADAS ---")
    for rd in rep["roads"]:
        print(f"  {rd['name']:40s} | Pavimentado={rd['paved_pct']:5.1f}% ({rd['paved_blocks']}/{rd['total_blocks']}) | Luzes={rd['lights']} | Buracos={rd['holes']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
