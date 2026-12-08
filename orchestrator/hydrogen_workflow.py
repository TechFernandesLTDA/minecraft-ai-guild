"""Workflow Antigravity: executa o MindCraft usando Gemini 4 Hydrogen (High)
(`model="flash"` -> `gemini-4-hydrogen-tiered-high`) com POOL FIXO de workers
persistentes (1 agente por slot paralelo, NUNCA 1 agente novo por turno!).

Uso via `run_workflow`:
    run_workflow(
        ScriptPath=".../orchestrator/hydrogen_workflow.py",
        Args={"tasks": "iron_pickaxe,book,flower_pot", "seeds": "1", "parallel": 2, "experiment": "hydrogen"},
        Description="Testar Gemini 4 Hydrogen High nas 3 tarefas do Minecraft",
    )
"""
import asyncio
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

exp_name = str(args.get("experiment", "hydrogen")) if "args" in dir() and args else "hydrogen"
tasks_arg = str(args.get("tasks", "iron_pickaxe,book,flower_pot")) if "args" in dir() and args else "iron_pickaxe,book,flower_pot"
seeds_arg = str(args.get("seeds", "1")) if "args" in dir() and args else "1"
parallel_arg = str(args.get("parallel", 2)) if "args" in dir() and args else "2"
timeout_arg = args.get("timeout") if "args" in dir() and args else None

POOL_SIZE = max(1, min(4, int(parallel_arg)))

main_loop = asyncio.get_running_loop()
turn_counter = 0
counter_lock = threading.Lock()

# Pool fixo de `POOL_SIZE` workers persistentes (evita criar centenas de agentes por run!)
worker_queue = asyncio.Queue()
for slot_idx in range(1, POOL_SIZE + 1):
    w = agent(
        "You are an autonomous Minecraft MindCraft agent brain. Always return ONLY the raw [ASSISTANT] completion text via `finish`.",
        schema={"type": "string"},
        type_name="mindcraft_hydrogen",
        model="flash",
        role=f"Hydrogen Benchmark Worker #{slot_idx}",
    )
    worker_queue.put_nowait((slot_idx, w))


def _clean_reply(text: str, stop) -> str:
    if not isinstance(text, str):
        text = str(text)
    s = text.strip()
    if s.startswith('"') and s.endswith('"'):
        try:
            unq = json.loads(s)
            if isinstance(unq, str):
                s = unq.strip()
        except Exception:
            pass
    if s.startswith("```"):
        lines = s.splitlines()
        if len(lines) >= 2:
            body = lines[1:-1] if lines[-1].strip().startswith("```") else lines[1:]
            s = "\n".join(body).strip()
    stops = [stop] if isinstance(stop, str) and stop else (stop if isinstance(stop, list) else [])
    for st in stops:
        if st and st in s:
            idx = s.find(st)
            if idx > 0:
                s = s[:idx].rstrip()
    return s


async def _infer(payload: dict, turn_id: int) -> dict:
    messages = payload.get("messages") or []
    stop = payload.get("stop")
    parts = []
    for m in messages:
        role = str(m.get("role", "user")).upper()
        content = m.get("content", "")
        if isinstance(content, list):
            content = "\n".join(c.get("text", "") for c in content if isinstance(c, dict))
        parts.append(f"[{role}]\n{content}")
    parts.append("\nGenerate ONLY the raw [ASSISTANT] completion text now and return it via `finish`:")
    prompt_text = "\n\n".join(parts)

    slot_id, worker_brain = await worker_queue.get()
    try:
        t0 = time.monotonic()
        raw = await worker_brain(prompt_text, {"type": "string"})
        dt = time.monotonic() - t0
    finally:
        worker_queue.put_nowait((slot_id, worker_brain))

    reply = _clean_reply(raw, stop)
    short = reply.replace("\n", " ")[:90]
    log(f"[W{slot_id} turn #{turn_id}] {dt:.1f}s -> {short}")

    est_in = max(1, len(prompt_text) // 4)
    est_out = max(1, len(reply) // 4)
    return {
        "id": f"chatcmpl-hydrogen-{turn_id}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": "gemini-4-hydrogen-tiered-high",
        "choices": [
            {
                "index": 0,
                "message": {"role": "assistant", "content": reply},
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": est_in,
            "completion_tokens": est_out,
            "total_tokens": est_in + est_out,
        },
    }


class BridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *a):
        return

    def do_POST(self):
        global turn_counter
        length = int(self.headers.get("Content-Length", "0"))
        raw_body = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw_body.decode("utf-8", errors="replace"))
        except Exception as exc:
            err = json.dumps({"error": {"message": f"bad json: {exc}"}}).encode("utf-8")
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(err)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(err)
            return

        with counter_lock:
            turn_counter += 1
            tid = turn_counter

        try:
            fut = asyncio.run_coroutine_threadsafe(_infer(payload, tid), main_loop)
            resp_obj = fut.result(timeout=120)
            data = json.dumps(resp_obj, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(data)
        except Exception as exc:
            log(f"[turn #{tid}] ERRO bridge: {exc}")
            err = json.dumps({"error": {"message": str(exc)}}).encode("utf-8")
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(err)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(err)


phase(f"Bridge OpenAI -> Gemini 4 Hydrogen ({POOL_SIZE} workers fixos)")
httpd = ThreadingHTTPServer(("127.0.0.1", 0), BridgeHandler)
port = httpd.server_address[1]
srv_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
srv_thread.start()
log(f"Bridge Hydrogen High escutando em http://127.0.0.1:{port}/v1 com {POOL_SIZE} workers persistentes")

phase(f"Executando MindCraft ({exp_name}: tasks={tasks_arg}, seeds={seeds_arg})")
env = os.environ.copy()
env["TCC2_CONFIG"] = "infra/config/hydrogen.yaml"
env["OPENROUTER_BASE_URL"] = f"http://127.0.0.1:{port}/v1"
env["OPENROUTER_API_KEY"] = "agy-local-bridge"
env["MINDCRAFT_MOTOR_FIX"] = "1"

cmd = [
    ".venv/bin/python", "-u", "-m", "orchestrator.matrix",
    "--experiment", exp_name,
    "--models", "hydrogen",
    "--tasks", tasks_arg,
    "--seeds", seeds_arg,
    "--parallel", parallel_arg,
    "--fresh-memory",
    "--overwrite",
]
if timeout_arg:
    cmd.extend(["--timeout", str(timeout_arg)])

proc = await asyncio.create_subprocess_exec(
    *cmd,
    env=env,
    stdout=asyncio.subprocess.PIPE,
    stderr=asyncio.subprocess.STDOUT,
)

assert proc.stdout is not None
while True:
    line = await proc.stdout.readline()
    if not line:
        break
    txt = line.decode("utf-8", errors="replace").rstrip()
    print(txt, flush=True)
    if txt.startswith("[hydrogen/") or txt.startswith("fim:") or "ERRO" in txt:
        log(txt)

rc = await proc.wait()
httpd.shutdown()
httpd.server_close()

clean_proc = await asyncio.create_subprocess_exec(
    ".venv/bin/python", "-m", "orchestrator.memory", "reset", "--experiment", exp_name,
    stdout=asyncio.subprocess.PIPE,
    stderr=asyncio.subprocess.STDOUT,
)
await clean_proc.communicate()

log(f"Matrix finalizada com código {rc} e {turn_counter} chamadas usando apenas {POOL_SIZE} workers fixos.")
