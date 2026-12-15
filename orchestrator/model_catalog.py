"""Catálogo e validador de provedores e modelos (OpenRouter, Gemini, OpenAI-compatíveis).

Foco especial em:
  1. Modelos **100% GRATUITOS (`:free`)**, destacando a família **NVIDIA Nemotron** no
     OpenRouter (`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`,
     `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`)
     e Gemma 4 (`google/gemma-4-31b-it:free`);
  2. Modelos **FLASH** de altíssima velocidade e custo mínimo para 1 a 5 agentes
     simultâneos, destacando **DeepSeek V4.1 Flash** (`deepseek/deepseek-v4.1-flash`),
     **Gemini Flash** (`google/gemini-3.5-flash-lite`, `google/gemini-3.5-flash`,
     `gemini-2.5-flash`), **Qwen 3.6 Flash**, **MiniMax M3.1 Flash** e **GLM 4.7 Flash**;
  3. Validação interativa ao vivo da API Key + teste real de resposta do modelo.
"""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from typing import Any

PROVIDERS: dict[str, dict[str, Any]] = {
    "openrouter": {
        "id": "openrouter",
        "name": "OpenRouter (Recomendado — Modelos Grátis Nemotron + Todos os Flash)",
        "short_name": "OpenRouter",
        "base_url": "https://openrouter.ai/api/v1",
        "key_url": "https://openrouter.ai/keys",
        "key_placeholder": "sk-or-v1-...",
        "requires_key": True,
        "default_model": "nvidia/nemotron-3.5-lightning:free",
        "default_fallback": "google/gemma-4-31b-it:free",
        "description": (
            "Uma única chave dá acesso aos modelos gratuitos da NVIDIA Nemotron (:free), "
            "DeepSeek 4.1 Flash, Gemini Flash, Qwen Flash e mais de 400 modelos."
        ),
    },
    "gemini": {
        "id": "gemini",
        "name": "Google Gemini API / AI Studio (Compatível OpenAI — Cota Grátis Disponível)",
        "short_name": "Google Gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta/openai",
        "key_url": "https://aistudio.google.com/apikey",
        "key_placeholder": "AIzaSy...",
        "requires_key": True,
        "default_model": "gemini-2.5-flash",
        "default_fallback": "gemini-2.5-flash-lite",
        "description": (
            "Conecta direto no endpoint compatível com OpenAI do Google AI Studio "
            "(excelente para Gemini 2.5 Flash e Flash-Lite com camada gratuita)."
        ),
    },
    "nvidia": {
        "id": "nvidia",
        "name": "NVIDIA NIM API Oficial (build.nvidia.com — Nemotron Direto)",
        "short_name": "NVIDIA NIM",
        "base_url": "https://integrate.api.nvidia.com/v1",
        "key_url": "https://build.nvidia.com/explore/discover",
        "key_placeholder": "nvapi-...",
        "requires_key": True,
        "default_model": "nvidia/llama-3.3-nemotron-super-49b-v1",
        "default_fallback": "",
        "description": "Usa créditos gratuitos de desenvolvedor direto no portal NVIDIA NIM.",
    },
    "deepseek": {
        "id": "deepseek",
        "name": "DeepSeek API Oficial",
        "short_name": "DeepSeek",
        "base_url": "https://api.deepseek.com/v1",
        "key_url": "https://platform.deepseek.com/api_keys",
        "key_placeholder": "sk-...",
        "requires_key": True,
        "default_model": "deepseek-chat",
        "default_fallback": "",
        "description": "Endpoint oficial da DeepSeek compatível com OpenAI.",
    },
    "openai": {
        "id": "openai",
        "name": "OpenAI API Oficial",
        "short_name": "OpenAI",
        "base_url": "https://api.openai.com/v1",
        "key_url": "https://platform.openai.com/api-keys",
        "key_placeholder": "sk-proj-...",
        "requires_key": True,
        "default_model": "gpt-4.1-mini",
        "default_fallback": "gpt-4o-mini",
        "description": "Endpoint oficial da OpenAI (GPT-4.1 mini / nano / GPT-4o mini).",
    },
    "ollama": {
        "id": "ollama",
        "name": "Ollama Local (Apple Silicon MLX / GPU — 100% Grátis & Sem Chave)",
        "short_name": "Local (Ollama MLX)",
        "base_url": "http://127.0.0.1:11434/v1",
        "key_url": "https://ollama.com",
        "key_placeholder": "(não precisa de chave)",
        "requires_key": False,
        "default_model": "gemma4:12b",
        "default_fallback": "llama3.2:latest",
        "description": "Roda localmente em 100% GPU no MacBook (Apple Silicon M5 Pro MLX: 5 agentes simultâneos em ~3,4s com gemma4:12b a custo US$ 0,00).",
    },
    "custom": {
        "id": "custom",
        "name": "Outro Provedor Compatível com OpenAI (/v1)",
        "short_name": "OpenAI-Compatível Custom",
        "base_url": "https://api.groq.com/openai/v1",
        "key_url": "",
        "key_placeholder": "sk-...",
        "requires_key": False,
        "default_model": "llama-3.3-70b-versatile",
        "default_fallback": "",
        "description": "Qualquer API compatível com `/v1/chat/completions` (Groq, Together, OpenWebUI, vLLM, etc.).",
    },
}


