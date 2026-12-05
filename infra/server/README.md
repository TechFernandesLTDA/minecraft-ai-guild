# Servidor Minecraft dos experimentos

## Jar

```bash
make server        # baixa e verifica o server.jar vanilla da versão pinada
```

O download vem do manifesto oficial da Mojang e o SHA-1 é conferido antes do
arquivo ser aceito. O jar fica em `infra/server/jars/` (fora do git).

PaperMC foi descartado: a API v2 deles foi descontinuada e o vanilla atende
( RCOn e gamerules são nativos). Se plugins forem necessários depois, basta
trocar `minecraft.flavor` e apontar `minecraft.server_jar`.

## Propriedades relevantes (`server.properties`)

| Chave | Valor | Motivo |
|---|---|---|
| `online-mode` | `false` | bots conectam sem conta Microsoft |
| `enable-rcon` | `true` | leitura do inventário e comandos de controle |
| `difficulty` / `spawn-monsters` | `normal` / `true` | fidelidade ao TCC (havia mortes por mobs) |
| `view-distance` | `6` | menos RAM, mundo cresce mais devagar |
| `level-seed` | seed da execução | mundo determinístico |
| `enable-command-block` | `false` | superfície de ataque desnecessária |

O `eula=true` é gravado automaticamente na primeira subida por
`orchestrator.server`, que é o aceite da EULA da Mojang por quem executa os
experimentos.

## Estrutura de mundo

Cada seed é gerada uma vez e congelada em
`infra/worlds/seeds/<seed>.tar.zst`; cada run extrai o tar para
`infra/server/world/` e começa do mesmo estado. Ver F1 do plano.
