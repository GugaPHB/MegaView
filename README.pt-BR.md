<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="MegaView" />
  <h1>MegaView</h1>
  <p><strong>Visualizador desktop leve e nativo para texturas 2D (RGBA / ORM) e modelos 3D PBR com topologia nativa em quads e inspeção UV.</strong></p>

  <p><a href="README.md">English</a> · <strong>Português (BR)</strong></p>

  <p>
    <a href="https://github.com/GugaPHB/MegaView/releases/latest">
      <img src="https://img.shields.io/github/v/release/GugaPHB/MegaView?include_prereleases&style=flat-square&color=38BDF8&label=Download" alt="Release" />
    </a>
    <img src="https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Rust-Backend-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/Three.js-WebGL2-white?style=flat-square&logo=threedotjs&logoColor=black" alt="Three.js & WebGL2" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-10B981?style=flat-square" alt="MIT License" />
    </a>
  </p>
</div>

---

## Sobre o Projeto

O **MegaView** nasceu para resolver uma necessidade prática de artistas 3D, *technical artists* e desenvolvedores de jogos: **abrir instantaneamente tanto texturas 2D quanto assets 3D em um único aplicativo leve**, sem precisar inicializar suítes pesadas (como Blender, Unreal Engine ou Substance Painter) só para conferir canais empacotados, normais, UVs ou fazer ajustes rápidos.

Ao abrir qualquer imagem suportada, o MegaView entra no modo **2D RGBA & Quick Edit**; ao abrir um modelo 3D, alterna automaticamente para o visualizador **3D PBR + UV**. A posição, o tamanho e o estado maximizado da janela são salvos automaticamente entre sessões.

---

## Download (Windows & Linux)