CURATED_MODELS: list[dict[str, Any]] = [
    # --- LOCAL APPLE SILICON / OLLAMA (NOV-DEZ 2026 — 100% GRÁTIS E OFFLINE) ---
    {
        "id": "gemma4:12b",
        "label": "Google Gemma 4 12B Local (Ollama MLX — RECOMENDADO MAC 24GB)",
        "provider": "ollama",
        "tier": "free",
        "recommended": True,
        "badge": "LOCAL MLX · US$ 0,00",
        "notes": "8,3 GB em 100% GPU (Apple M5 Pro MLX), 5 agentes paralelos em ~3,4s, Português nativo e canal de pensamentos.",
    },
    {
        "id": "nemotron-3.5-bolt",
        "label": "NVIDIA Nemotron 3.5 Bolt E4B Local (Ollama — 6,2 GB)",
        "provider": "ollama",
        "tier": "free",
        "recommended": True,
        "badge": "LOCAL GRÁTIS",
        "notes": "Pós-treinado com GRPO sobre Gemma 4 E4B para tool-calling multi-turno ultrarrápido (4B ativos).",
    },
    # --- FREE NVIDIA NEMOTRON & :FREE (OpenRouter) ---
    {
        "id": "nvidia/nemotron-3.5-lightning:free",
        "label": "NVIDIA Nemotron 3.5 Lightning (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "RECOMENDADO GRÁTIS",
        "context": "1M",
        "price": "US$ 0,00 (Free)",
        "notes": "Ultra-rápido, 1M de contexto e 100% gratuito. Ideal para iniciar de 1 a 5 agentes sem gastar nada.",
    },
    {
        "id": "nvidia/nemotron-3-ultra-550b-a55b:free",
        "label": "NVIDIA Nemotron 3 Ultra 550B MoE (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "NVIDIA GRÁTIS",
        "context": "1M",
        "price": "US$ 0,00 (Free)",
        "notes": "Modelo gigante MoE da NVIDIA gratuito no OpenRouter — ótimo raciocínio espacial e de crafting.",
    },
    {
        "id": "nvidia/nemotron-3.5-super-vl:free",
        "label": "NVIDIA Nemotron 3.5 Super VL (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "NVIDIA GRÁTIS",
        "context": "1M",
        "price": "US$ 0,00 (Free)",
        "notes": "Variante multimodal gratuita da família NVIDIA Nemotron 3.5.",
    },
    {
        "id": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
        "label": "NVIDIA Nemotron 3 Nano Omni 30B (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "NVIDIA GRÁTIS",
        "context": "256k",
        "price": "US$ 0,00 (Free)",
        "notes": "Modelo leve e gratuito da NVIDIA com raciocínio rápido.",
    },
    {
        "id": "google/gemma-4-31b-it:free",
        "label": "Google Gemma 4 31B Instruct (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "FALLBACK GRÁTIS",
        "context": "262k",
        "price": "US$ 0,00 (Free)",
        "notes": "Excelente opção gratuita para usar como modelo principal ou fallback anti-429.",
    },
    {
        "id": "google/gemma-4-26b-a4b-it:free",
        "label": "Google Gemma 4 26B MoE (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "GRÁTIS",
        "context": "262k",
        "price": "US$ 0,00 (Free)",
        "notes": "Arquitetura MoE rápida e gratuita no OpenRouter.",
    },
    {
        "id": "meta/muse-ember-1.1:free",
        "label": "Meta Muse Ember 1.1 (GRÁTIS)",
        "providers": ["openrouter"],
        "tier": "free",
        "badge": "NOVO GRÁTIS 1M",
        "context": "1M",
        "price": "US$ 0,00 (Free)",
        "notes": "Modelo multimodal da Meta para alto volume de tarefas de agentes e código (Dez/2026).",
    },
    # --- FLASH MODELS (OpenRouter) ---
    {
        "id": "deepseek/deepseek-v4.1-flash-1214",
        "label": "DeepSeek V4.1 Flash 1214 (Novo)",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "TOP FLASH 1214 (KV 98% OFF)",
        "context": "1M",
        "price": "US$ 0,098 in / US$ 0,294 out / US$ 0,0029 cache (DeepInfra)",
        "notes": "Versão 14/12/2026 focada em agentes, tool calling paralelo e KV-cache ultra-barato compartilhado.",
    },
    {
        "id": "deepseek/deepseek-v4.1-flash",
        "label": "DeepSeek V4.1 Flash",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "TOP FLASH RECOMENDADO",
        "context": "262k",
        "price": "US$ 0,045 / US$ 0,25 por 1M",
        "notes": "Melhor equilíbrio de inteligência tática, velocidade Flash e custo irrisório para 5 agentes simultâneos.",
    },
    {
        "id": "google/gemini-3.5-flash-lite",
        "label": "Google Gemini 3.5 Flash Lite",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "FLASH ULTRA-VELOZ",
        "context": "1M",
        "price": "Baixíssimo custo",
        "notes": "Respostas quase instantâneas no chat e sem limite prático de fila para 5 agentes.",
    },
    {
        "id": "google/gemini-3.5-flash",
        "label": "Google Gemini 3.5 Flash",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "FLASH",
        "context": "1M",
        "price": "Baixo custo",
        "notes": "Alta precisão em planos multi-etapa e cooperação entre agentes.",
    },
    {
        "id": "qwen/qwen3.6-flash",
        "label": "Qwen 3.6 Flash",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "FLASH",
        "context": "1M",
        "price": "Baixíssimo custo",
        "notes": "Forte disciplina na sintaxe de comandos `!acao(...)` do MindCraft.",
    },
    {
        "id": "minimax/minimax-m3.1-flash",
        "label": "MiniMax M3.1 Flash",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "FLASH",
        "context": "204k",
        "price": "Baixíssimo custo",
        "notes": "Modelo Flash ágil e muito estável em sessões longas.",
    },
    {
        "id": "z-ai/glm-4.7-flash",
        "label": "GLM 4.7 Flash",
        "providers": ["openrouter"],
        "tier": "flash",
        "badge": "FLASH",
        "context": "200k",
        "price": "Baixíssimo custo",
        "notes": "Alternativa Flash rápida para agentes coletores e patrulheiros.",
    },
    # --- DIRECT GEMINI (Google AI Studio) ---
    {
        "id": "gemini-2.5-flash",
        "label": "Gemini 2.5 Flash (AI Studio Direto)",
        "providers": ["gemini"],
        "tier": "flash",
        "badge": "RECOMENDADO GEMINI",
        "context": "1M",
        "price": "Free Tier / Pay-as-you-go",
        "notes": "Rápido, inteligente e elegível à cota gratuita do Google AI Studio.",
    },
    {
        "id": "gemini-2.5-flash-lite",
        "label": "Gemini 2.5 Flash Lite (AI Studio Direto)",
        "providers": ["gemini"],
        "tier": "flash",
        "badge": "ALTA COTA RPM",
        "context": "1M",
        "price": "Free Tier / Econômico",
        "notes": "Maior limite de requisições por minuto na camada gratuita para múltiplos agentes.",
    },
    # --- DIRECT NVIDIA NIM ---
    {
        "id": "nvidia/llama-3.3-nemotron-super-49b-v1",
        "label": "NVIDIA Llama 3.3 Nemotron Super 49B (NIM)",
        "providers": ["nvidia"],
        "tier": "free",
        "badge": "NVIDIA NIM",
        "context": "128k",
        "price": "Créditos NIM",
        "notes": "Excelente modelo Nemotron hospedado diretamente na API da NVIDIA.",
    },
    {
        "id": "nvidia/llama-3.1-nemotron-nano-8b-v1",
        "label": "NVIDIA Nemotron Nano 8B (NIM)",
        "providers": ["nvidia"],
        "tier": "flash",
        "badge": "NEMOTRON NANO",
        "context": "128k",
        "price": "Créditos NIM",
        "notes": "Baixíssima latência para até 5 agentes simultâneos.",
    },
    # --- DIRECT DEEPSEEK / OPENAI / LOCAL ---
    {
        "id": "deepseek-chat",
        "label": "DeepSeek Chat (Oficial)",
        "providers": ["deepseek"],
        "tier": "flash",
        "badge": "RECOMENDADO",
        "context": "128k",
        "price": "Econômico",
        "notes": "Modelo principal rápido da API oficial DeepSeek.",
    },
    {
        "id": "gpt-4.1-mini",
        "label": "GPT-4.1 Mini (OpenAI)",
        "providers": ["openai"],
        "tier": "flash",
        "badge": "RECOMENDADO",
        "context": "1M",
        "price": "Econômico",
        "notes": "Ótima obediência a comandos e baixa latência na API oficial OpenAI.",
    },
    {
        "id": "gpt-4.1-nano",
        "label": "GPT-4.1 Nano (OpenAI)",
        "providers": ["openai"],
        "tier": "flash",
        "badge": "ULTRA-LEVE",
        "context": "1M",
        "price": "Mínimo",
        "notes": "Mais rápido e barato da OpenAI para múltiplos bots.",
    },
    {
        "id": "qwen2.5:14b",
        "label": "Qwen 2.5 14B (Ollama Local)",
        "providers": ["ollama"],
        "tier": "free",
        "badge": "100% LOCAL",
        "context": "32k",
        "price": "Grátis (Sua GPU/Mac)",
        "notes": "Ótimo modelo local caso você tenha 16+ GB de RAM/VRAM.",
    },
    {
        "id": "llama3.1:8b",
        "label": "Llama 3.1 8B (Ollama Local)",
        "providers": ["ollama"],
        "tier": "free",
        "badge": "LEVE LOCAL",
        "context": "32k",
        "price": "Grátis (Sua GPU/Mac)",
        "notes": "Roda suave em máquinas com 8–16 GB de RAM.",
    },
]


