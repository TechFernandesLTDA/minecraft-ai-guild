"""Ciclo de vida do servidor Minecraft dedicado (F1).

Responsabilidades:
  * preparar um diretório de execução isolado (EULA, server.properties, mundo);
  * subir/derrubar o java com segurança;
  * esperar o servidor ficar pronto de verdade (log + RCON);
  * aplicar gamerules/hora fixas antes do bot entrar;
  * falar RCON (usado também para validar sucesso no inventário).

Nada aqui depende de interface gráfica: o servidor roda com `nogui`.
"""
from __future__ import annotations

import secrets
import shutil
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from rcon.source import Client as RconClient

from .config import load_config, resolve
from .toolchain import (
    extract_tar_archive,
    find_or_install_java,
    popen_session_kwargs,
    required_java_major,
    terminate_process_tree,
)

import re

DONE_RE = re.compile(r'Done \([0-9.,]+s\)!')


@dataclass
class ServerPaths:
    workdir: Path
    world_dir: Path
    log_file: Path

    @property
    def properties(self) -> Path:
        return self.workdir / "server.properties"

    @property
    def eula(self) -> Path:
        return self.workdir / "eula.txt"


@dataclass
class MinecraftServer:
    workdir: Path
    seed: int | None = None
    cfg: dict[str, Any] = field(default_factory=load_config)
    password: str = field(default_factory=lambda: secrets.token_hex(8))
    port: int | None = None
    rcon_port: int | None = None
    proc: subprocess.Popen[bytes] | None = None
    paths: ServerPaths | None = None

    # ------------------------------------------------------------------ setup
    def __post_init__(self) -> None:
        mc = self.cfg["minecraft"]
        self.jar = resolve(mc["server_jar"])
        self.port = int(self.port or mc["port"])
        self.rcon_port = int(self.rcon_port or mc["rcon"]["port"])
        self.workdir = Path(self.workdir)
        self.paths = ServerPaths(
            workdir=self.workdir,
            world_dir=self.workdir / "world",
            log_file=self.workdir / "console.log",
        )

    def prepare(self) -> None:
        mc = self.cfg["minecraft"]
        p = self.paths
        assert p is not None
        p.workdir.mkdir(parents=True, exist_ok=True)

        p.eula.write_text("# aceito por quem executa os experimentos (ver infra/server/README.md)\n"
                          "eula=true\n")

        props = {
            "motd": "tcc2-experiment",
            "server-port": self.port,
            "online-mode": "false",
            "enforce-secure-profile": "false",
            "white-list": "false",
            "max-players": "4",
            "spawn-protection": "0",
            "view-distance": str(mc["view_distance"]),
            "simulation-distance": str(mc["simulation_distance"]),
            "difficulty": mc["difficulty"],
            "spawn-monsters": "true" if mc["spawn_monsters"] else "false",
            "level-name": "world",
            "level-type": "minecraft:normal",
            "allow-nether": "false",
            "enable-rcon": "true",
            "rcon.port": str(self.rcon_port),
            "rcon.password": self.password,
            "broadcast-rcon-to-ops": "false",
            "enable-command-block": "false",
            "sync-chunk-writes": "true",
        }
        if self.seed is not None and not p.world_dir.exists():
            props["level-seed"] = str(self.seed)

        with open(p.properties, "w", encoding="utf-8") as fh:
            for key, value in props.items():
                fh.write(f"{key}={value}\n")

    # ------------------------------------------------------------- lifecycle
    def start(self) -> None:
        if not self.jar.exists():
            raise RuntimeError(f"server.jar ausente: {self.jar} (rode `make server`)")
        if self.proc is not None:
            raise RuntimeError("servidor já iniciado")

        ram = int(self.cfg["minecraft"]["ram_mb"])
        # Compartilha o cache de extração do Mojang bundler (libraries/ + versions/,
        # ~61 MB) entre todas as runs, evitando gravar ~22 GB redundantes em 360 runs
        # e acelerando o boot.
        bundler_cache = resolve("infra/server/bundler_cache")
        bundler_cache.mkdir(parents=True, exist_ok=True)
        mc_ver = str(self.cfg["minecraft"].get("version", "1.21.4"))
        java_bin = find_or_install_java(min_major=required_java_major(mc_ver))
        cmd = [
            str(java_bin),
            f"-Xms{min(ram, 1024)}M",
            f"-Xmx{ram}M",
            "-XX:+UseG1GC",
            f"-DbundlerRepoDir={bundler_cache}",
            "-jar",
            str(self.jar),
            "nogui",
        ]
        assert self.paths is not None
        log = open(self.paths.log_file, "ab")  # noqa: SIM115 - fecha no stop()
        self._log_handle = log
        self.proc = subprocess.Popen(  # noqa: S603
            cmd,
            cwd=self.workdir,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            **popen_session_kwargs(),
        )

    def wait_ready(self, timeout: float = 180.0) -> float:
        """Espera o `Done` no log e o RCON responder. Devolve o tempo gasto."""
        started = time.monotonic()
        assert self.paths is not None
        while time.monotonic() - started < timeout:
            if self.proc is not None and self.proc.poll() is not None:
                tail = "\n".join(self.paths.log_file.read_text(errors="replace").splitlines()[-25:])
                raise RuntimeError(f"servidor morreu ao iniciar:\n{tail}")
            if self.paths.log_file.exists():
                text = self.paths.log_file.read_text(errors="replace")
                if DONE_RE.search(text):
                    if self._rcon_ready():
                        return time.monotonic() - started
            time.sleep(0.5)
        raise TimeoutError(f"servidor não ficou pronto em {timeout:.0f}s")

    def _rcon_ready(self) -> bool:
        try:
            self.rcon("list")
            return True
        except Exception:  # noqa: BLE001
            return False

    def rcon(self, command: str) -> str:
        with RconClient("127.0.0.1", self.rcon_port, passwd=self.password) as client:
            return client.run(command)

    def apply_experiment_gamerules(self) -> None:
        mc = self.cfg["minecraft"]
        for rule, value in mc.get("gamerules", {}).items():
            self.rcon(f"gamerule {rule} {str(value).lower()}")
        self.rcon(f"difficulty {mc['difficulty']}")
        self.rcon("time set day")
        self.rcon(f"time set {int(mc['fixed_time_ticks'])}")
        self.rcon("weather clear")

    def stop(self, timeout: float = 30.0) -> None:
        if self.proc is None:
            return
        try:
            self.rcon("stop")
        except Exception:  # noqa: BLE001 - servidor pode já ter caído
            pass
        try:
            self.proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            terminate_process_tree(self.proc, timeout=10.0)
        finally:
            self.proc = None
            if getattr(self, "_log_handle", None):
                self._log_handle.close()
                self._log_handle = None

    # --------------------------------------------------------------- helpers
    def extract_world(self, archive: Path | None) -> None:
        """Extrai o mundo congelado da seed, se existir."""
        if archive is None or not archive.exists():
            return
        assert self.paths is not None
        if self.paths.world_dir.exists():
            shutil.rmtree(self.paths.world_dir)
        extract_tar_archive(archive, self.workdir)

    def __enter__(self) -> "MinecraftServer":
        self.prepare()
        self.start()
        self.wait_ready()
        self.apply_experiment_gamerules()
        return self

    def __exit__(self, *exc: object) -> None:
        self.stop()


def main() -> int:
    """Smoke test manual: sobe um mundo com seed fixa, aplica regras e derruba."""
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=12345)
    parser.add_argument("--workdir", default="infra/server/run_smoke")
    parser.add_argument("--keep", action="store_true")
    args = parser.parse_args()

    wd = resolve(args.workdir)
    if wd.exists() and not args.keep:
        shutil.rmtree(wd)

    cfg = load_config()
    server = MinecraftServer(workdir=wd, seed=args.seed, cfg=cfg)
    server.prepare()
    try:
        server.start()
        elapsed = server.wait_ready()
        server.apply_experiment_gamerules()
        print(f"pronto em {elapsed:.1f}s")
        print("hora do mundo:", server.rcon("time query daytime").strip())
        print("jogadores:", server.rcon("list").strip())
        print("seed usada:", args.seed)
    finally:
        server.stop()
    print(f"ok — log em {server.paths.log_file}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