Baixe os instaladores prontos na página de [**Releases do GitHub**](https://github.com/GugaPHB/MegaView/releases/latest):

| Plataforma | Arquivo | Observações |
| :--- | :--- | :--- |
| **Windows (64-bit)** | `MegaView_x.x.x_x64-setup.exe` | Instalador NSIS (inclui associação de arquivos no Explorer e *"Abrir com..."*) |
| **Linux (Portátil)** | `.AppImage` | Execute diretamente após marcar `chmod +x` |
| **Linux (Debian / Ubuntu)** | `.deb` | Instale via `sudo apt install ./MegaView_*.deb` |

---

## Capturas de Tela

<table>
  <tr>
    <td width="50%">
      <strong>Visualizador 2D · Canais RGBA &amp; Presets ORM</strong><br />
      <img src="docs/screenshots/2d-rgba-channels.png" alt="MegaView 2D RGBA & ORM" />
    </td>
    <td width="50%">
      <strong>Edição Rápida 2D · Crop Interativo por Handles</strong><br />
      <img src="docs/screenshots/2d-crop-edit.png" alt="MegaView 2D Crop Handles" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Visualizador 3D · Full PBR com Unreal ORM Automático</strong><br />
      <img src="docs/screenshots/3d-pbr-orm.png" alt="MegaView 3D PBR ORM" />
    </td>
    <td width="50%">
      <strong>Wireframe com Topologia Nativa em Quads (Sem Triangulação)</strong><br />
      <img src="docs/screenshots/3d-quad-wireframe.png" alt="MegaView Quad Wireframe" />
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>Vista Dupla Sincronizada · 3D Viewport + Mapa UV WebGL2 com Seletor de Mapas &amp; Borda Branca</strong><br />
      <img src="docs/screenshots/3d-split-uv.png" alt="MegaView Split 3D + UV" width="85%" />
    </td>
  </tr>
</table>

---

## Principais Funcionalidades

### 2D — Visualizador de Texturas & Editor Rápido
- **Separação Instantânea RGBA**: ative, desative ou isole canais individuais (`R`, `G`, `B`, `A`) com pré-visualização ao vivo em *Color* ou *Grayscale*.
- **Presets de Channel-Packing**: interpreta automaticamente ou sob demanda formatos de engines (`Standard RGBA`, `Unreal ORM`, `ARM`, `RMA`, `MRAO`, `Unity Mask`), rotulando o significado de cada canal.
- **Inspeção Técnica**: `Modo Alpha` (`Straight`, `Premult`, `Ignorar`), fundo (`Grade`, `Preto`, `Cinza`, `Branco`), `Pixel Grid` adaptativo (`1px` em zoom alto), `Tile 2×2` para testar texturas seamless, inversão `Normal Green (DX ↔ GL)`, exposição HDR, leitura exata RGBA/Hex sob o cursor e **Menu de Contexto no Botão Direito** para copiar direto a cor do pixel (`HEX`, `RGB/RGBA`, `HSV`, `HSL` ou parâmetros completos `RGBA+XY+Linear`), enviar para o conta-gotas do pincel, copiar PNG ou salvar/ajustar (mantendo Pan nos botões esquerdo/meio).
- **Edição Leve Integrada**: recorte (**Crop**) com redimensionamento livre ou travado (`1:1`, `16:9`) pelos 8 *handles* nos cantos e bordas, além de pincel, borracha, linha, seta, retângulo, círculo, texto, rotação/espelhamento, *resize*, histórico `Undo/Redo`, proteção contra perda de dados ao fechar/trocar com alterações não salvas (salvar atual ou salvar cópia) e exportação direta (`PNG`, `TGA`, `WebP`, `JPEG`, `BMP`).

### 3D — Visualizador PBR, Topologia Nativa & Editor UV
- **Shader PBR Completo + GPU Swizzle**: suporte nativo a texturas empacotadas da **Unreal Engine (`ORM` — Occlusion, Roughness, Metalness)**, `ARM`, `RMA`, `MRAO`, `glTF Metallic-Roughness` e `Unity Mask Map`, além de detecção automática de *Normal Maps* **DirectX vs OpenGL**.
- **Descoberta Automática e Slot Manual**: localiza texturas na mesma pasta, subpastas (`Textures/`, `*.fbm/`) e pastas irmãs (`../Textures/`, `../Maps/`, `../Materials/`). Clique diretamente no slot para adicionar, trocar, remover ou abrir a textura na aba **2D**.
- **Wireframe com Topologia Real e Texturas (Estático e com Rig)**: em `.obj` e `.fbx`, faces em *quads* ou *n-gons* são exibidas sem as diagonais artificiais da triangulação — tanto no viewport 3D quanto no Mapa UV. O wireframe sobrepõe diretamente as texturas PBR completas (inclusive em malhas com rig `SkinnedMesh`), mantendo `Wireframe Only` apenas como opção.
- **Visualizador de Skeleton / Rig e Player de Animações**: detecta automaticamente ossos e clipes em arquivos `.glb`/`.gltf`/`.fbx`/`.dae`. Permite **Ocultar / Mostrar Rig / Isolar Rig**, voltar para **Bind Pose (T-Pose)**, selecionar entre múltiplas animações, **Play / Pause**, *scrubber* da linha do tempo, controle de velocidade (`0.25×`–`2×`) e loop (mantendo **0% GPU idle** quando pausado).
- **Modos de Renderização & Inspeção**: `Full PBR`, `Unlit`, `Clay`, `X-Ray` translúcido com as texturas, `Wireframe` sobreposto ou `Wireframe Only`, canais isolados na barra de cima (`Normal`, `Roughness`, `Metalness`, `AO`, `UV Checker`, `Emissive`, `Opacity`; teclas `1` a `8`), iluminação ambiente (`Neutral` por padrão, `Studio`, `Outdoor`, `Rim`), sombras suaves do sol e oclusão real do céu, menos serrilhado com a câmera parada e controle de azimute/elevação do sol.
- **Vista Dupla `3D | UV` em GPU**: renderização WebGL2 de alta velocidade com suporte a `UV0`/`UV1`, seletor interativo de mapas PBR no fundo da UV (`Albedo`, `Normal`, `ORM`, canais individuais `R/G/B`, `Checker`, `Grade`) e seleção sincronizada de ilhas UV com preenchimento amarelo e **borda externa branca nítida**.

### Vídeo — Player & Legendas (Windows)
- **Reprodução acelerada por GPU**: motor `libmpv` — `MKV`, `MP4`, `MOV`, HEVC 10-bit, AV1, áudio AC3/DTS, várias faixas de áudio e capítulos. O motor só é carregado ao abrir um vídeo.
- **Legendas**: `SRT`, `ASS`/`SSA`, `VTT` — escolhidas no disco, **arrastadas para o vídeo**, detectadas na mesma pasta ou embutidas. Correção de atraso ao vivo, tamanho e altura; a legenda sobe enquanto os controles estão visíveis.
- **Navegação precisa**: saltos de 1 / 5 / 30 s, quadro a quadro, velocidade de `0,25×` a `4×`, loop A-B, retomada de onde parou e volume até **200%** com limitador.
- **Tela limpa**: controles e cursor somem após 2 s; `?` abre um guia compacto de atalhos. Capture qualquer quadro em PNG e abra direto no editor **2D**.

### Integração Desktop
- **Persistência da Janela**: lembra automaticamente posição, dimensões e modo maximizado entre sessões.
- **Instância Única via CLI e Associação no Windows**: reutiliza a janela ativa ao abrir novos arquivos e registra extensões no Windows.

---

## Formatos Suportados

| Categoria | Extensões |
| :--- | :--- |
| **Imagens & Texturas 2D** | `PNG`, `JPG` / `JPEG`, `WebP`, `TGA`, `DDS`, `PSD`, `EXR`, `HDR`, `TIF` / `TIFF`, `KTX2`, `QOI`, `BMP`, `GIF`, `ICO` |
| **Modelos 3D** | `GLB`, `GLTF` (Draco, Meshopt, KTX2, SpecGloss), `FBX` (Binário & ASCII), `OBJ` (+ `MTL` estendido com `map_ORM`/`map_Pr`/`map_Pm`), `STL`, `PLY`, `DAE`, `3DS`, `USDZ` |
| **Vídeo (Windows)** | `MKV`, `MP4`, `M4V`, `MOV`, `AVI`, `WebM`, `TS`, `M2TS`, `WMV`, `FLV`, `MPG` / `MPEG` |

---

## Atalhos de Teclado

| Contexto | Atalho | Ação |
| :--- | :--- | :--- |
| **2D** | `1` / `2` / `3` / `4` · `0` | Isolar canal R / G / B / A · Voltar ao Composto |
| **2D** | `R` / `G` / `B` / `A` | Ligar ou desligar canal individual |
| **2D** | `E` | Alternar modo de Edição Rápida |
| **2D** | `Ctrl+S` · `Ctrl+Shift+S` | Salvar · Salvar Como |
| **2D** | `Ctrl+Z` / `Ctrl+Y` · `Ctrl+C` | Desfazer / Refazer · Copiar PNG |
| **2D / 3D** | `F` ou Duplo Clique | Ajustar imagem / Enquadrar modelo na tela |
| **3D** | `1` a `8` · `W` / `X` | Full PBR ou canal isolado · Wireframe / X-Ray |
| **3D** | `Space` · `B` / `Shift+B` | Play/Pause animação · Mostrar/Ocultar ou Isolar Rig |
| **3D** | Botão Esquerdo / Direito / Scroll | Orbitar / Mover (Pan) / Zoom |
| **Vídeo** | `Espaço` · `F` ou Duplo Clique · `?` | Tocar/Pausar · Tela cheia · Guia de atalhos |
| **Vídeo** | `←` / `→` (`Shift` / `Ctrl`) · `,` / `.` | Avançar/voltar 5 s (1 s / 30 s) · Quadro a quadro |
| **Vídeo** | `↑` / `↓` ou Scroll · `M` · `[` / `]` | Volume (até 200%) · Silenciar · Velocidade |
| **Vídeo** | `G` / `H` (`Shift`) · `L` · `S` | Atraso da legenda ±50 ms (±500 ms) · Loop A-B · Capturar quadro |
| **Vídeo** | `PgUp` / `PgDn` | Vídeo anterior / próximo da pasta |
| **2D / 3D** | `←` / `→` | Navegar para o arquivo anterior / próximo da pasta |

---

## Arquitetura & Desenvolvimento Local

- **Backend & Decodificação (`src-tauri/`)**: Tauri v2 + Rust com protocolo customizado `megaview://` (`/raw` e `/decode`), decodificação de formatos avançados (`TGA`, `DDS`, `PSD`, `EXR`, `HDR`, `TIFF`), persistência do estado da janela, leitura recursiva de pastas de texturas e exportação de imagens editadas.
- **Engine 2D (`src/engine2d/`)**: WebGL2 *shader pipeline* com leitura exata RGBA8/RGBA32F, *swizzle* de canais, *pixel grid* e canvas offscreen para edição não-destrutiva.
- **Engine 3D (`src/engine3d/`)**: Three.js customizado com hooks GLSL em `onBeforeCompile` e visualizador UV WebGL2.
- **Módulo de Vídeo (`src/modules/video/` + `src-tauri/src/video/`)**: ligação direta com a `libmpv`, desenhando numa janela nativa por baixo da WebView transparente. Isolado: os visualizadores se registram em `src/lib/viewerRegistry.ts`.

### Pré-requisitos para Build Local
- **Node.js 20+** e **npm**
- **Rust (stable)** via `rustup`
- No Linux (Ubuntu/Debian): `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libgtk-3-dev libssl-dev`

### Comandos

```bash
# 1. Instalar dependências do frontend
npm install

# 2. (Opcional) Gerar assets de teste 2D e 3D locais em test-assets/
node scripts/generate-test-assets.mjs

# 3. Executar em modo desenvolvimento (Frontend + Rust/Tauri)
npm run tauri dev

# 4. Verificar TypeScript + Build de produção web
npm run build

# 5. Executar testes unitários do backend Rust
cd src-tauri && cargo test

# 6. Testes de ponta a ponta do vídeo no app compilado (Windows; requer ffmpeg e python)
node scripts/e2e/video.mjs src-tauri/target/release/megaview.exe <pasta-de-saida>

# 7. Gerar instalador nativo para o sistema atual (.exe no Windows / .deb e .AppImage no Linux)
npx tauri build
```

---

<div align="center">
  <sub>Distribuído sob licença <a href="LICENSE">MIT</a>. A versão Windows inclui a <a href="https://mpv.io">libmpv</a> (LGPL-2.1-or-later).</sub>
</div>
