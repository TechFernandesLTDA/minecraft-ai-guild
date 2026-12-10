# Minecraft AI Guild — Portal Interativo (1 a 5 Agentes) & Harness Experimental

Jogue e colabore em tempo real no **Minecraft Java Edition (Windows & macOS)** com **1 até 5 agentes autônomos de IA**, configurando pelo **Portal Interativo** a responsabilidade de cada agente e utilizando modelos **100% Gratuitos** (como **NVIDIA Nemotron `:free`** no OpenRouter) ou modelos **Flash** ultrarrápidos (como **DeepSeek V4.1 Flash**, **Google Gemini Flash** e **Qwen Flash**).

Este repositório reúne (construído a partir e em homenagem ao **Trabalho de Conclusão de Curso de [Oswaldo Beltrani Neto — UTFPR, 2026](tcc/TCC2__Oswaldo_Beltrani_Neto_8.pdf)**):
1. **Portal Interativo Multiplataforma (Windows & macOS)** — interface Web local + assistente de terminal (`--cli`) que configura sua chave de API, baixa automaticamente o `server.jar` oficial da Mojang, o runtime Java portátil (se necessário) e o motor MindCraft, sobe o servidor, mostra exatamente **como conectar** e abre um **chat bidirecional ao vivo** com seus agentes;
2. **Motor Cooperativo da Guilda** — navegação adaptativa 3D com memória espacial, GOAP/IAUS, guarda anti-pilares/anti-copas flutuantes, organização de Baús Duplos de 54 slots e diretriz noturna de sono em camas individuais;
3. **Harness Experimental Reprodutível (TCC2)** — suíte científica de avaliação de LLMs em 30 seeds congeladas com dupla verificação via RCON e geração de relatórios estatísticos.

---

## 🎓 Créditos, Autores & Documento Integral do TCC (Obra Base)

Este projeto nasceu como reprodução científica, auditoria e extensão direta do Trabalho de Conclusão de Curso de **Oswaldo Beltrani Neto**, a quem atribuímos integralmente os créditos pelo desenho experimental original das tarefas cognitivas e pela pesquisa pioneira na UTFPR, expandido por **Renan Fernandes** na **Tech Fernandes** para servidores headless, auditoria dupla via RCON, Guilda Cooperativa de 5 Agentes e Portal Multiplataforma Open-Source:

