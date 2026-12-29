# Zona Zero: Battle Royale 3D

Jogo Battle Royale 3D completo no navegador (estilo Call of Duty: Warzone), desenvolvido com **Three.js**, **React**, **TypeScript** e **Tailwind CSS**, utilizando geometria, texturas PBR e áudio sintetizado 100% procedurais (zero dependências externas de arquivos estáticos).

---

## Como Executar

```bash
npm install
npm run dev
```

Para gerar o build de produção e verificar tipagem:

```bash
npm run lint
npm run build
```

---

## Jogar Online pela Internet (servidor gratuito)

O jogo está publicado de graça no **Railway** em:

**https://zona-zero-battle-royale-3d-production.up.railway.app**

O repositório já contém o `Dockerfile` que instala, compila e inicia o servidor sozinho (Express + WebSocket na mesma porta). Qualquer `git push` na branch `main` gera um novo deploy automático. Para publicar em outra conta do Railway: entre em [railway.com](https://railway.com) com o GitHub, clique em **New Project → Deploy from GitHub repo**, escolha `zona-zero-battle-royale-3d` e gere um domínio em **Settings → Networking → Generate Domain**.

Como jogar com amigos à distância (plug and play, sem configurar nada):

- Todos abrem o endereço `https://zona-zero-battle-royale-3d-production.up.railway.app` no navegador (PC ou celular), ou abrem o jogo instalado com internet.
- O jogo conecta sozinho ao servidor online e entra na **Sala Pública Online** (ou cria uma se ainda não existir).
- Todos que abrirem o jogo caem na mesma sala e se veem na lista de operadores. Qualquer jogador pode clicar em **INICIAR PARTIDA ONLINE**.
- Quem abrir o jogo no meio de uma partida entra numa sala pública nova e espera os próximos jogadores.
- **Cross-play:** navegador no PC, navegador no celular, APK Android e app de PC entram na mesma sala pública e jogam juntos, em qualquer combinação.

Observações do plano gratuito do Railway: inclui US$ 5 de uso por mês (sem cartão) e até 0,5 GB de RAM; o servidor dorme após 5 a 10 minutos sem tráfego de saída, mas com jogadores conectados via WebSocket ele fica ativo. Instaladores e APKs não vão junto no deploy — publique-os na aba **Releases** do GitHub.

---

## Estrutura de Pastas

```text
src/
├── App.tsx                          # Integração principal do GameEngine com Lobby, HUD e Modais
├── index.css                        # Fontes táticas (Chakra Petch, Plus Jakarta Sans, JetBrains Mono)
├── components/
│   ├── LobbyScreen.tsx              # Lobby, seleção Solo/Duos, dificuldade, personalização e arsenal
│   ├── GameHUD.tsx                  # HUD tático (bússola, vivos, abates, killfeed, placas, munição, mira)
│   ├── MinimapCanvas.tsx            # Renderizador Canvas2D compartilhado para Minimapa e Mapa Tático
│   ├── FullMapModal.tsx             # Mapa completo (tecla M) com marcação de Ping por clique
│   ├── InventoryModal.tsx           # Mochila (tecla Tab) com slots de armas, munições, curas e granadas
│   ├── PauseSettingsModal.tsx       # Pausa e configurações (sensibilidade, FOV, áudio, gráficos)
│   └── MatchEndScreen.tsx           # Tela de Vitória/Eliminação e cálculo de XP/nível
└── game/
    ├── types.ts                     # Tipos e interfaces de todo o motor
    ├── constants.ts                 # 14 armas, 7 POIs, 7 fases da zona de gás, skins, camuflagens e nomes
    ├── GameEngine.ts                # Orquestrador Three.js, loop principal, iluminação, PointerLock e avião C-130
    ├── audio/
    │   └── AudioSystem.ts           # Sintetizador procedural Web Audio API (tiros, passos, recarga, explosões)
    ├── world/
    │   ├── Terrain.ts               # Heightmap multi-bioma, superfície por posição e texturas PBR procedurais
    │   ├── PropsAndModels.ts        # Modelos compostos 3-12 partes (operadores, armas, veículos, C-130, baús)
    │   └── MapBuilder.ts            # Prédios enteráveis multi-andar, rampas, grade espacial e instancing
    └── systems/
        ├── PlayerController.ts      # Movimentação, 1ª/3ª pessoa, queda livre, paraquedas, cura, placas e viewmodel
        ├── WeaponSystem.ts          # Balística com queda, recuo, ADS, hitmarkers, headshots e granadas
        ├── BotSystem.ts             # 99 bots com máquina de estados, percepção visual/auditiva, A* e LOD
        ├── LootSystem.ts            # Itens no chão, baús por raridade, airdrops com paraquedas e caixas de morte
        ├── ZoneSystem.ts            # Zona de gás em 7 fases com dano progressivo e cilindro 3D
        ├── VehicleSystem.ts         # Jipe Tático 4x4 e Quadriciclo com física, alinhamento ao solo e explosão
        └── ProgressionSystem.ts     # XP, níveis, desbloqueios e configurações salvas em localStorage
```

---

## Controles (PC)

| Tecla / Botão | Ação |
| :--- | :--- |
| **W A S D** | Mover / Planar no paraquedas / Dirigir veículo |
| **Shift** | Correr (Sprint) |
| **C** | Agachar / Levantar |
| **Z** | Deitar (Prone) |
| **Espaço** | Pular / Escalar obstáculo baixo / Saltar do avião / Abrir paraquedas |
| **Mouse (Esq. / Dir.)** | Atirar / Mirar (ADS) |
| **R** | Recarregar arma |
| **E** | Pegar loot / Abrir baú ou airdrop / Reanimar parceiro (Duos) |
| **1 / 2 / Scroll** | Trocar entre os 2 slots de armas |
| **G / Q** | Arremessar granada / Alternar tipo (Frag, Fumaça, Flashbang) |
| **4 / 5** | Aplicar Placa de Colete / Usar Kit Médico ou Bandagem |
| **F** | Entrar ou Sair de veículo (atire de dentro normalmente!) |
| **V** | Alternar câmera entre 1ª Pessoa e 3ª Pessoa |
| **Tab / M / P** | Abrir Mochila / Mapa Tático (clique para marcar Ping) / Menu de Pausa |

---

## Como Expandir o Projeto

### 1. Adicionar Novas Armas
Edite `src/game/constants.ts` adicionando uma nova entrada ao objeto `WEAPONS` com `id`, `category`, `ammoType`, `damage`, `rpm`, `bulletSpeed`, `bulletDrop`, `adsZoomFov` e dimensões visuais (`barrelLength`, `bodyLength`). O sistema de loot (`LootSystem.ts`), viewmodel (`PropsAndModels.ts`) e IA dos bots (`BotSystem.ts`) reconhecem novas armas automaticamente.

### 2. Criar Novas Regiões / Prédios no Mapa
- Adicione o novo Ponto de Interesse em `POIS` dentro de `src/game/constants.ts`.
- Esculpa o relevo correspondente na função `groundHeightAt(x, z)` em `src/game/world/Terrain.ts`.
- Adicione novos prédios enteráveis com `buildEnterableBuilding(...)` ou estruturas personalizadas em `src/game/world/MapBuilder.ts`, registrando suas caixas em `world.addCollider(...)`.

### 3\. Trocar Modelos e Sons Procedurais por Assets Reais (`.glb` / `.mp3`)

- **Modelos 3D**: Em `src/game/world/PropsAndModels.ts`, carregue arquivos `.glb` usando `GLTFLoader` (`three/examples/jsm/loaders/GLTFLoader.js`) e retorne o `gltf.scene` dentro de `createOperatorModel`, `createWeaponMesh` ou `createVehicleModel` mantendo o pivô na base (`y = 0`).
- **Áudio**: Em `src/game/audio/AudioSystem.ts`, pré-carregue arquivos `.mp3`/`.ogg` via `AudioContext.decodeAudioData` no método `init()` e dispare `AudioBufferSourceNode` dentro de `playGunshot`, `playFootstep` e `playExplosion.`
