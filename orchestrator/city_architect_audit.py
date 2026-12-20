"""Auditor Arquitetônico 3D Real v3.0 — Minecraft 26.4 (NBT DataVersion 5136+).

Suporta nativamente o formato heterogêneo de `block_states.palette` do Minecraft 26.4
(`{"": "minecraft:..."}`, `{"id": "minecraft:...", "properties": {...}}` e legado `{"Name": ...}`),
garantindo visão raio-X 100% exata de cada bloco 3D `(x, y, z)` sem falsos positivos.

Avalia com rigor estético e funcional real (0–10):
  1. Sítio Grande & Paisagem Global (r=75): caixas intrusas, folhas flutuantes no céu,
     crateras/buracos de superfície (profundidade 1–5) e caminhos de rato 1×2;
  2. Praça Central: exige pavimentação mista, fonte central com água, bancos (*_stairs),
     flores/canteiros, árvores ornamentais e lanternas (nunca mais dá 9.9 para piso cinza!);
  3. 5 Casas Individuais: exige contraste madeira/pedra (penaliza prisões 100% cobblestone!),
     pilares de tora, telhado inclinado com escadas (*_stairs), janelas de vidro, porta,
     cama, baú, crafting_table, fornalha, lanterna/tocha, placa e 0 buracos;
  4. Biblioteca (estantes bookshelf), Mercado (barracas, baús, lanternas, placas),
     Mina Organizada (portal + escadaria ampla 3×3) e Ruas com Calçadas.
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

FLOWER_BLOCKS = {
    "dandelion", "poppy", "blue_orchid", "allium", "azure_bluet",
    "red_tulip", "orange_tulip", "white_tulip", "pink_tulip",
    "oxeye_daisy", "cornflower", "lily_of_the_valley", "lilac",
    "rose_bush", "peony", "sunflower", "pink_petals", "flower_pot",
    "potted_poppy", "potted_dandelion", "potted_oak_sapling", "sweet_berry_bush",
}
AIR_LIKE = {"air", "cave_air", "void_air"}
PASSABLE_PLANT = {"short_grass", "tall_grass", "fern", "large_fern", "dead_bush"}

# Canonical contract constants (synced with urban_master_plan.js)
OPERATIONAL_RADIUS_3X = {
    "center": (-5, 64, 218),
    "core_radius": 90,
    "radius": 270,
    "min_x": -275,
    "max_x": 265,
    "min_z": -52,
    "max_z": 488,
    "min_y": -60,
    "max_y": 160,
}
SITIO_GRANDE_UNDERGROUND_NO_DIG = {
    "x1": -24,
    "x2": 24,
    "z1": 196,
    "z2": 250,
    "max_y": 63,
}
CORE_VILLAGE_UNDERGROUND_NO_DIG = {
    "x1": -72,
    "x2": 74,
    "z1": 190,
    "z2": 252,
    "max_y": 63,
}
NORTH_RAVINE_RESERVE = {
    "x1": -14,
    "x2": 28,
    "z1": 162,
    "z2": 194,
    "top_y": 64,
    "bottom_y": 7,
    "rim_guard_z": 192,
}
OFFSITE_MINING_DISTRICT = {
    "x1": -145,
    "x2": -90,
    "z1": 135,
    "z2": 190,
    "min_y": -54,
    "max_y": 85,
    "anchor": (-115, 64, 165),
}
CASA_VEGA_LOT = {
    "x1": 100,
    "x2": 116,
    "z1": 220,
    "z2": 236,
    "anchor": (108, 64, 228),
    "door": (108, 64, 220),
}


def _extract_block_name(entry: Any) -> str:
    if isinstance(entry, str):
        raw = entry
    elif isinstance(entry, dict):
        raw = entry.get("Name") or entry.get("id") or entry.get("") or "minecraft:air"
    else:
        raw = "minecraft:air"
    return str(raw).replace("minecraft:", "")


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
            palette = [_extract_block_name(e) for e in pal_raw]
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


def scan_landscape_defects(reader: WorldBlockReader) -> dict[str, Any]:
    """Varredura 3D real da paisagem urbana (r=68 ao redor da vila) atrás de defeitos visuais."""
    acacia_in_sitio = 0
    acacia_coords: list[tuple[int, int, int]] = []
    roof_junk = 0
    floating_leaves = 0
    surface_craters = 0
    rat_tunnels = 0

    # 1. Caixa de acácia intrusa e lixo no telhado dentro do Sítio Grande (-22..22, z=200..238)
    for x in range(-22, 23):
        for z in range(200, 239):
            for y in range(64, 78):
                b = reader.get_block(x, y, z)
                if b == "acacia_planks":
                    acacia_in_sitio += 1
                    if len(acacia_coords) < 5:
                        acacia_coords.append((x, y, z))
                if y >= 70 and -14 <= x <= 4 and 216 <= z <= 230 and b in ("dirt", "cobblestone", "coarse_dirt"):
                    roof_junk += 1

    # 2. Folhas flutuantes (leaves em y=67..84 sem nenhum *_log em raio 4) na área urbana (-65..70, z=190..250)
    for x in range(-64, 70, 2):
        for z in range(192, 250, 2):
            for y in range(67, 84):
                b = reader.get_block(x, y, z)
                if not b.endswith("_leaves"):
                    continue
                has_trunk = False
                for dx in range(-4, 5, 2):
                    for dz in range(-4, 5, 2):
                        for dy in range(-5, 3, 2):
                            nb = reader.get_block(x + dx, y + dy, z + dz)
                            if nb.endswith("_log") or nb.endswith("_wood"):
                                has_trunk = True
                                break
                        if has_trunk:
                            break
                    if has_trunk:
                        break
                if not has_trunk:
                    floating_leaves += 1

    # 3. Crateras/buracos de superfície e caminhos de rato 1x2 (-65..70, z=196..248)
    for x in range(-64, 70):
        for z in range(196, 248):
            # Ignora área interna da Casa Grande
            if -14 <= x <= 4 and 216 <= z <= 230:
                continue
            b63 = reader.get_block(x, 63, z)
            b64 = reader.get_block(x, 64, z)
            if b63 in AIR_LIKE and b64 in AIR_LIKE:
                # Só conta se cercado por solo de superfície (y=63 sólido em >= 2 vizinhos) -> cratera real!
                solid_nbrs = sum(
                    1
                    for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1))
                    if reader.get_block(x + dx, 63, z + dz) not in AIR_LIKE
                )
                b61 = reader.get_block(x, 61, z)
                b62 = reader.get_block(x, 62, z)
                if solid_nbrs >= 2 and b62 in AIR_LIKE and b61 in AIR_LIKE:
                    rat_tunnels += 1
                elif solid_nbrs >= 2:
                    surface_craters += 1

    # 3b. Buracos imediatos ao redor do Sítio Grande (-34..34, z=190..246)
    sitio_perimeter_holes = 0
    for x in range(-34, 35):
        for z in range(190, 247):
            if -14 <= x <= 4 and 216 <= z <= 230:
                continue
            if -6 <= x <= 14 and z <= 190:
                continue  # Ravina Norte natural
            if reader.get_block(x, 63, z) in AIR_LIKE and reader.get_block(x, 64, z) in AIR_LIKE:
                d = 0
                for yy in range(63, 47, -1):
                    if reader.get_block(x, yy, z) in AIR_LIKE:
                        d += 1
                    else:
                        break
                if 1 <= d <= 16:
                    sitio_perimeter_holes += 1

    # 4. V9.0 Varredura Honesta de Entulhos, Ruínas & Pedras Soltas FORA dos lotes oficiais + Lixo no telhado da Casa Grande!
    official_zones = (
        (-15, 5, 215, 231),   # Casa Grande
        (-10, 4, 203, 213),   # Pérgola
        (12, 20, 216, 224),   # Horta
        (36, 48, 210, 222),   # Praça Central
        (-46, -36, 222, 232), # Casa Antigravity
        (-60, -50, 208, 218), # Casa Atlas
        (-60, -50, 232, 242), # Casa Orion
        (56, 66, 208, 218),   # Casa Flora
        (56, 66, 226, 236),   # Casa Iris
        (-13, 1, 235, 245),   # Grande Biblioteca do Sítio Grande
        (37, 47, 233, 239),   # Mercado
        (-36, -28, 200, 212), # Mina antiga (aposentada/selada)
        (1, 14, 179, 193),    # Ravina Norte (espiral cênica)
        (20, 28, 220, 228),   # Moinho Craft Games
        (-30, -22, 191, 199), # Torre Vigia Craft Games
        (5, 15, 242, 255),    # Portinho Rio Sul Craft Games
        (CASA_VEGA_LOT["x1"], CASA_VEGA_LOT["x2"], CASA_VEGA_LOT["z1"], CASA_VEGA_LOT["z2"]), # Casa Vega (3x Bairro Jardim Leste II)
    )
    debris_mats = {"acacia_planks", "cobblestone", "oak_planks", "birch_planks", "spruce_planks", "stone_bricks"}
    unauthorized_debris = 0
    floating_debris = 0
    old_library_ruin_blocks = 0
    for x in range(-70, 71):
        for z in range(185, 252):
            in_old_lib = (36 <= x <= 48 and 190 <= z <= 202)
            if not in_old_lib and any(x1 <= x <= x2 and z1 <= z <= z2 for x1, x2, z1, z2 in official_zones):
                continue
            for y in range(64, 76):
                b = reader.get_block(x, y, z)
                if b in debris_mats or (in_old_lib and b not in AIR_LIKE and b not in PASSABLE_PLANT and not b.endswith("_leaves")):
                    unauthorized_debris += 1
                    if in_old_lib:
                        old_library_ruin_blocks += 1
                    if y >= 65 and reader.get_block(x, y - 1, z) in AIR_LIKE:
                        floating_debris += 1

    sitio_roof_debris = 0
    for x in range(-15, 6):
        for z in range(214, 232):
            for y in range(69, 78):
                b_roof = reader.get_block(x, y, z)
                if b_roof in ("dirt", "coarse_dirt", "cobblestone", "acacia_planks"):
                    sitio_roof_debris += 1
                elif y >= 73 and b_roof in ("oak_planks", "birch_planks", "andesite", "glass", "glass_pane"):
                    sitio_roof_debris += 1

    sitio_pillars_and_spills = 0
    col_junk_mats = {"dirt", "coarse_dirt", "cobblestone", "andesite", "diorite", "granite", "acacia_planks", "birch_planks", "oak_planks"}
    for x in range(-16, 14):
        for z in range(204, 234):
            in_house_core = (-14 <= x <= 4 and 216 <= z <= 230)
            for y in range(63, 77):
                b_sitio = reader.get_block(x, y, z)
                if b_sitio == "water" and x >= 6 and 217 <= z <= 225:
                    sitio_pillars_and_spills += 1
                elif not in_house_core and y >= 65 and b_sitio in col_junk_mats:
                    sitio_pillars_and_spills += 1

    sitio_roof_holes = 0
    for z_gap in (219, 221, 225, 227):
        for x_gap in range(-13, 3):
            if not any(reader.get_block(x_gap, y_gap, z_gap) not in AIR_LIKE for y_gap in range(69, 73)):
                sitio_roof_holes += 1

    library_roof_holes = 0
    for lx in range(-11, 0):
        for lz in range(237, 244):
            if not any(reader.get_block(lx, ly, lz) not in AIR_LIKE for ly in range(67, 72)):
                library_roof_holes += 1

    # 5. Cavidades subterrâneas & túneis de rato DIRETAMENTE SOB O SÍTIO GRANDE (-24..24, z=196..250, y<=63)
    sitio_underground_cavities = 0
    sitio_underground_rat_tunnels = 0
    sitio_ug_sample: list[tuple[int, int, int]] = []
    sg = SITIO_GRANDE_UNDERGROUND_NO_DIG
    for x in range(sg["x1"], sg["x2"] + 1):
        for z in range(sg["z1"], sg["z2"] + 1):
            for y in range(44, sg["max_y"] + 1):
                if reader.get_block(x, y, z) not in AIR_LIKE:
                    continue
                # Exige teto sólido em algum ponto acima (cavidade subterrânea real, não o ar da superfície)
                has_ceiling = any(
                    reader.get_block(x, cy, z) not in AIR_LIKE
                    for cy in range(y + 1, min(68, y + 6))
                )
                if not has_ceiling:
                    continue
                sitio_underground_cavities += 1
                # Verifica túnel estreito artificial 1x1 ou 1x2 (cercado por >=3 paredes sólidas horizontais)
                solid_h = sum(
                    1
                    for dx, dz in ((1, 0), (-1, 0), (0, 1), (0, -1))
                    if reader.get_block(x + dx, y, z + dz) not in AIR_LIKE
                )
                if solid_h >= 2 and reader.get_block(x, y + 1, z) not in AIR_LIKE:
                    sitio_underground_rat_tunnels += 1
                    if len(sitio_ug_sample) < 6:
                        sitio_ug_sample.append((x, y, z))
                elif solid_h >= 3 and len(sitio_ug_sample) < 6:
                    sitio_ug_sample.append((x, y, z))

    # 6. Blocos artificiais / feios / flutuantes dentro da Reserva Natural da Ravina Norte (-14..28, z=162..194)
    ravine_artificial_blocks = 0
    ravine_floating_blocks = 0
    ravine_sample: list[tuple[int, int, int, str]] = []
    rav = NORTH_RAVINE_RESERVE
    rav_junk_mats = {
        "cobblestone", "acacia_planks", "oak_planks", "birch_planks", "spruce_planks",
        "dark_oak_planks", "stone_bricks", "andesite", "diorite", "granite",
        "bricks", "dirt", "coarse_dirt", "crafting_table", "furnace",
    }
    for x in range(rav["x1"], rav["x2"] + 1):
        for z in range(rav["z1"], rav["z2"] + 1):
            # Preserva a área da escadaria circular cênica (6, 185) r<=4 e guarda-corpo natural da borda (z>=rim_guard_z)
            in_spiral = (x - 6) ** 2 + (z - 185) ** 2 <= 16
            on_rim_guard = z >= rav["rim_guard_z"]
            for y in range(max(40, rav["bottom_y"]), rav["top_y"] + 14):
                b = reader.get_block(x, y, z)
                if b in AIR_LIKE or b in PASSABLE_PLANT or b == "water" or b.endswith("_leaves"):
                    continue
                is_floating = (
                    y >= 42
                    and reader.get_block(x, y - 1, z) in AIR_LIKE
                    and reader.get_block(x + 1, y, z) in AIR_LIKE
                    and reader.get_block(x - 1, y, z) in AIR_LIKE
                    and reader.get_block(x, y, z + 1) in AIR_LIKE
                    and reader.get_block(x, y, z - 1) in AIR_LIKE
                )
                if not in_spiral and is_floating and b in rav_junk_mats:
                    ravine_floating_blocks += 1
                    ravine_artificial_blocks += 1
                    if len(ravine_sample) < 6:
                        ravine_sample.append((x, y, z, b))
                elif not in_spiral and not on_rim_guard and y >= 60 and b in {
                    "cobblestone", "acacia_planks", "oak_planks", "birch_planks",
                    "spruce_planks", "stone_bricks", "bricks", "crafting_table", "furnace",
                }:
                    ravine_artificial_blocks += 1
                    if len(ravine_sample) < 6:
                        ravine_sample.append((x, y, z, b))

    # MR-10 (VD-53): Conta clusters de spam de tochas (tochas de chão <=3m entre si fora de interiores).
    torch_positions: list[tuple[int, int]] = []
    for x in range(-64, 65, 1):
        for z in range(190, 246, 1):
            b64 = reader.get_block(x, 64, z)
            b65 = reader.get_block(x, 65, z)
            if b64 == "torch" or b65 == "torch":
                torch_positions.append((x, z))
    torch_spam_clusters = 0
    for i, (tx, tz) in enumerate(torch_positions):
        if any(abs(tx - ox) + abs(tz - oz) <= 3 for j, (ox, oz) in enumerate(torch_positions) if j < i):
            torch_spam_clusters += 1

    return {
        "acacia_box_in_sitio": acacia_in_sitio,
        "acacia_sample": acacia_coords,
        "roof_junk": roof_junk,
        "sitio_roof_debris": sitio_roof_debris,
        "sitio_roof_holes": sitio_roof_holes,
        "library_roof_holes": library_roof_holes,
        "sitio_pillars_and_spills": sitio_pillars_and_spills,
        "old_library_ruin_blocks": old_library_ruin_blocks,
        "unauthorized_debris": unauthorized_debris,
        "floating_debris": floating_debris,
        "floating_leaves_samples": floating_leaves,
        "surface_craters": surface_craters,
        "sitio_perimeter_holes": sitio_perimeter_holes,
        "rat_tunnels": rat_tunnels,
        "sitio_underground_cavities": sitio_underground_cavities,
        "sitio_underground_rat_tunnels": sitio_underground_rat_tunnels,
        "sitio_underground_sample": sitio_ug_sample,
        "ravine_reserve_artificial_blocks": ravine_artificial_blocks,
        "ravine_reserve_floating_blocks": ravine_floating_blocks,
        "ravine_reserve_sample": ravine_sample,
        "torch_spam_clusters": torch_spam_clusters,
    }


def audit_structure(
    reader: WorldBlockReader,
    name: str,
    x1: int,
    x2: int,
    z1: int,
    z2: int,
    y_floor: int = 64,
    y_top: int = 72,
    kind: str = "house",
) -> dict[str, Any]:
    wood_walls = 0
    cobble_walls = 0
    log_pillars = 0
    stair_roof = 0
    flat_roof = 0
    doors = 0
    windows = 0
    beds = 0
    chests = 0
    tables = 0
    furnaces = 0
    bookshelves = 0
    lanterns = 0
    torches = 0
    signs = 0
    flowers = 0
    benches = 0
    trees_or_saplings = 0
    water_blocks = 0
    floor_holes = 0
    paved_noble = 0
    paved_cobble = 0
    trapdoors = 0
    chimney_blocks = 0
    porch_slabs = 0

    for x in range(min(x1, x2), max(x1, x2) + 1):
        for z in range(min(z1, z2), max(z1, z2) + 1):
            bg = reader.get_block(x, y_floor - 1, z)
            if bg in AIR_LIKE:
                floor_holes += 1
            elif bg in ("stone_bricks", "chiseled_stone_bricks", "polished_andesite", "smooth_stone", "oak_planks", "spruce_planks", "birch_planks", "acacia_planks", "dark_oak_planks", "jungle_planks", "cherry_planks"):
                paved_noble += 1
            elif bg in ("cobblestone", "andesite", "gravel", "dirt_path"):
                paved_cobble += 1

            for y in range(y_floor, y_top + 1):
                b = reader.get_block(x, y, z)
                if b in AIR_LIKE or b in PASSABLE_PLANT:
                    continue
                if b == "water":
                    water_blocks += 1
                elif b.endswith("_door"):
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
                elif b in ("bookshelf", "chiseled_bookshelf"):
                    bookshelves += 1
                elif "lantern" in b:
                    lanterns += 1
                elif "torch" in b:
                    torches += 1
                elif "sign" in b:
                    signs += 1
                elif b in FLOWER_BLOCKS:
                    flowers += 1
                elif b.endswith("_leaves") or b.endswith("_sapling"):
                    trees_or_saplings += 1
                elif b.endswith("_stairs"):
                    if y == y_floor:
                        benches += 1
                    else:
                        stair_roof += 1
                elif b.endswith("_trapdoor"):
                    trapdoors += 1
                elif b.endswith("_wall") and y >= y_floor + 4:
                    chimney_blocks += 1
                elif b.endswith("_slab") and y == y_floor + 2:
                    porch_slabs += 1
                elif b.endswith("_slab") and y >= y_floor + 3:
                    stair_roof += 1
                elif b.endswith("_log") or b.endswith("_wood"):
                    log_pillars += 1
                elif b.endswith("_planks"):
                    if y <= y_floor + 2:
                        wood_walls += 1
                    else:
                        flat_roof += 1
                elif b in ("cobblestone", "stone_bricks", "andesite", "diorite", "granite", "stone"):
                    if y <= y_floor + 2:
                        cobble_walls += 1
                    else:
                        flat_roof += 1

    issues: list[str] = []
    score = 0.0

    if kind == "plaza":
        total_area = (abs(x2 - x1) + 1) * (abs(z2 - z1) + 1)
        paved_pct = round(((paved_noble + paved_cobble) / max(1, total_area)) * 100, 1)
        noble_pct = round((paved_noble / max(1, total_area)) * 100, 1)
        # Rigor real: quadrado cinza de cobblestone tira no máximo 1.5/10!
        if paved_pct >= 65:
            score += 1.0 + (1.0 if noble_pct >= 20 else 0.0)
        else:
            issues.append(f"pavimentação baixa ({paved_pct}%)")
        if noble_pct < 20:
            issues.append(f"piso só cobblestone cinza sem detalhe ({noble_pct}% pedra nobre/madeira)")
        if water_blocks >= 1:
            score += 2.0
        else:
            issues.append("sem fonte/espelho d'água central")
        if benches >= 4:
            score += 2.0
        elif benches >= 1:
            score += 0.8
            issues.append(f"poucos bancos ({benches}/4 escadas)")
        else:
            issues.append("0 bancos (*_stairs)")
        if flowers >= 6:
            score += 1.5
        elif flowers >= 2:
            score += 0.6
            issues.append(f"poucas flores/canteiros ({flowers}/6)")
        else:
            issues.append(f"sem flores/canteiros ({flowers})")
        if trees_or_saplings >= 2:
            score += 1.5
        else:
            issues.append("sem árvores ornamentais")
        if lanterns >= 4:
            score += 1.0
        elif torches >= 4:
            score += 0.3
            issues.append(f"só tochas simples ({torches}) — usar lanternas em postes")
        else:
            issues.append("falta iluminação de praça")
        if water_blocks > 6:
            score = max(0.0, score - 2.0)
            issues.append(f"CRÍTICO: água transbordando na praça ({water_blocks} blocos — secar fontes em Y=65..66!)")
        return {
            "name": name,
            "score": round(min(10.0, score), 1),
            "paved_pct": paved_pct,
            "noble_pct": noble_pct,
            "water": water_blocks,
            "benches": benches,
            "flowers": flowers,
            "trees": trees_or_saplings,
            "lanterns": lanterns,
            "torches": torches,
            "issues": issues,
        }

    if kind == "house":
        # V7.0 Rigor Real de Casa (piso 7x7 sem buracos, paredes sem furos, sem teto flutuante de acácia, 2 cômodos definidos)
        min_x, max_x = min(x1, x2), max(x1, x2)
        min_z, max_z = min(z1, z2), max(z1, z2)
        ox = min_x + 2 if (max_x - min_x) >= 10 else min_x
        oz = min_z + 2 if (max_z - min_z) >= 10 else min_z
        wall_holes = 0
        lot_floor_holes = 0
        floating_old_roof = 0
        room_partition = 0
        if (max_x - min_x) >= 6 and (max_z - min_z) >= 6:
            for dx in range(0, 7):
                for dz in range(0, 7):
                    fg = reader.get_block(ox + dx, y_floor - 1, oz + dz)
                    if fg in AIR_LIKE or fg == "water":
                        lot_floor_holes += 1
                    is_edge = dx in (0, 6) or dz in (0, 6)
                    if is_edge:
                        is_door = dz == 0 and dx == 3
                        is_win = (dz == 0 and dx in (1, 5)) or (dz == 6 and dx == 3) or (dx in (0, 6) and dz == 3)
                        for dy in range(0, 3):
                            if is_door and dy <= 1:
                                continue
                            if is_win and dy == 1:
                                continue
                            wb = reader.get_block(ox + dx, y_floor + dy, oz + dz)
                            if wb in AIR_LIKE or wb in PASSABLE_PLANT or wb == "water":
                                wall_holes += 1
                    # Teto antigo flutuando / bloco feio em Y=68..69 (ex.: ..AAAAA.. ou cobble solto fora da chaminé)
                    for dy in (4, 5):
                        rb = reader.get_block(ox + dx, y_floor + dy, oz + dz)
                        if rb == "acacia_planks" or (rb == "cobblestone" and not (dx == 5 and dz == 5)):
                            floating_old_roof += 1
            for dx, dy in ((1, 0), (5, 0), (1, 1), (5, 1), (1, 2), (2, 2), (3, 2), (4, 2), (5, 2)):
                pb = reader.get_block(ox + dx, y_floor + dy, oz + 3)
                if pb not in AIR_LIKE and pb not in PASSABLE_PLANT:
                    room_partition += 1

        total_walls = wood_walls + cobble_walls + log_pillars
        cobble_ratio = cobble_walls / max(1, total_walls)
        if total_walls >= 36:
            score += 1.8
        elif total_walls >= 16:
            score += 0.9
            issues.append(f"paredes parciais ({total_walls} blocos)")
        else:
            issues.append(f"quase sem paredes ({total_walls} blocos)")
        if total_walls >= 16 and cobble_ratio > 0.62:
            score = max(0.0, score - 1.5)
            issues.append(f"caixa cinza feia ({int(cobble_ratio*100)}% cobblestone — precisa madeira + pilares de tora!)")
        if log_pillars >= 8:
            score += 1.0
        else:
            issues.append(f"faltam pilares de tora nos cantos ({log_pillars}/12)")
        if stair_roof >= 36:
            score += 1.8
        elif stair_roof >= 16:
            score += 1.0
            issues.append(f"telhado A-frame parcial ({stair_roof}/36 escadas)")
        elif flat_roof >= 16:
            score += 0.5
            issues.append("telhado reto simples — usar escadas (*_stairs) em duas águas")
        else:
            issues.append(f"telhado incompleto (escadas={stair_roof}, plano={flat_roof})")
        if doors >= 1:
            score += 0.8
        else:
            issues.append("sem porta")
        if windows >= 2:
            score += 0.8
        else:
            issues.append(f"sem janelas de vidro ({windows}/2)")
        if beds >= 1:
            score += 0.7
        else:
            issues.append("sem cama")
        if chests >= 1 and tables >= 1:
            score += 0.7
        else:
            issues.append(f"falta mobília (baú={chests}, bancada={tables}, fornalha={furnaces})")
        if lanterns >= 1 or torches >= 1:
            score += 0.5
        else:
            issues.append("sem iluminação interna")
        if flowers >= 1 or signs >= 1 or trapdoors >= 2:
            score += 0.7
        else:
            issues.append("sem jardim/flor, veneziana (*_trapdoor) nem placa na fachada")
        if trapdoors >= 2 or chimney_blocks >= 1 or porch_slabs >= 3:
            score += 0.4
        if room_partition >= 5:
            score += 0.8
        else:
            issues.append(f"cômodos sem divisória interna ({room_partition}/9)")

        # Penalidades estritas v7.0: nunca mascarar buracos nas paredes, no chão ou tetos flutuantes!
        if wall_holes >= 20:
            score = max(0.0, score - 2.5)
            issues.append(f"CRÍTICO: {wall_holes} buracos nas paredes")
        elif wall_holes >= 8:
            score = max(0.0, score - 1.5)
            issues.append(f"{wall_holes} buracos nas paredes")
        elif wall_holes >= 2:
            score = max(0.0, score - 0.5)
            issues.append(f"{wall_holes} frestas nas paredes")
        if lot_floor_holes >= 3:
            score = max(0.0, score - 1.5)
            issues.append(f"CRÍTICO: {lot_floor_holes} buracos no chão da casa")
        elif lot_floor_holes >= 1:
            score = max(0.0, score - 0.6)
            issues.append(f"{lot_floor_holes} buraco(s) no chão da casa")
        elif floor_holes > 4:
            score = max(0.0, score - 0.6)
            issues.append(f"{floor_holes} buracos no entorno imediato")
        if floating_old_roof >= 4:
            score = max(0.0, score - 1.2)
            issues.append(f"teto antigo flutuando ({floating_old_roof} blocos em Y=68..69)")
        acacia_remnants = 0
        for ax in range(min_x, max_x + 1):
            for az in range(min_z, max_z + 1):
                for ay in range(y_floor, y_top + 1):
                    ab = reader.get_block(ax, ay, az)
                    if ab in ("acacia_planks", "acacia_stairs", "acacia_door"):
                        acacia_remnants += 1
        if acacia_remnants >= 2:
            score = max(0.0, score - 1.0)
            issues.append(f"sobras de acácia ({acacia_remnants} blocos — reconstruir com madeira nobre)")
    elif kind == "grand_library":
        # Checa cobertura real coluna-a-coluna no miolo do telhado da Grande Biblioteca (x=-11..-1, z=237..243, y=67..71)
        lx1, lx2 = min(x1, x2), max(x1, x2)
        lz1, lz2 = min(z1, z2), max(z1, z2)
        lib_roof_holes = 0
        for lx in range(lx1 + 2, lx2 - 1):
            for lz in range(lz1 + 2, lz2 - 1):
                if not any(reader.get_block(lx, ly, lz) not in AIR_LIKE for ly in range(y_floor + 3, y_top + 1)):
                    lib_roof_holes += 1
        score += min(2.5, (wood_walls + log_pillars) / 22.0)
        if stair_roof >= 24 and lib_roof_holes == 0:
            score += 2.0
        elif stair_roof >= 24 and lib_roof_holes <= 8:
            score += 1.2
        elif stair_roof >= 8:
            score += 0.6
        score += 2.5 if bookshelves >= 10 else (1.5 if bookshelves >= 6 else (0.6 if bookshelves >= 2 else 0.0))
        score += 1.0 if doors >= 1 else 0.0
        score += 1.0 if windows >= 4 else (0.5 if windows >= 2 else 0.0)
        score += 1.0 if (lanterns >= 3 or torches >= 4) else 0.0
        if bookshelves < 10:
            issues.append(f"poucas estantes ({bookshelves}/10 bookshelf)")
        if lib_roof_holes > 0:
            issues.append(f"telhado da Grande Biblioteca com {lib_roof_holes} vãos abertos")
        elif stair_roof < 24:
            issues.append(f"telhado da Grande Biblioteca incompleto ({stair_roof}/24 escadas)")
        if doors == 0:
            issues.append("sem porta")
        if windows < 4:
            issues.append(f"poucas janelas de vidro ({windows}/4)")
    elif kind == "library":
        score += min(2.5, (wood_walls + log_pillars) / 14.0)
        score += 2.0 if stair_roof >= 12 else (0.8 if flat_roof >= 12 else 0.0)
        score += 2.5 if bookshelves >= 6 else (1.0 if bookshelves >= 2 else 0.0)
        score += 1.0 if doors >= 1 else 0.0
        score += 1.0 if windows >= 2 else 0.0
        score += 1.0 if (lanterns >= 2 or torches >= 2) else 0.0
        if bookshelves < 6:
            issues.append(f"poucas estantes ({bookshelves}/6 bookshelf)")
        if stair_roof < 12:
            issues.append("falta telhado inclinado com escadas")
        if doors == 0:
            issues.append("sem porta")
        if windows < 2:
            issues.append(f"sem janelas de vidro ({windows}/2)")
    elif kind == "market":
        score += min(3.0, (wood_walls + log_pillars + flat_roof + stair_roof) / 12.0)
        score += 2.5 if chests >= 2 else (1.0 if chests == 1 else 0.0)
        score += 2.0 if lanterns >= 2 else (0.8 if torches >= 2 else 0.0)
        score += 1.5 if signs >= 1 else 0.0
        score += 1.0 if flowers >= 2 else 0.0
        if chests < 2:
            issues.append(f"poucos baús de troca ({chests}/2)")
        if lanterns < 2:
            issues.append(f"faltam lanternas nas barracas ({lanterns}/2)")
        if signs == 0:
            issues.append("sem placa")
    elif kind == "mine":
        score += min(4.0, (cobble_walls + log_pillars) / 8.0)
        score += 3.0 if stair_roof >= 6 or benches >= 6 else 0.0
        score += 2.0 if (lanterns >= 2 or torches >= 4) else 0.0
        score += 1.0 if signs >= 1 else 0.0
        if (stair_roof + benches) < 6:
            issues.append("sem escadaria larga de pedra (*_stairs)")
        if (lanterns + torches) < 3:
            issues.append("entrada de mina escura")
        if signs == 0:
            issues.append("sem placa identificando a Mina")

    # MR-10 (VD-51 / VD-52): Fundação selada e métricas DaviGamer/Viniccius13 por casa
    foundation_gaps = 0
    if kind == "house":
        hx1, hx2, hz1, hz2 = x1 + 1, x2 - 1, z1 + 1, z2 - 1
        for fx in range(hx1, hx2 + 1):
            for fz in range(hz1, hz2 + 1):
                if fx in (hx1, hx2) or fz in (hz1, hz2):
                    if reader.get_block(fx, y_floor - 1, fz) in ("air", "cave_air", "void_air", "water"):
                        foundation_gaps += 1
    player_craft_metrics = {
        "foundation_sealed": foundation_gaps == 0,
        "has_3d_pillars": log_pillars >= 8,
        "palette_clean": not any("caixa cinza" in i for i in issues),
    }

    return {
        "name": name,
        "score": round(min(10.0, score), 1),
        "wood_walls": wood_walls,
        "cobble_walls": cobble_walls,
        "log_pillars": log_pillars,
        "stair_roof": stair_roof,
        "flat_roof": flat_roof,
        "doors": doors,
        "windows": windows,
        "beds": beds,
        "chests": chests,
        "tables": tables,
        "furnaces": furnaces,
        "bookshelves": bookshelves,
        "lanterns": lanterns,
        "torches": torches,
        "signs": signs,
        "flowers": flowers,
        "floor_holes": floor_holes,
        "wall_holes": locals().get("wall_holes", 0),
        "lot_floor_holes": locals().get("lot_floor_holes", 0),
        "floating_old_roof": locals().get("floating_old_roof", 0),
        "room_partition": locals().get("room_partition", 0),
        "foundation_gaps": foundation_gaps,
        "player_craft_metrics": player_craft_metrics,
        "issues": issues,
    }


def audit_road(reader: WorldBlockReader, name: str, x1: int, z1: int, x2: int, z2: int, y: int = 64) -> dict[str, Any]:
    paved = 0
    total = 0
    lights = 0
    holes = 0
    surf_ys: list[int] = []
    steep_steps = 0
    max_delta_y = 0
    prev_y: int | None = None
    PAVE_SET = {"cobblestone", "stone_bricks", "andesite", "diorite", "granite", "gravel", "oak_planks", "spruce_planks", "acacia_planks", "dirt_path", "coarse_dirt", "stone", "polished_andesite", "oak_slab", "spruce_slab", "stone_brick_slab", "cobblestone_slab"}
    is_x_major = abs(x2 - x1) >= abs(z2 - z1)
    cx_mid = (min(x1, x2) + max(x1, x2)) // 2
    cz_mid = (min(z1, z2) + max(z1, z2)) // 2
    for x in range(min(x1, x2), max(x1, x2) + 1):
        for z in range(min(z1, z2), max(z1, z2) + 1):
            total += 1
            hit_pave = False
            hit_ground = False
            found_y: int | None = None
            for ty in (y + 2, y + 1, y, y - 1, y - 2, y - 3):
                b = reader.get_block(x, ty, z)
                if b in PAVE_SET or b.endswith("_stairs"):
                    hit_pave = True
                    hit_ground = True
                    found_y = ty
                    break
                if b not in AIR_LIKE and b not in PASSABLE_PLANT:
                    hit_ground = True
                    found_y = ty
                    break
            if hit_pave:
                paved += 1
            elif not hit_ground:
                holes += 1
            if (is_x_major and z == cz_mid) or (not is_x_major and x == cx_mid):
                if found_y is not None:
                    surf_ys.append(found_y)
                    if prev_y is not None:
                        dy = abs(found_y - prev_y)
                        if dy > max_delta_y:
                            max_delta_y = dy
                        if dy >= 2:
                            steep_steps += 1
                    prev_y = found_y
            for ly in (y, y + 1, y + 2):
                bl = reader.get_block(x, ly, z)
                if "torch" in bl or "lantern" in bl:
                    lights += 1
    pct = round((paved / max(1, total)) * 100, 1)
    y_span = (max(surf_ys) - min(surf_ys)) if surf_ys else 0
    if holes > 0:
        continuity_note = f"{holes} vãos abertos"
    elif steep_steps > 0:
        continuity_note = f"degrau brusco (max Δy={max_delta_y}, {steep_steps} trechos >=2m)"
    elif y_span >= 1:
        continuity_note = f"curva de nível suave (variação {y_span}m, max Δy={max_delta_y})"
    else:
        continuity_note = "contínua e nivelada"
    return {
        "name": name,
        "paved_pct": pct,
        "paved_blocks": paved,
        "total_blocks": total,
        "lights": lights,
        "holes": holes,
        "max_delta_y": max_delta_y,
        "steep_steps": steep_steps,
        "y_span": y_span,
        "continuity_note": continuity_note,
    }


def audit_offsite_mining_district(reader: WorldBlockReader) -> dict[str, Any]:
    """Audita o Distrito de Mineração Externo canônico (-115,64,165; -145..-90, z=135..190) e o selamento do portal antigo (-32,64,206)."""
    md = OFFSITE_MINING_DISTRICT
    ax, ay, az = md["anchor"]
    structure_blocks = 0
    stairs = 0
    lights = 0
    signs = 0
    for x in range(ax - 8, ax + 9):
        for z in range(az - 8, az + 9):
            for y in range(max(md["min_y"], ay - 12), min(md["max_y"], ay + 8)):
                b = reader.get_block(x, y, z)
                if b in ("cobblestone", "stone_bricks", "polished_andesite") or b.endswith("_log") or b.endswith("_planks") or b.endswith("_fence"):
                    structure_blocks += 1
                if b.endswith("_stairs") or b.endswith("_slab"):
                    stairs += 1
                if "lantern" in b or "torch" in b:
                    lights += 1
                if "sign" in b:
                    signs += 1

    # Verifica se o portal antigo no núcleo (-32, 64, 206) foi aposentado/selado
    old_portal_open_air = 0
    for x in range(-34, -29):
        for z in range(204, 209):
            for y in range(56, 64):
                if reader.get_block(x, y, z) in AIR_LIKE:
                    old_portal_open_air += 1

    ready = structure_blocks >= 10 and stairs >= 4 and lights >= 2
    status = "operacional" if ready else ("em_implantacao" if structure_blocks > 0 else "pendente_construcao")
    return {
        "anchor": [ax, ay, az],
        "bounds": {"x1": md["x1"], "x2": md["x2"], "z1": md["z1"], "z2": md["z2"]},
        "status": status,
        "structure_blocks": structure_blocks,
        "stairs": stairs,
        "lights": lights,
        "signs": signs,
        "old_core_portal_sealed": old_portal_open_air <= 4,
        "old_core_portal_open_air": old_portal_open_air,
    }


def audit_ravine_spiral_staircase(
    reader: WorldBlockReader,
    name: str = "Escadaria Ravina Norte (6,64->8,185)",
    cx: int = 6,
    cz: int = 185,
    top_y: int = 64,
    bottom_y: int = 8,
) -> dict[str, Any]:
    """Audita a Escadaria Circular/Espiral monumental descendo a Ravina Norte até o fundo (Y=8)."""
    pillar_levels = 0
    step_blocks = 0
    railing_blocks = 0
    lights = 0
    deepest_y = top_y
    constructed_mats = {
        "cobblestone", "stone_bricks", "polished_andesite", "oak_planks", "spruce_planks",
        "birch_planks", "acacia_planks", "oak_log", "spruce_log", "birch_log", "acacia_log",
    }
    for y in range(top_y, bottom_y - 1, -1):
        center_b = reader.get_block(cx, y, cz)
        if center_b in constructed_mats or center_b.endswith("_log") or center_b.endswith("_bricks"):
            pillar_levels += 1
        level_built = False
        for dx in range(-3, 4):
            for dz in range(-3, 4):
                if dx == 0 and dz == 0:
                    continue
                b = reader.get_block(cx + dx, y, cz + dz)
                if b.endswith("_stairs") or b.endswith("_slab") or b in ("stone_bricks", "oak_planks", "spruce_planks"):
                    step_blocks += 1
                    level_built = True
                elif b.endswith("_fence") or b.endswith("_wall"):
                    railing_blocks += 1
                    level_built = True
                elif "lantern" in b or "torch" in b:
                    lights += 1
        if level_built and y < deepest_y:
            deepest_y = y

    total_span = max(1, top_y - bottom_y)
    depth_pct = round(min(100.0, ((top_y - deepest_y) / total_span) * 100.0), 1)
    score = 0.0
    issues: list[str] = []
    score += min(4.0, (depth_pct / 100.0) * 4.0)
    if depth_pct < 90:
        issues.append(f"profundidade {depth_pct:.0f}% (chegou em Y={deepest_y}, meta Y={bottom_y})")
    if step_blocks >= 40:
        score += 2.0
    elif step_blocks >= 12:
        score += 1.0
        issues.append(f"poucos degraus ({step_blocks}/40)")
    else:
        issues.append("escadaria circular ainda não iniciada (usar !buildRavineSpiralStaircase(6, 64, 185, 8))")
    if pillar_levels >= 30:
        score += 1.5
    elif pillar_levels >= 8:
        score += 0.7
        issues.append(f"pilar central parcial ({pillar_levels}/{total_span})")
    else:
        issues.append("sem pilar central de sustentação")
    if railing_blocks >= 24:
        score += 1.5
    elif railing_blocks >= 6:
        score += 0.7
        issues.append(f"guarda-corpo parcial ({railing_blocks}/24)")
    else:
        issues.append("sem guarda-corpo de segurança (*_fence / cobblestone_wall)")
    if lights >= 8:
        score += 1.0
    elif lights >= 2:
        score += 0.5
        issues.append(f"pouca iluminação na espiral ({lights}/8)")
    else:
        issues.append("sem lanternas/tochas na espiral")

    return {
        "name": name,
        "score": round(min(10.0, score), 1),
        "depth_pct": depth_pct,
        "deepest_y": deepest_y,
        "step_blocks": step_blocks,
        "pillar_levels": pillar_levels,
        "railing_blocks": railing_blocks,
        "lights": lights,
        "issues": issues,
    }


def audit_tree_farms(reader: WorldBlockReader) -> dict[str, dict[str, int]]:
    """Audita os 2 Bosques Comunitários Sustentáveis (Leste 72..88 e Oeste -88..-72, z=204..224)."""
    out: dict[str, dict[str, int]] = {}
    for label, x1, x2 in (("bosque_leste", 72, 88), ("bosque_oeste", -88, -72)):
        saplings = 0
        logs = 0
        torches = 0
        for x in range(x1, x2 + 1):
            for z in range(204, 225):
                for y in range(62, 74):
                    b = reader.get_block(x, y, z)
                    if b.endswith("_sapling"):
                        saplings += 1
                    elif b.endswith("_log"):
                        logs += 1
                    elif "torch" in b or "lantern" in b:
                        torches += 1
        out[label] = {"saplings": saplings, "logs": logs, "lights": torches}
    return out


def audit_landmarks(reader: WorldBlockReader) -> dict[str, dict[str, Any]]:
    """V11.0 Escola DaviGamer / Craft Games: mede blocos estruturais/decorativos 3D dos 3 Marcos Temáticos."""
    specs = {
        "windmill": ("Moinho Agrícola (24,64,224)", 20, 28, 220, 228, 63, 74, 85),
        "watchtower": ("Torre de Vigia (-26,67,195)", -30, -22, 191, 199, 64, 79, 110),
        "port": ("Portinho Rio Sul (10,64,246)", 6, 14, 244, 254, 60, 68, 55),
    }
    built_mats = (
        "_planks", "_log", "_fence", "_wall", "_stairs", "_slab", "_wool", "_sign",
        "stone_bricks", "cobblestone", "lantern", "torch", "barrel", "chest", "hay_block",
    )
    out: dict[str, dict[str, Any]] = {}
    for key, (label, x1, x2, z1, z2, y1, y2, target_cnt) in specs.items():
        blocks = 0
        lights = 0
        max_y = y1
        for x in range(x1, x2 + 1):
            for z in range(z1, z2 + 1):
                for y in range(y1, y2 + 1):
                    b = reader.get_block(x, y, z)
                    if any(b == m or b.endswith(m) for m in built_mats):
                        blocks += 1
                        if y > max_y:
                            max_y = y
                        if "lantern" in b or "torch" in b:
                            lights += 1
        pct = min(100, round((blocks / max(1, target_cnt)) * 100))
        phase = "F1(Planejado)" if pct < 15 else ("F2(Alicerce)" if pct < 40 else ("F3(Corpo)" if pct < 70 else ("F4(Estrutura Alta)" if pct < 95 else "F5(Concluído)")))
        out[key] = {"name": label, "blocks": blocks, "lights": lights, "max_y": max_y, "pct": pct, "phase": phase}
    return out


def compute_gdmc_scores(
    defects: dict[str, Any],
    buildings: list[dict[str, Any]],
    roads: list[dict[str, Any]],
    chronicle_exists: bool = False,
) -> dict[str, float]:
    """Rodada 15: Calcula o Índice Oficial GDMC (0–10) nos 4 pilares do Plano Diretor 3D."""
    # 1. Adaptabilidade (integração ao relevo: buracos fechados, acácia ilegal removida, entulho/ruínas limpos, ravina)
    holes = int(defects.get("sitio_perimeter_holes", defects.get("surface_craters", 0)) or 0)
    acacia = int(defects.get("acacia_box_in_sitio", 0) or 0)
    unauth_debris = int(defects.get("unauthorized_debris", 0) or 0)
    roof_debris = int(defects.get("sitio_roof_debris", 0) or 0)
    ravine = next((b for b in buildings if "Ravina" in str(b.get("name", ""))), None)
    ravine_score = float(ravine.get("score", 0.0)) if ravine else 0.0
    debris_pen = min(2.0, unauth_debris / 150.0) + min(0.8, roof_debris / 100.0)
    adaptability = max(0.0, min(10.0, 7.0 - min(4.5, holes / 40.0) - min(2.0, acacia / 60.0) - debris_pen + (ravine_score * 0.30)))

    # 2. Funcionalidade (malha viária, iluminação, mina organizada e edifícios habitáveis)
    avg_road = sum(float(rd.get("paved_pct", 0.0)) for rd in roads) / max(1, len(roads))
    road_lights = sum(int(rd.get("lights", 0)) for rd in roads)
    mine = next((b for b in buildings if "Mina" in str(b.get("name", ""))), None)
    mine_score = float(mine.get("score", 0.0)) if mine else 0.0
    functionality = max(0.0, min(10.0, (avg_road / 100.0) * 5.0 + min(2.0, road_lights / 10.0) + (mine_score * 0.30)))

    # 3. Estética (média arquitetônica de casas + praça + biblioteca + mercado)
    aesthetic_targets = [b for b in buildings if any(k in str(b.get("name", "")) for k in ("Casa", "Praça", "Biblioteca", "Mercado"))]
    aesthetics = sum(float(b.get("score", 0.0)) for b in aesthetic_targets) / max(1, len(aesthetic_targets))

    # 4. Narrativa Evocativa (eixo cívico ativo + Sítio preservado + Crônica Viva da Civilização)
    civic_scores = [float(b.get("score", 0.0)) for b in buildings if any(k in str(b.get("name", "")) for k in ("Praça", "Biblioteca", "Mercado"))]
    civic_avg = sum(civic_scores) / max(1, len(civic_scores))
    narrative = max(0.0, min(10.0, civic_avg * 0.70 + (2.0 if chronicle_exists else 0.8) + (1.0 if acacia < 50 else 0.0)))

    overall = (adaptability + functionality + aesthetics + narrative) / 4.0
    return {
        "adaptability": round(adaptability, 2),
        "functionality": round(functionality, 2),
        "aesthetics": round(aesthetics, 2),
        "narrative": round(narrative, 2),
        "overall": round(overall, 2),
    }


def run_full_audit() -> dict[str, Any]:
    flush_world_via_rcon()
    r = WorldBlockReader()
    defects = scan_landscape_defects(r)

    buildings = [
        audit_structure(r, "Praça Central (42,64,216)", 36, 48, 210, 222, 64, 72, "plaza"),
        audit_structure(r, "Casa Antigravity (-44,64,224)", -46, -36, 222, 232, 64, 72, "house"),
        audit_structure(r, "Casa Atlas (-58,64,210)", -60, -50, 208, 218, 64, 72, "house"),
        audit_structure(r, "Casa Orion (-58,64,234)", -60, -50, 232, 242, 64, 72, "house"),
        audit_structure(r, "Casa Flora (58,64,210)", 56, 66, 208, 218, 64, 72, "house"),
        audit_structure(r, "Casa Iris (58,64,228)", 56, 66, 226, 236, 64, 72, "house"),
        audit_structure(r, "Casa Vega (105,64,221)", 104, 112, 220, 228, 64, 72, "house"),
        audit_structure(r, "Grande Biblioteca Sítio (-6,64,240)", -13, 1, 235, 245, 64, 72, "grand_library"),
        audit_structure(r, "Mercado (42,64,236)", 37, 47, 233, 239, 64, 71, "market"),
        audit_structure(r, "Mina Externa Oeste-NO (-115,64,165)", -121, -109, 159, 171, 56, 70, "mine"),
        audit_ravine_spiral_staircase(r, "Escadaria Ravina Norte (6,64->8,185)", 6, 185, 64, 8),
    ]

    roads = [
        audit_road(r, "Grande Estrada Leste (5..62, z=214..218)", 5, 214, 62, 218, 64),
        audit_road(r, "Grande Estrada Oeste (-62..-15, z=214..218)", -62, 214, -15, 218, 64),
        audit_road(r, "Alameda Grande Biblioteca (-8..-4, z=231..245)", -8, 231, -4, 245, 64),
        audit_road(r, "Alameda Cívica Leste (x=40..44, z=210..238)", 40, 210, 44, 238, 64),
        audit_road(r, "Alameda Oeste (x=-58..-54, z=206..240)", -58, 206, -54, 240, 64),
    ]

    avg_score = round(sum(b["score"] for b in buildings) / max(1, len(buildings)), 2)
    tree_farms = audit_tree_farms(r)
    landmarks = audit_landmarks(r)
    offsite_mine = audit_offsite_mining_district(r)
    chronicle_exists = (ROOT / "mindcraft" / "bots" / "city_chronicle.md").exists()
    gdmc_scores = compute_gdmc_scores(defects, buildings, roads, chronicle_exists=chronicle_exists)
    road_avg = round(sum(float(rd.get("paved_pct", 0)) for rd in roads) / max(1, len(roads)), 1)
    sitio_iss = (
        int(defects.get("sitio_pillars_and_spills", 0) or 0)
        + int(defects.get("sitio_roof_debris", 0) or 0)
        + int(defects.get("sitio_underground_rat_tunnels", 0) or 0)
    )
    mp_score = round(max(0.0, min(10.0, avg_score * 0.45 + float(gdmc_scores.get("overall", 0)) * 0.35 + min(10.0, road_avg / 10.0) * 0.20 - min(2.0, sitio_iss * 0.015))), 2)
    priority_districts = [b["name"] for b in buildings if float(b.get("score", 10)) < 8.0][:4]
    master_plan = {
        "mayor": "Antigravity",
        "citizens": 6,
        "score": mp_score,
        "axes": 8,
        "districts": 25,
        "radius_blocks": OPERATIONAL_RADIUS_3X["radius"],
        "metropolitan_scale": "3x",
        "road_avg_pct": road_avg,
        "priority_districts": priority_districts,
    }
    house_blds = [b for b in buildings if str(b.get("name", "")).startswith("Casa ")]
    houses_sealed = sum(1 for b in house_blds if (b.get("player_craft_metrics") or {}).get("foundation_sealed"))
    houses_3d = sum(1 for b in house_blds if (b.get("player_craft_metrics") or {}).get("has_3d_pillars"))
    houses_clean_pal = sum(1 for b in house_blds if (b.get("player_craft_metrics") or {}).get("palette_clean"))
    davigamer_aesthetics = round(
        ((houses_sealed + houses_3d + houses_clean_pal) / max(1, len(house_blds) * 3)) * 10.0,
        2,
    )
    viniccius13_engineering = round(
        max(0.0, min(10.0, (road_avg / 10.0) * 0.5 + (5.0 if offsite_mine.get("status") == "operacional" else 2.5) - min(3.0, float(defects.get("torch_spam_clusters", 0)) * 0.05))),
        2,
    )
    viniccius_davi_standard = {
        "version": "v99.0",
        "refactorings": 10,
        "practices": 55,
        "houses_with_sealed_foundation": houses_sealed,
        "houses_with_3d_pillars": houses_3d,
        "houses_with_clean_palette": houses_clean_pal,
        "torch_spam_clusters": int(defects.get("torch_spam_clusters", 0)),
        "viniccius13_engineering_score": viniccius13_engineering,
        "davigamer_aesthetics_score": davigamer_aesthetics,
    }
    report = {
        "ts": int(time.time()),
        "landscape_defects": defects,
        "avg_city_score": avg_score,
        "gdmc_scores": gdmc_scores,
        "master_plan": master_plan,
        "offsite_mining_district": offsite_mine,
        "casa_vega_lot": CASA_VEGA_LOT,
        "tree_farms": tree_farms,
        "landmarks": landmarks,
        "buildings": buildings,
        "roads": roads,
        "viniccius_davi_standard": viniccius_davi_standard,
    }
    AUDIT_LOG.parent.mkdir(parents=True, exist_ok=True)
    with AUDIT_LOG.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(report, ensure_ascii=False) + "\n")
    (AUDIT_LOG.parent / "latest_audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> int:
    rep = run_full_audit()
    d = rep["landscape_defects"]
    g = rep.get("gdmc_scores", {})
    print(f"=== AUDITORIA ARQUITETÔNICA 3D RAIO-X v9.0 (Nota Média Real: {rep['avg_city_score']}/10 | Índice GDMC: {g.get('overall', 0)}/10) ===")
    print(
        f"GDMC 4-PILARES: Adaptabilidade={g.get('adaptability', 0)} | Funcionalidade={g.get('functionality', 0)} | "
        f"Estética={g.get('aesthetics', 0)} | Narrativa={g.get('narrative', 0)}"
    )
    mp = rep.get("master_plan", {})
    if mp:
        print(
            f"PLANO DIRETOR {mp.get('metropolitan_scale', '3x')} (Prefeito {mp.get('mayor', 'Antigravity')} | {mp.get('citizens', 6)} cidadãos): "
            f"Nota={mp.get('score', 0)}/10 | Raio={mp.get('radius_blocks', 270)}m | Distritos={mp.get('districts', 25)} | "
            f"Eixos={mp.get('axes', 8)} (Vias={mp.get('road_avg_pct', 0)}%) | "
            f"Prioridades={mp.get('priority_districts', [])}"
        )
    print(
        f"DEFEITOS NA PAISAGEM: sitio_pilares_aguas={d.get('sitio_pillars_and_spills', 0)} | "
        f"sitio_subsolo_cavidades={d.get('sitio_underground_cavities', 0)} (tuneis_rato_sob_sitio={d.get('sitio_underground_rat_tunnels', 0)}) | "
        f"ravina_reserva_artificiais={d.get('ravine_reserve_artificial_blocks', 0)} ({d.get('ravine_reserve_floating_blocks', 0)} flutuando!) | "
        f"ruina_antiga={d.get('old_library_ruin_blocks', 0)} | entulho_fora_lotes={d.get('unauthorized_debris', 0)} blocos ({d.get('floating_debris', 0)} flutuando!) | "
        f"lixo_telhado_sitio={d.get('sitio_roof_debris', d['roof_junk'])} | buracos_entorno_sitio={d.get('sitio_perimeter_holes', 0)} | "
        f"folhas_flutuantes={d['floating_leaves_samples']} | crateras_vila={d['surface_craters']} | tuneis_rato_1x2={d['rat_tunnels']} | "
        f"spam_tochas={d.get('torch_spam_clusters', 0)}"
    )
    vd = rep.get("viniccius_davi_standard") or {}
    if vd:
        print(
            f"PADRÃO VINICCIUS13 & DAVIGAMER ({vd.get('version')}): "
            f"EngV13={vd.get('viniccius13_engineering_score', 0)}/10 | EstDG={vd.get('davigamer_aesthetics_score', 0)}/10 | "
            f"FundaçõesSeladas={vd.get('houses_with_sealed_foundation', 0)}/6 | Pilares3D={vd.get('houses_with_3d_pillars', 0)}/6 | "
            f"PaletaLimpa={vd.get('houses_with_clean_palette', 0)}/6 | SpamTochas={vd.get('torch_spam_clusters', 0)}"
        )
    om = rep.get("offsite_mining_district") or {}
    if om:
        print(
            f"MINA EXTERNA {tuple(om.get('anchor', (-115, 64, 165)))}: status={om.get('status')} | "
            f"blocos={om.get('structure_blocks', 0)} degraus={om.get('stairs', 0)} luzes={om.get('lights', 0)} | "
            f"portal_antigo_selado={om.get('old_core_portal_sealed', False)} (ar={om.get('old_core_portal_open_air', 0)})"
        )
    print("\n--- EDIFÍCIOS, PRAÇA, MINA & ESCADARIA DA RAVINA (RIGOR REAL 0–10) ---")
    for b in rep["buildings"]:
        iss = ", ".join(b["issues"]) if b["issues"] else "excelente!"
        print(f"  {b['name']:38s} | Nota={b['score']:4.1f}/10 | {iss}")
    print("\n--- RUAS & CALÇADAS ---")
    for rd in rep["roads"]:
        cont = f" | Relevo={rd['continuity_note']}" if rd.get("continuity_note") else ""
        print(f"  {rd['name']:40s} | Pavimentado={rd['paved_pct']:5.1f}% ({rd['paved_blocks']}/{rd['total_blocks']}) | Luzes={rd['lights']} | Buracos={rd['holes']}{cont}")
    tf = rep.get("tree_farms", {})
    if tf:
        print("\n--- BOSQUES SUSTENTÁVEIS (SILVICULTURA DA VILA) ---")
        for lbl, st in tf.items():
            print(f"  {lbl:20s} | Mudas={st['saplings']:2d} | Toras(árvores)={st['logs']:3d} | Luzes={st['lights']:2d}")
    lm = rep.get("landmarks", {})
    if lm:
        print("\n--- MARCOS CRAFT GAMES (ESCOLA DAVIGAMER v11.0) ---")
        for _k, st in lm.items():
            print(f"  {st['name']:34s} | Progresso={st['pct']:3d}% ({st['blocks']} blocos, luzes={st['lights']}) | {st['phase']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