- 📄 **Documento completo do TCC para leitura e download (PDF no repositório):** [**`tcc/TCC2__Oswaldo_Beltrani_Neto_8.pdf`**](tcc/TCC2__Oswaldo_Beltrani_Neto_8.pdf)
- 👨‍🎓 **Autor do TCC Base:** **Oswaldo Beltrani Neto** — [LinkedIn: `linkedin.com/in/oswaldo-beltrani-neto-1238a3233`](https://www.linkedin.com/in/oswaldo-beltrani-neto-1238a3233/)
- 👨‍💻 **Engenharia Headless, Guilda Cooperativa & Portal Open-Source:** **Renan Fernandes (Tech Fernandes)** — [LinkedIn: `linkedin.com/in/renanlfernandes`](https://www.linkedin.com/in/renanlfernandes/) · [Artigo completo no Blog Tech Fernandes](https://techfernandes.com.br/blog/2026-12-10-agentes-ia-minecraft-do-tcc-ao-portal-open-source.html)
- **Título da Monografia:** *Investigação das Capacidades Cognitivas de Large Language Models em Mundos Virtuais Dinâmicos* (*Investigation of the Cognitive Capabilities of Large Language Models in Dynamic Virtual Worlds*)
- **Orientador:** Prof. Dr. Jorge Aikes Junior
- **Banca Avaliadora:** Prof. Dr. Ricardo Sobjak e Prof. Me. Jandrei Sartori Spancerski
- **Instituição:** Universidade Tecnológica Federal do Paraná (**UTFPR** — Campus Medianeira, Bacharelado em Ciência da Computação, 2026)
- **Licença da obra original:** Creative Commons Atribuição-NãoComercial-CompartilhaIgual 4.0 Internacional (**CC BY-NC-SA 4.0**)

---

## 🚀 Início Rápido (Clone & Rode no Windows ou macOS)

### Pré-requisitos mínimos
- **Git** ([git-scm.com](https://git-scm.com/))
- **Python 3.10+** ([python.org](https://www.python.org/downloads/) — no Windows, marque **"Add Python to PATH"**)
- **Node.js 20 LTS** ([nodejs.org](https://nodejs.org/) — ou `winget install OpenJS.NodeJS.LTS` no Windows / `brew install node@20` no macOS)
- *(Java não precisa ser instalado manualmente! Caso você não tenha Java 21/25, o próprio Portal baixa o JRE portátil Eclipse Adoptium Temurin automaticamente em `infra/runtime/java/`.)*

### 1. Clonar o repositório

```bash
git clone https://github.com/TechFernandesLTDA/minecraft-ai-guild.git
cd minecraft-ai-guild
```

### 2. Abrir o Portal Interativo

#### No Windows (duplo-clique, CMD ou PowerShell)
```bat
start.bat
```
*(Ou no PowerShell: `.\start.ps1`)*

#### No macOS ou Linux
```bash
./start.sh
```
*(Ou `make portal`)*

#### Prefere tudo direto no Terminal / SSH (sem navegador)?
```bash
# macOS / Linux:
./start.sh --cli

# Windows:
start.bat --cli
```

---

## 🧠 Provedores e Modelos Recomendados (Grátis & Flash)

No **Passo 1** do Portal você escolhe o provedor, cola sua API Key (salva **apenas na sua máquina** em `.secrets/portal_config.json`, ignorada pelo Git) e clica em **"⚡ Testar Chave & Modelo Agora"**:

| Provedor | Onde criar a chave | Modelos Recomendados no Portal |
|---|---|---|
| **OpenRouter (Recomendado)** | [openrouter.ai/keys](https://openrouter.ai/keys) | **100% GRÁTIS (`US$ 0,00`):**<br>• `nvidia/nemotron-3.5-lightning:free` *(1M ctx, super rápido)*<br>• `nvidia/nemotron-3-ultra-550b-a55b:free` *(MoE 550B grátis)*<br>• `nvidia/nemotron-3.5-super-vl:free`<br>• `google/gemma-4-31b-it:free` *(ótimo fallback anti-fila)*<br><br>**FLASH (Ultra-rápidos & baixíssimo custo):**<br>• `deepseek/deepseek-v4.1-flash` *(campeão custo-benefício para 5 agentes)*<br>• `google/gemini-3.5-flash-lite` e `google/gemini-3.5-flash`<br>• `qwen/qwen3.6-flash` e `minimax/minimax-m3.1-flash` |
| **Google Gemini (AI Studio)** | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | • `gemini-2.5-flash` *(elegível à camada gratuita do AI Studio)*<br>• `gemini-2.5-flash-lite` *(alta cota RPM para múltiplos bots)* |
| **NVIDIA NIM Direto** | [build.nvidia.com](https://build.nvidia.com/explore/discover) | • `nvidia/llama-3.3-nemotron-super-49b-v1`<br>• `nvidia/llama-3.1-nemotron-nano-8b-v1` |
| **DeepSeek / OpenAI / Local** | DeepSeek, OpenAI ou [Ollama](https://ollama.com) | • `deepseek-chat`, `gpt-4.1-mini`, `qwen2.5:14b` *(100% offline)* |

> **Resiliência automática para modelos gratuitos (`:free`):** o adaptador em `infra/mindcraft/overrides/src/models/openrouter.js` aplica backoff exponencial automático com jitter em respostas HTTP `429` e alterna transparentemente para o **Modelo de Fallback** caso configurado no Portal.

---

## 🤖 Configurando de 1 até 5 Agentes e Suas Responsabilidades

No **Passo 2** do Portal você escolhe **quantos agentes deseja (`1`, `2`, `3`, `4` ou `5`)** e define o nome, o papel e a missão livre de cada um:

- **🧭 Pioneiro Completo** *(ideal para 1 agente solo)* — coleta madeira, minera ferro, cria ferramentas, caça/planta comida, constrói abrigo e dorme à noite;
- **🏡 Arquiteto, Construtor & Paisagista** *(padrão: `Antigravity`)* — constrói e organiza a casa espaçosa, colhe árvores inteiras sem deixar folhas voando e limpa pilares `1x1` do terreno;
- **⛏️ Mestre Minerador & Ferreiro** *(padrão: `Atlas`)* — abre minas em escadaria segura atrás de carvão/ferro/diamante e forja picaretas, espadas, escudos e armaduras para toda a equipe;
- **🌾 Agrônoma, Jardineira & Chef** *(padrão: `Flora`)* — cultiva hortas irrigadas, faz pães, assa carnes e abastece o baú de alimentos;
- **🛡️ Guarda-Florestal, Sentinela & Explorador** *(padrão: `Orion`)* — patrulha e ilumina o perímetro contra monstros e coleta areia, argila e recursos externos;
- **📦 Quartermaster de Baús, Camas & Artesã** *(padrão: `Iris`)* — garante camas individuais para todos dormirem à noite e organiza os Baús Duplos por categoria;
- **🤝 Escolta & Parceiro Direto do Jogador** — acompanha você nas expedições, protege contra mobs e entrega itens pedidos;
- **✨ Responsabilidade 100% Personalizada** — você escreve livremente o que aquele agente fará!

---

## 🎮 Como Conectar no Minecraft e Conversar com os Agentes

Assim que você clicar em **"🚀 Subir Servidor + Conectar Agentes"**, a aba **Ao Vivo** exibirá os dados exatos da sua sessão:

1. Abra o **Minecraft Java Edition** na versão escolhida no Portal (`26.3` por padrão, ou `1.21.4`) usando o **mesmo Nick** informado no Portal (ele recebe `OP` automaticamente);
2. Vá em **Multiplayer (Multijogador) → Direct Connection (Conexão Direta)**;
3. No mesmo computador, conecte em: **`localhost:25555`** *(ou no IP da sua rede Wi-Fi/LAN mostrado no Portal para jogar de outro PC da casa)*;
4. Converse e dê ordens em Português **tanto dentro do jogo (tecla `T`) quanto pelo Chat Interativo do Portal**:
   - Falando com um agente específico: `Atlas, minere 12 ferros e faça uma picareta pra mim!`
   - Falando com todo o time: `Galera, construam camas para todo mundo e vamos dormir!`
5. Para encerrar sem perder nada, clique em **"⏹ Salvar & Encerrar"** no Portal (executa `save-all flush` + `stop` via RCON).

---

## 🔬 Modo Científico — Harness Experimental (Reprodução & Extensão TCC2)

Além do Portal Interativo, o repositório preserva integralmente o protocolo experimental congelado (`infra/config/experiment.yaml`) para avaliação comparativa de LLMs em 3 tarefas de crafting × 30 seeds controladas:

```bash
make setup        # venv 3.11, MindCraft pinado + Node 20, painel, seeds
make server       # server.jar da versão do experimento (SHA-1 verificado)
make doctor       # checa toolchain, chave, disco, jar e painel
make test         # executa toda a suíte de testes automatizados

make pilot        # 12 runs (4 modelos × 3 tarefas × seed 1), 600 s
make run-all      # grade principal (360 runs, 2 em paralelo)
make report       # CSV/XLSX + figuras + tabelas LaTeX
```

### Estrutura do Repositório

| Caminho | Papel |
|---|---|
| `start.bat` / `start.ps1` / `start.sh` | Inicializadores rápidos do Portal no Windows, PowerShell e macOS/Linux |
| `orchestrator/portal.py` & `portal_ui.html` | Portal Interativo Web + Assistente CLI e chat ao vivo |
| `orchestrator/guild_session.py` | Gerador dinâmico de 1 a 5 agentes, ciclo de vida do servidor e RCON |
| `orchestrator/model_catalog.py` | Catálogo/validador OpenRouter, Gemini, NVIDIA Nemotron Free e Flash |
| `orchestrator/toolchain.py` | Descoberta/download multiplataforma de Java, Node, MindCraft, Jars e processos |
| `infra/mindcraft/overrides/` | Motor cooperativo, navegação adaptativa 3D, GOAP/IAUS e skills especialistas |
| `orchestrator/runner.py` & `matrix.py` | Execução determinística das runs científicas → `metrics.json` + `results.csv` |
| `profiles/` & `tasks/` | Perfis congelados do benchmark (`profiles/*.json`), Guilda (`profiles/guild/`) e tarefas |
| `tcc/TCC2__Oswaldo_Beltrani_Neto_8.pdf` | Monografia original integral de **Oswaldo Beltrani Neto** (UTFPR Medianeira, 2026) |
| `blog/` | Diário técnico e análises do projeto (`blog/diario.md`) |

---

## 🔒 Segurança e Privacidade

- **Nenhuma chave de API é versionada**: `.env`, `.secrets/`, mundos salvos (`runs/`), binários (`infra/runtime/`, `infra/server/jars/`) e `node_modules` são ignorados pelo `.gitignore`.
- O servidor escuta apenas na sua máquina/rede local (`localhost` / LAN).