def get_curated_models(provider_id: str = "openrouter") -> list[dict[str, Any]]:
    """Devolve a lista recomendada filtrada para o provedor selecionado."""
    matched = [m for m in CURATED_MODELS if provider_id in m.get("providers", [])]
    return matched if matched else list(CURATED_MODELS[:8])


def fetch_live_models(
    provider_id: str = "openrouter",
    base_url: str | None = None,
    api_key: str | None = None,
    timeout: float = 10.0,
) -> dict[str, Any]:
    """Busca modelos ao vivo no endpoint `<base_url>/models` destacando Free e Flash."""
    prov = PROVIDERS.get(provider_id, PROVIDERS["custom"])
    resolved_base = (base_url or prov["base_url"] or "https://openrouter.ai/api/v1").rstrip("/")
    curated = get_curated_models(provider_id)
    curated_ids = {m["id"] for m in curated}

    headers = {
        "Accept": "application/json",
        "User-Agent": "TechFernandes-Minecraft-Portal/1.0",
    }
    if api_key:
        headers["Authorization"] = f"Bearer {api_key.strip()}"

    live_items: list[dict[str, Any]] = []
    error_msg: str | None = None
    try:
        req = urllib.request.Request(f"{resolved_base}/models", headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        raw_list = payload.get("data") or payload.get("models") or []
        for item in raw_list:
            mid = str(item.get("id") or item.get("name") or "").strip()
            if not mid:
                continue
            if mid.startswith("models/") and provider_id == "gemini":
                mid = mid[len("models/"):]
            if mid in curated_ids:
                continue
            pricing = item.get("pricing") or {}
            p_in = str(pricing.get("prompt", ""))
            p_out = str(pricing.get("completion", ""))
            is_free = mid.endswith(":free") or (p_in in ("0", "0.0") and p_out in ("0", "0.0"))
            low = mid.lower()
            is_flash = any(k in low for k in ("flash", "lightning", "nemotron", "mini", "nano", "haiku"))
            tier = "free" if is_free else ("flash" if is_flash else "standard")
            ctx = item.get("context_length")
            ctx_label = f"{int(ctx) // 1000}k" if isinstance(ctx, (int, float)) and ctx >= 1000 else ""
            price_label = "US$ 0,00 (Free)" if is_free else (
                f"US$ {float(p_in) * 1_000_000:.3f} / 1M in"
                if p_in and p_in not in ("", "-1")
                else ""
            )
            badge = (
                "NVIDIA GRÁTIS"
                if (is_free and "nemotron" in low)
                else ("GRÁTIS" if is_free else ("FLASH" if "flash" in low else ""))
            )
            live_items.append(
                {
                    "id": mid,
                    "label": str(item.get("name") or mid),
                    "providers": [provider_id],
                    "tier": tier,
                    "badge": badge,
                    "context": ctx_label,
                    "price": price_label,
                    "notes": "",
                }
            )
    except Exception as exc:  # noqa: BLE001
        error_msg = f"{type(exc).__name__}: {exc}"

    tier_rank = {"free": 0, "flash": 1, "standard": 2}
    live_items.sort(
        key=lambda m: (
            tier_rank.get(m["tier"], 9),
            0 if "nemotron" in m["id"].lower() or "deepseek" in m["id"].lower() else 1,
            m["id"],
        )
    )
    return {
        "provider": provider_id,
        "base_url": resolved_base,
        "recommended": curated,
        "live_count": len(live_items),
        "models": curated + live_items,
        "live_error": error_msg,
    }


def validate_api_key_and_model(
    provider_id: str,
    api_key: str,
    model_id: str,
    base_url: str | None = None,
    timeout: float = 20.0,
) -> dict[str, Any]:
    """Faz um ping real `/chat/completions` para validar chave, URL e modelo antes de subir o jogo."""
    prov = PROVIDERS.get(provider_id, PROVIDERS["custom"])
    resolved_base = (base_url or prov["base_url"] or "https://openrouter.ai/api/v1").rstrip("/")
    clean_key = (api_key or "").strip()

    if prov.get("requires_key") and not clean_key:
        return {
            "ok": False,
            "error": f"Informe sua API Key de {prov['short_name']} antes de testar.",
        }

    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "TechFernandes-Minecraft-Portal/1.0",
    }
    if clean_key:
        headers["Authorization"] = f"Bearer {clean_key}"
    if "openrouter.ai" in resolved_base:
        headers["HTTP-Referer"] = "https://github.com/TechFernandesLTDA"
        headers["X-Title"] = "TechFernandes Minecraft AI Guild Portal"

    credits_usd: float | None = None
    if "openrouter.ai" in resolved_base and clean_key:
        try:
            creq = urllib.request.Request(
                "https://openrouter.ai/api/v1/credits",
                headers={"Authorization": f"Bearer {clean_key}", "Accept": "application/json"},
            )
            with urllib.request.urlopen(creq, timeout=6) as cresp:  # noqa: S310
                cdata = (json.loads(cresp.read().decode("utf-8")) or {}).get("data") or {}
            if "total_credits" in cdata:
                credits_usd = round(
                    float(cdata.get("total_credits", 0.0)) - float(cdata.get("total_usage", 0.0)),
                    4,
                )
        except Exception:  # noqa: BLE001
            pass

    body = json.dumps(
        {
            "model": model_id,
            "messages": [
                {
                    "role": "user",
                    "content": "Responda em 1 frase curtíssima em português: pronto para o Minecraft!",
                }
            ],
            "max_tokens": 40,
        }
    ).encode("utf-8")

    t0 = time.monotonic()
    try:
        req = urllib.request.Request(
            f"{resolved_base}/chat/completions",
            data=body,
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        latency_ms = int((time.monotonic() - t0) * 1000)
        choices = data.get("choices") or []
        reply = ""
        if choices:
            reply = str((choices[0].get("message") or {}).get("content") or "").strip()
        return {
            "ok": True,
            "latency_ms": latency_ms,
            "model": data.get("model") or model_id,
            "reply": reply[:160] or "Conexão validada com sucesso!",
            "credits_usd": credits_usd,
        }
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="replace")[:260]
        except Exception:  # noqa: BLE001
            pass
        hint = ""
        if exc.code == 401:
            hint = "Chave inválida ou expirada. Verifique a API Key colada."
        elif exc.code == 402:
            hint = "Saldo insuficiente para modelo pago — selecione um modelo GRÁTIS (:free) como NVIDIA Nemotron!"
        elif exc.code == 429:
            hint = "Chave válida! O modelo gratuito está com fila momentânea (o agente fará retry automático)."
            return {
                "ok": True,
                "rate_limited": True,
                "latency_ms": int((time.monotonic() - t0) * 1000),
                "model": model_id,
                "reply": hint,
                "credits_usd": credits_usd,
            }
        return {
            "ok": False,
            "status": exc.code,
            "error": f"HTTP {exc.code}: {hint or detail or exc.reason}",
            "credits_usd": credits_usd,
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "ok": False,
            "error": f"Falha ao conectar em {resolved_base}: {type(exc).__name__}: {exc}",
            "credits_usd": credits_usd,
        }
