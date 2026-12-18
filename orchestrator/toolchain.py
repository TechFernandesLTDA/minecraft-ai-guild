"""Camada multiplataforma (Windows, macOS e Linux) de toolchain, Jars e processos.

Permite que qualquer usuário clone o repositório no Windows ou no macOS e suba o
servidor Minecraft + MindCraft + 1 a 5 agentes sem depender de `make`, `bash`,
`nvm` em caminho fixo do macOS ou `os.killpg` exclusivo de POSIX.

Responsabilidades:
  * Descoberta multiplataforma de `node` / `npm` (Windows: Program Files, nvm-windows,
    fnm, Volta, Scoop; macOS/Linux: nvm, Homebrew, `/usr/local`, fnm, Volta, PATH);
  * Descoberta ou download portátil automático do Java (JRE 25 para Minecraft 26.x
    ou JRE 21+ para 1.21.x) via API oficial Eclipse Adoptium Temurin em
    `infra/runtime/java/` — sem exigir instalador administrativo;
  * Setup puro em Python do MindCraft (clone do commit pinado `e1c1fc3`, cópia de
    patches/overrides/lockfile e `npm ci`/`npm install`);
  * Download verificado do `server-<version>.jar` oficial da Mojang (SHA-1) e do
    `ViaProxy-3.5.0.jar` para ponte Mineflayer <-> Minecraft 26.4;
  * Criação e encerramento seguro de árvores de processos no Windows (`taskkill /T`)
    e no macOS/Linux (`start_new_session` + `os.killpg`).
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import signal
import socket
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

from .config import ROOT

IS_WINDOWS = os.name == "nt"
IS_MAC = sys.platform == "darwin"

MINDCRAFT_REPO = "https://github.com/MindCraft-bots/MindCraft.git"
MINDCRAFT_SHA = "e1c1fc3"
MOJANG_MANIFEST_URL = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
VIAPROXY_VERSION = "3.5.1"
VIAPROXY_JAR_NAME = f"ViaProxy-{VIAPROXY_VERSION}.jar"
VIAPROXY_URL = (
    f"https://github.com/ViaVersion/ViaProxy/releases/download/"
    f"v{VIAPROXY_VERSION}/{VIAPROXY_JAR_NAME}"
)

ProgressCallback = Callable[[str], None]


def _emit(cb: ProgressCallback | None, msg: str) -> None:
    if cb is not None:
        cb(msg)


# ------------------------------------------------------- processos cross-OS
def popen_session_kwargs() -> dict[str, Any]:
    """Argumentos de isolamento de grupo de processos para `subprocess.Popen`."""
    if IS_WINDOWS:
        flags = getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        return {"creationflags": flags} if flags else {}
    return {"start_new_session": True}


def terminate_process_tree(proc: subprocess.Popen[Any] | None, timeout: float = 8.0) -> None:
    """Encerra um processo e seus filhos com segurança tanto no Windows quanto em POSIX."""
    if proc is None or proc.poll() is not None:
        return
    if IS_WINDOWS:
        try:
            subprocess.run(  # noqa: S603
                ["taskkill", "/T", "/PID", str(proc.pid)],
                capture_output=True,
                timeout=5,
                check=False,
            )
            proc.wait(timeout=timeout)
            return
        except Exception:  # noqa: BLE001
            try:
                subprocess.run(  # noqa: S603
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    capture_output=True,
                    timeout=5,
                    check=False,
                )
            except Exception:  # noqa: BLE001
                proc.kill()
            try:
                proc.wait(timeout=3)
            except Exception:  # noqa: BLE001
                pass
            return

    # POSIX (macOS / Linux)
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    except Exception:  # noqa: BLE001
        proc.terminate()
    try:
        proc.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except Exception:  # noqa: BLE001
            proc.kill()
        try:
            proc.wait(timeout=3)
        except Exception:  # noqa: BLE001
            pass


# --------------------------------------------------------------- tar / zip
def extract_tar_archive(archive: Path, dest_dir: Path) -> None:
    """Extrai `.tar` / `.tar.gz` via stdlib `tarfile` (funciona em Windows e Mac)."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive, "r:*") as tf:
        try:
            tf.extractall(path=dest_dir, filter="data")
        except TypeError:
            # Python < 3.12 sem parâmetro `filter`
            tf.extractall(path=dest_dir)  # noqa: S202


def create_tar_gz(source_dir: Path, archive_path: Path, arcname: str | None = None) -> None:
    """Empacota `source_dir` em `.tar.gz` via stdlib `tarfile`."""
    archive_path.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive_path, "w:gz") as tf:
        tf.add(source_dir, arcname=arcname or source_dir.name)


# ------------------------------------------------------------- Node.js / npm
def _parse_node_major(node_path: Path) -> tuple[int, str]:
    try:
        out = subprocess.run(  # noqa: S603
            [str(node_path), "-v"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        ).stdout.strip()
        m = re.match(r"v?(\d+)\.", out)
        if m:
            return int(m.group(1)), out
    except Exception:  # noqa: BLE001
        pass
    return 0, ""


def find_node_binary(min_major: int = 18, preferred_major: int = 20) -> Path | None:
    """Localiza o binário `node` (`node.exe` no Windows) priorizando Node 20+."""
    exe = "node.exe" if IS_WINDOWS else "node"
    candidates: list[Path] = []

    env_node = os.environ.get("MINDCRAFT_NODE_BIN")
    if env_node:
        candidates.append(Path(env_node))

    home = Path.home()
    if IS_WINDOWS:
        nvm_symlink = os.environ.get("NVM_SYMLINK")
        if nvm_symlink:
            candidates.append(Path(nvm_symlink) / exe)
        nvm_home = os.environ.get("NVM_HOME") or str(home / "AppData" / "Roaming" / "nvm")
        if Path(nvm_home).is_dir():
            candidates.extend(sorted(Path(nvm_home).glob(f"v*/{exe}"), reverse=True))
        for env_var, sub in (
            ("ProgramFiles", "nodejs"),
            ("ProgramFiles(x86)", "nodejs"),
            ("LOCALAPPDATA", "Programs/nodejs"),
            ("LOCALAPPDATA", "Volta/bin"),
        ):
            base = os.environ.get(env_var)
            if base:
                candidates.append(Path(base) / sub / exe)
        scoop = home / "scoop" / "apps" / "nodejs-lts" / "current" / exe
        candidates.append(scoop)
    else:
        nvm_dir = Path(os.environ.get("NVM_DIR") or (home / ".nvm"))
        nvm_versions = nvm_dir / "versions" / "node"
        if nvm_versions.is_dir():
            candidates.extend(sorted(nvm_versions.glob("v20*/bin/node"), reverse=True))
            candidates.extend(sorted(nvm_versions.glob("v22*/bin/node"), reverse=True))
            candidates.extend(sorted(nvm_versions.glob("v*/bin/node"), reverse=True))
        for p in (
            "/opt/homebrew/opt/node@20/bin/node",
            "/opt/homebrew/bin/node",
            "/usr/local/opt/node@20/bin/node",
            "/usr/local/bin/node",
            str(home / ".volta" / "bin" / "node"),
            str(home / ".local" / "share" / "fnm" / "aliases" / "default" / "bin" / "node"),
        ):
            candidates.append(Path(p))

    which_node = shutil.which("node")
    if which_node:
        candidates.append(Path(which_node))

    seen: set[str] = set()
    scored: list[tuple[int, int, Path]] = []
    for cand in candidates:
        try:
            key = str(cand.resolve())
        except OSError:
            continue
        if key in seen or not cand.is_file():
            continue
        seen.add(key)
        major, _ = _parse_node_major(cand)
        if major >= min_major:
            pref_bonus = 2 if major == preferred_major else (1 if major > preferred_major else 0)
            scored.append((pref_bonus, major, cand))

    if not scored:
        return None
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    return scored[0][2]


def require_node_binary() -> Path:
    node = find_node_binary()
    if node is None:
        hint = (
            "Instale Node.js 20 LTS em https://nodejs.org/ (ou `winget install OpenJS.NodeJS.LTS` no Windows / `brew install node@20` no macOS)."
        )
        raise RuntimeError(f"Node.js >= 18 não encontrado. {hint}")
    return node


def find_npm_command(node_bin: Path | None = None) -> list[str]:
    """Retorna comando executável para o `npm` pareado ao `node` encontrado."""
    node = node_bin or find_node_binary()
    if node is not None:
        sibling_names = ("npm.cmd", "npm.exe", "npm") if IS_WINDOWS else ("npm",)
        for name in sibling_names:
            cand = node.parent / name
            if cand.is_file():
                return [str(cand)]
        # Fallback direto para npm-cli.js usando o próprio binário `node`
        for rel in (
            node.parent / "node_modules" / "npm" / "bin" / "npm-cli.js",
            node.parent.parent / "lib" / "node_modules" / "npm" / "bin" / "npm-cli.js",
        ):
            if rel.is_file():
                return [str(node), str(rel)]
    which_npm = shutil.which("npm.cmd" if IS_WINDOWS else "npm") or shutil.which("npm")
    if which_npm:
        return [which_npm]
    raise RuntimeError("`npm` não encontrado junto ao Node.js. Reinstale o Node.js 20 LTS em https://nodejs.org/.")


# --------------------------------------------------------------- Java 21 / 25
def required_java_major(mc_version: str) -> int:
    """Minecraft 26.x exige Java 25; Minecraft 1.20.5–1.21.x exige Java 21."""
    ver = str(mc_version).strip()
    if ver.startswith(("26.", "25.", "27.")):
        return 25
    return 21


def _parse_java_major(java_path: Path) -> tuple[int, str]:
    try:
        proc = subprocess.run(  # noqa: S603
            [str(java_path), "-version"],
            capture_output=True,
            text=True,
            timeout=6,
            check=False,
        )
        out = (proc.stderr or proc.stdout or "").strip()
        first = out.splitlines()[0] if out else ""
        m = re.search(r'version\s+"(\d+)(?:\.(\d+))?', out)
        if m:
            major = int(m.group(1))
            if major == 1 and m.group(2):
                major = int(m.group(2))
            return major, first
    except Exception:  # noqa: BLE001
        pass
    return 0, ""


def _candidate_java_paths() -> list[Path]:
    exe = "java.exe" if IS_WINDOWS else "java"
    cands: list[Path] = []

    env_java = os.environ.get("MINDCRAFT_JAVA_BIN")
    if env_java:
        cands.append(Path(env_java))

    # 1. Runtime portátil já baixado no projeto (`infra/runtime/java/**`)
    portable_root = ROOT / "infra" / "runtime" / "java"
    if portable_root.is_dir():
        cands.extend(sorted(portable_root.rglob(f"bin/{exe}"), reverse=True))

    # 2. JAVA_HOME
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        cands.append(Path(java_home) / "bin" / exe)

    home = Path.home()
    if IS_WINDOWS:
        # Runtimes oficiais do Minecraft Launcher no Windows + Eclipse Adoptium / Microsoft OpenJDK
        local_app = os.environ.get("LOCALAPPDATA", "")
        appdata = os.environ.get("APPDATA", "")
        pf = os.environ.get("ProgramFiles", r"C:\Program Files")
        pfx86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
        search_roots = [
            Path(local_app) / "Packages" / "Microsoft.4297127D64EC6_8wekyb3d8bbwe" / "LocalCache" / "Local" / "runtime",
            Path(pfx86) / "Minecraft Launcher" / "runtime",
            Path(appdata) / ".minecraft" / "runtime",
            Path(pf) / "Eclipse Adoptium",
            Path(pf) / "Java",
            Path(pf) / "Microsoft",
            home / "scoop" / "apps" / "temurin25-jre" / "current",
            home / "scoop" / "apps" / "temurin21-jre" / "current",
        ]
        for sr in search_roots:
            if sr.is_dir():
                cands.extend(sorted(sr.rglob(f"bin/{exe}"), reverse=True))
    elif IS_MAC:
        mc_rt = home / "Library" / "Application Support" / "minecraft" / "runtime"
        if mc_rt.is_dir():
            cands.extend(sorted(mc_rt.rglob("bin/java"), reverse=True))
        for sr in (
            Path("/opt/homebrew/opt"),
            Path("/usr/local/opt"),
            Path("/Library/Java/JavaVirtualMachines"),
            home / ".sdkman" / "candidates" / "java",
        ):
            if sr.is_dir():
                cands.extend(sorted(sr.glob("openjdk*/libexec/openjdk.jdk/Contents/Home/bin/java"), reverse=True))
                cands.extend(sorted(sr.glob("*/Contents/Home/bin/java"), reverse=True))
                cands.extend(sorted(sr.glob("*/bin/java"), reverse=True))
    else:
        for sr in (Path("/usr/lib/jvm"), home / ".sdkman" / "candidates" / "java"):
            if sr.is_dir():
                cands.extend(sorted(sr.glob("*/bin/java"), reverse=True))

    which_java = shutil.which("java")
    if which_java:
        cands.append(Path(which_java))
    return cands


def find_java_binary(min_major: int = 21) -> tuple[Path, int, str] | None:
    """Procura Java instalado com versão principal `>= min_major`."""
    seen: set[str] = set()
    best: tuple[int, Path, str] | None = None
    for cand in _candidate_java_paths():
        try:
            if not cand.is_file():
                continue
            key = str(cand.resolve())
        except OSError:
            continue
        if key in seen:
            continue
        seen.add(key)
        major, banner = _parse_java_major(cand)
        if major >= min_major:
            if best is None or major > best[0]:
                best = (major, cand, banner)
    if best is None:
        return None
    return best[1], best[0], best[2]


def _adoptium_platform() -> tuple[str, str]:
    os_name = "windows" if IS_WINDOWS else ("mac" if IS_MAC else "linux")
    mach = platform.machine().lower()
    arch = "aarch64" if mach in ("arm64", "aarch64") else "x64"
    return os_name, arch


def install_portable_java(target_major: int = 25, progress_cb: ProgressCallback | None = None) -> Path:
    """Baixa o JRE portátil oficial Eclipse Adoptium Temurin em `infra/runtime/java/`."""
    os_name, arch = _adoptium_platform()
    dest_root = ROOT / "infra" / "runtime" / "java" / f"temurin-{target_major}-{os_name}-{arch}"
    exe = "java.exe" if IS_WINDOWS else "java"
    existing = list(dest_root.rglob(f"bin/{exe}")) if dest_root.is_dir() else []
    for cand in existing:
        major, _ = _parse_java_major(cand)
        if major >= target_major:
            return cand

    url = (
        f"https://api.adoptium.net/v3/binary/latest/{target_major}/ga/"
        f"{os_name}/{arch}/jre/hotspot/normal/eclipse"
    )
    dest_root.mkdir(parents=True, exist_ok=True)
    ext = ".zip" if IS_WINDOWS else ".tar.gz"
    archive = dest_root / f"temurin-jre-{target_major}{ext}"
    _emit(progress_cb, f"Baixando Java {target_major} portátil (Adoptium Temurin {os_name}/{arch})…")
    req = urllib.request.Request(url, headers={"User-Agent": "TechFernandes-Minecraft-Portal/1.0"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(archive, "wb") as out:  # noqa: S310
        shutil.copyfileobj(resp, out)

    _emit(progress_cb, f"Extraindo Java {target_major} portátil em infra/runtime/java/…")
    if ext == ".zip":
        with zipfile.ZipFile(archive, "r") as zf:
            zf.extractall(dest_root)
    else:
        extract_tar_archive(archive, dest_root)
    archive.unlink(missing_ok=True)

    found = list(dest_root.rglob(f"bin/{exe}"))
    for cand in found:
        if not IS_WINDOWS:
            cand.chmod(0o755)
        major, _ = _parse_java_major(cand)
        if major >= target_major:
            _emit(progress_cb, f"Java {major} pronto: {cand}")
            return cand
    raise RuntimeError(f"Falha ao localizar binário Java {target_major} após extração em {dest_root}")


def find_or_install_java(
    min_major: int = 21,
    *,
    auto_download: bool = True,
    progress_cb: ProgressCallback | None = None,
) -> Path:
    """Devolve Java `>= min_major`, baixando Temurin portátil automaticamente se necessário."""
    found = find_java_binary(min_major=min_major)
    if found is not None:
        return found[0]
    if not auto_download:
        raise RuntimeError(
            f"Java >= {min_major} não encontrado. Instale Temurin {min_major} em https://adoptium.net/ "
            "ou permita o download portátil automático pelo Portal."
        )
    return install_portable_java(target_major=min_major, progress_cb=progress_cb)


# -------------------------------------------------- MindCraft & Overrides sync
def sync_mindcraft_overrides() -> int:
    """Sincroniza `infra/mindcraft/overrides/` e `patches/` para `mindcraft/` (Windows & Mac)."""
    mc_dir = ROOT / "mindcraft"
    if not mc_dir.is_dir():
        return 0
    copied = 0
    patches_src = ROOT / "infra" / "mindcraft" / "patches"
    if patches_src.is_dir():
        patches_dst = mc_dir / "patches"
        if patches_dst.is_dir():
            for old_p in patches_dst.glob("*.patch"):
                if not (patches_src / old_p.name).exists():
                    old_p.unlink(missing_ok=True)
        patches_dst.mkdir(parents=True, exist_ok=True)
        for p in patches_src.glob("*.patch"):
            shutil.copy2(p, patches_dst / p.name)
            copied += 1

    overrides_src = ROOT / "infra" / "mindcraft" / "overrides"
    if overrides_src.is_dir():
        for src_file in overrides_src.rglob("*"):
            if src_file.is_file():
                rel = src_file.relative_to(overrides_src)
                dst_file = mc_dir / rel
                dst_file.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src_file, dst_file)
                copied += 1
    return copied


def ensure_mindcraft(progress_cb: ProgressCallback | None = None) -> Path:
    """Clona MindCraft no commit pinado, aplica overrides e instala `node_modules` sem depender de `make`."""
    mc_dir = ROOT / "mindcraft"
    git_bin = shutil.which("git")
    if not (mc_dir / ".git").exists():
        if not git_bin:
            raise RuntimeError("`git` não encontrado no PATH. Instale Git em https://git-scm.com/.")
        _emit(progress_cb, f"Clonando MindCraft ({MINDCRAFT_SHA})…")
        subprocess.run([git_bin, "clone", MINDCRAFT_REPO, str(mc_dir)], check=True)  # noqa: S603
        subprocess.run(  # noqa: S603
            [git_bin, "-C", str(mc_dir), "fetch", "--depth", "1", "origin", MINDCRAFT_SHA],
            check=False,
            capture_output=True,
        )
        subprocess.run([git_bin, "-C", str(mc_dir), "checkout", "-q", MINDCRAFT_SHA], check=True)  # noqa: S603

    lock_src = ROOT / "infra" / "mindcraft" / "package-lock.json"
    if lock_src.is_file() and not (mc_dir / "node_modules").is_dir():
        shutil.copy2(lock_src, mc_dir / "package-lock.json")

    sync_mindcraft_overrides()

    if not (mc_dir / "node_modules" / ".bin").is_dir():
        node = require_node_binary()
        npm_cmd = find_npm_command(node)
        env = os.environ.copy()
        env["PATH"] = str(node.parent) + os.pathsep + env.get("PATH", "")
        subcmd = "ci" if (mc_dir / "package-lock.json").is_file() else "install"
        _emit(progress_cb, f"Instalando pacotes Node do MindCraft (`npm {subcmd}`)…")
        res = subprocess.run(  # noqa: S603
            [*npm_cmd, subcmd, "--include=dev", "--no-audit", "--no-fund"],
            cwd=mc_dir,
            env=env,
            check=False,
        )
        if res.returncode != 0 and subcmd == "ci":
            _emit(progress_cb, "Fallback para `npm install`…")
            subprocess.run(  # noqa: S603
                [*npm_cmd, "install", "--include=dev", "--no-audit", "--no-fund"],
                cwd=mc_dir,
                env=env,
                check=True,
            )
        # Re-aplica overrides caso `patch-package` do postinstall tenha alterado algo
        sync_mindcraft_overrides()

    return mc_dir


# ------------------------------------------------ Jars: Mojang Server & ViaProxy
def ensure_minecraft_server_jar(
    mc_version: str = "26.4",
    progress_cb: ProgressCallback | None = None,
) -> Path:
    """Garante `infra/server/jars/server-<mc_version>.jar` baixado da Mojang com SHA-1 conferido."""
    jars_dir = ROOT / "infra" / "server" / "jars"
    jars_dir.mkdir(parents=True, exist_ok=True)
    target = jars_dir / f"server-{mc_version}.jar"
    if target.is_file() and target.stat().st_size > 10_000_000:
        return target

    _emit(progress_cb, f"Consultando manifesto oficial da Mojang para Minecraft {mc_version}…")
    req = urllib.request.Request(MOJANG_MANIFEST_URL, headers={"User-Agent": "TechFernandes-Minecraft-Portal/1.0"})
    with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310
        manifest = json.load(resp)

    entry = next((v for v in manifest.get("versions", []) if v.get("id") == mc_version), None)
    if entry is None:
        available = ", ".join(v["id"] for v in manifest.get("versions", [])[:8])
        raise RuntimeError(f"Versão '{mc_version}' não encontrada no manifesto da Mojang (recentes: {available}).")

    req_meta = urllib.request.Request(entry["url"], headers={"User-Agent": "TechFernandes-Minecraft-Portal/1.0"})
    with urllib.request.urlopen(req_meta, timeout=60) as resp:  # noqa: S310
        meta = json.load(resp)

    srv = meta["downloads"]["server"]
    url, expected_sha1, size = srv["url"], srv["sha1"], int(srv["size"])
    tmp = target.with_suffix(".jar.part")
    _emit(progress_cb, f"Baixando server-{mc_version}.jar ({size / 1_048_576:.1f} MB)…")
    req_jar = urllib.request.Request(url, headers={"User-Agent": "TechFernandes-Minecraft-Portal/1.0"})
    with urllib.request.urlopen(req_jar, timeout=300) as resp, open(tmp, "wb") as out:  # noqa: S310
        shutil.copyfileobj(resp, out)

    digest = hashlib.sha1()  # noqa: S324 - hash oficial publicado pela Mojang
    with open(tmp, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    if digest.hexdigest() != expected_sha1:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(f"SHA-1 inválido para server-{mc_version}.jar ({digest.hexdigest()} != {expected_sha1})")

    tmp.replace(target)
    _emit(progress_cb, f"server-{mc_version}.jar verificado (SHA-1 {expected_sha1[:10]}…).")
    return target


def needs_viaproxy(mc_version: str) -> bool:
    """Mineflayer conecta nativamente até 1.21.6; versões 26.x usam ViaProxy local transparente."""
    ver = str(mc_version).strip()
    return ver.startswith(("26.", "25.", "27.", "1.21.7", "1.21.8", "1.21.9", "1.21.10", "1.21.11"))


def ensure_viaproxy_jar(progress_cb: ProgressCallback | None = None) -> Path:
    """Baixa `ViaProxy-3.4.14.jar` do GitHub Releases oficial caso não exista."""
    jars_dir = ROOT / "infra" / "server" / "jars"
    jars_dir.mkdir(parents=True, exist_ok=True)
    target = jars_dir / VIAPROXY_JAR_NAME
    if target.is_file() and target.stat().st_size > 15_000_000:
        return target

    tmp = target.with_suffix(".jar.part")
    _emit(progress_cb, f"Baixando {VIAPROXY_JAR_NAME} (~46 MB) para tradução transparente de protocolo…")
    req = urllib.request.Request(VIAPROXY_URL, headers={"User-Agent": "TechFernandes-Minecraft-Portal/1.0"})
    with urllib.request.urlopen(req, timeout=300) as resp, open(tmp, "wb") as out:  # noqa: S310
        shutil.copyfileobj(resp, out)
    if tmp.stat().st_size < 15_000_000:
        tmp.unlink(missing_ok=True)
        raise RuntimeError("Download do ViaProxy retornou arquivo incompleto.")
    tmp.replace(target)
    _emit(progress_cb, f"{VIAPROXY_JAR_NAME} pronto.")
    return target


# --------------------------------------------------------- Rede / Diagnóstico
def detect_lan_ip() -> str:
    """Descobre o IPv4 da rede local (LAN) para conexão a partir de outro computador na casa."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
    except OSError:
        pass
    try:
        ip = socket.gethostbyname(socket.gethostname())
        if ip and not ip.startswith("127."):
            return ip
    except OSError:
        pass
    return "127.0.0.1"


def inspect_environment(mc_version: str = "26.4") -> dict[str, Any]:
    """Retorna diagnóstico estruturado multiplataforma para o Portal Web e o CLI."""
    node = find_node_binary()
    node_major, node_ver = _parse_node_major(node) if node else (0, "")
    req_java = required_java_major(mc_version)
    java_info = find_java_binary(min_major=req_java)
    any_java = java_info or find_java_binary(min_major=17)

    jars_dir = ROOT / "infra" / "server" / "jars"
    srv_jar = jars_dir / f"server-{mc_version}.jar"
    vp_jar = jars_dir / VIAPROXY_JAR_NAME
    mc_dir = ROOT / "mindcraft"

    return {
        "os": "Windows" if IS_WINDOWS else ("macOS" if IS_MAC else platform.system()),
        "platform": f"{platform.system()} {platform.release()} ({platform.machine()})",
        "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "python_executable": sys.executable,
        "node_ready": node is not None,
        "node_path": str(node) if node else None,
        "node_version": node_ver or None,
        "node_major": node_major,
        "required_java_major": req_java,
        "java_ready": java_info is not None,
        "java_auto_installable": True,
        "java_path": str(java_info[0]) if java_info else (str(any_java[0]) if any_java else None),
        "java_major": java_info[1] if java_info else (any_java[1] if any_java else 0),
        "java_banner": java_info[2] if java_info else (any_java[2] if any_java else None),
        "mindcraft_ready": (mc_dir / "node_modules").is_dir(),
        "server_jar_ready": srv_jar.is_file(),
        "viaproxy_needed": needs_viaproxy(mc_version),
        "viaproxy_ready": (not needs_viaproxy(mc_version)) or vp_jar.is_file(),
        "lan_ip": detect_lan_ip(),
    }
