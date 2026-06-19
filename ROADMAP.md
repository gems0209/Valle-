# Roadmap — Spiaggia di Valle

> North star: l'esplorazione intensa e curata di **Messenger by Abeto**, ma con
> **anima siciliana** — Valle (Patti, ME) presa "dal vero" (rif. foto Google
> Maps), estetica **Ghibli ma non copiata**: pittorica, calda, viva. Palette da
> **ceramica siciliana** (Caltagirone, teste di moro): blu cobalto, ocra/giallo,
> verde, terracotta, bianco. Mezzogiorno, sole allo zenit.

Legenda: ✅ fatto · 🔜 prossimo · ⏳ pianificato

---

## Fase 0 — Quick wins ✅ (sessione 2026-06-19)
- ✅ **Rimossa la landing page**: si entra dritti nella scena, nessuna scritta.
  L'audio parte al primo input (tasto o click), per via dell'autoplay policy.
- ✅ **Sole allo zenit / mezzogiorno**: cielo azzurro brillante, luce quasi
  verticale, ombre corte, mare turchese più vivido, grade meno "tramonto".

## Asset reali + NPC + ferrovia ✅ (sessione 2026-06-19 bis)
- ✅ **Case rimosse** (richiesta utente).
- ✅ **Ferrovia costiera** (`Environment.buildRailway`, z=30): massicciata +
  traversine + rotaie metalliche lucide (riflettono l'IBL).
- ✅ **`FaunaSystem.ts`** con **asset GLTF reali CC0** (`public/models/`):
  volpi animate (Khronos Fox, Survey/Walk/Run, skinned) che vagano sul
  retro-spiaggia + uccelli morph-animati (three.js Stork/Flamingo/Parrot) che
  volteggiano. Pipeline `GLTFLoader` + `SkeletonUtils.clone` + `AnimationMixer`
  provata e verificata (5 volpi + 9 uccelli).
- 🔜 **PROSSIMO**: sostituire il **personaggio** con `CesiumMan.glb` (già
  scaricato) — umano riggato al posto della capsule; riconciliare con gli stati
  swim/float/run (anim walk con timeScale ∝ velocità + rotazioni di posa).
- ⏳ Poi: più specie (gabbiani veri, gatti/capre), texture PBR, HDRI.

## Direzione artistica "gioco vero" (cartoon stilizzato) 🟡 — IN CORSO
Decisa con l'utente (pass completa; luce = mezzogiorno MORBIDO, non golden hour).
La reference (Messenger) è **cartoon con outline + cel shading**, non fotoreale.
- ✅ **Outline post-process** (`main.ts`): prepass normali+profondità → edge
  detection → contorni su tutta la scena. Verificato: personaggio/rocce/alberi/
  volpe puliti = grande salto verso il look "gioco".
- ✅ **Mezzogiorno morbido**: sole 2.0 + ambient su (hemi 0.45 / env 0.4),
  sole a 18° dalla verticale, fog 0.003.
- ✅ Ferrovia spostata al **piede della montagna** (z=66).
- 🔜 **Materiali toon/cel** (gradient map a bande) su terreno/flora/props/fauna.
  ⚠️ `MeshToonMaterial` non usa envMap → alzare ambient per non avere ombre nere.
- 🔜 **Redesign erba/props** stilizzati: l'erba a fili sottili fa outline rumorosi
  (anello debole). Ciuffi/billboard più spessi e curati.
- 🔜 **Swap personaggio → `CesiumMan.glb`** (già scaricato): umano riggato al posto
  della capsule. Riconciliare con stati swim/float/run.
- 🔜 **Densità + composizione + palette coesa** (landmark, raggruppamenti).
- Stima onesta: ~75-85% del feeling Messenger; l'ultimo 15-25% = asset disegnati.

## Fase 1 — Terreno dinamico: mare → spiaggia → montagna 🟡 (base fatta)
Obiettivo: salite e discese vere, profilo costiero di Valle.
- ✅ FATTO: `baseProfile` rifatto — fondale −6.5 m → battigia → spiaggia → dune →
  **montagna ~45 m** (ridge noise per altitudine); `colorAt` con macchia/roccia/
  picchi; vegetazione e case adeguate ai pendii. Verificato nel browser.
- ⏳ Rifinitura: **promontorio/scogliera** laterale, mesh montagna più fitta (ora
  ~1.9 m/quad → picchi un po' low-poly), terrazzamenti.
- Ridisegnare `Environment.baseProfile` + noise: **fondale** (relief per le
  immersioni) → battigia → spiaggia → dune → **colline/montagna** dietro (Patti
  è incassata tra promontori e rilievi). Aggiungere **promontorio/scogliera** su
  un lato della baia, terrazzamenti.
- Ridged multifractal noise per i rilievi montani; pendenze percorribili.
- Dipendenze: la **heightmap dell'acqua** (`WaterSystem.buildHeightMap`) si
  rigenera da `getHeightAt` → ok automaticamente. La camera/collisione usa già
  `getHeightAt`. Valutare clamp camera sui pendii ripidi.
- Rif. geografico Valle: baia/insenatura, sabbia chiara, mare turchese basso,
  case basse chiare sul costone, macchia mediterranea sui pendii.

## Fase 2 — Personaggio e movimento più umani 🟡 (nuoto + corsa fatti)
- ✅ FATTO **Cammino → corsa**: `runFactor` in `PlayerController` (parte dopo
  ~1.5 s di movimento, 3.6→6.6 m/s, lieve inclinazione). TODO: animazione di corsa
  dedicata + camera che arretra/allarga FOV con la corsa.
- ✅ FATTO **In acqua si nuota, non si cammina**: `config.wadeDepth` 1.15→0.5 +
  clamp Y anti-affondamento nello swim. (Bracciata già presente.)
- ⏳ **Apnea / immersione**: tasto per tuffarsi sotto la superficie (vedi Fase 3).
- ⏳ Personaggio più realistico (proporzioni, rig GLTF da Blender).
- **Apnea / immersione**: tasto (Shift/Space) per **tuffarsi sott'acqua**; la
  camera scende sotto la superficie; risalita; (opz. barra ossigeno).
- Personaggio: proporzioni più naturali, motion secondario (testa, peso),
  eventualmente rig skinnato GLTF da Blender (ora è procedurale a pivot).

## Fase 3 — Mondo sottomarino (il fondale + fauna) ⏳
- **Fondale (seabed)**: relief, rocce, **praterie di Posidonia** (seagrass che
  ondeggia con shader vento-sott'acqua), increspature di sabbia, ricci, stelle
  marine, anemoni.
- **Pesci che nuotano col giocatore**: banchi con **boids/flocking** che seguono
  e accompagnano il sub (saraghi, occhiate, salpe…); magari una tartaruga.
- **Rendering subacqueo**: fog blu-verde per profondità, **caustiche** animate sul
  fondale, **god rays** dalla superficie, particelle in sospensione, superficie
  vista da sotto, **bolle** durante l'apnea. Audio già si ovatta sott'acqua.

## Fase 4 — Flora & fauna di superficie (mediterranea, "il più realistico") ⏳
- **Flora**: oltre ad agave + fichi d'India → **ulivi**, **pini marittimi/d'Aleppo**,
  **oleandri** (fiori rosa/bianchi), **ginestra** (giallo), **finocchietto**,
  lentisco, rosmarino, **giglio di mare** sulle dune, fiori selvatici. Più specie,
  più dense, raggruppate per fascia (piante di duna vicino al mare, pini/ulivi sui
  pendii). Modelli low-poly migliori (foglie a cluster, tronchi).
- **Fauna**: **gabbiani** in volo (path circolari), passeri, **lucertole** sulle
  rocce (scatti), **farfalle**, magari un gatto. Creature low-poly animate con
  micro-comportamenti.

## Fase 5 — Direzione artistica siciliana / ceramica / Ghibli ⏳
- **Palette ceramica** (teste di moro / maiolica Caltagirone): blu cobalto, ocra,
  verde ramina, terracotta, bianco. Applicare a: case (**tetti in coppi**, accenti
  maiolica blu/giallo), props.
- **Teste di moro**: vasi-testa in ceramica con piante (icona siciliana) su muretti
  e terrazze — danno "anima".
- **Look Ghibli**: morbido, pittorico, gradienti gentili, dettaglio "vissuto", NON
  copiato. Affinare color grade, luce, materiali.
- Pull di riferimenti visivi da Google Maps/Street View di Valle (Patti):
  architettura, colore roccia/sabbia, tonalità del mare.

## Realismo — pass fatta 🟡
- ✅ **IBL**: PMREM del cielo → `scene.environment` (tutti i PBR riflettono il
  cielo); cube del cielo per l'acqua. Esposizione/luci ribilanciate (0.5 / env 0.3
  / sole 2.6 / hemi 0.25) — l'IBL del mezzogiorno tendeva a bruciare tutto.
- ✅ **Acqua riflettente**: riflesso reale del cielo (cube), micro-normali animate
  a 2 strati, fresnel di Schlick, glint del sole, profondità+schiuma.
- ✅ Grade più vivido (+saturazione), foschia ridotta, erba più fitta (24k).
- ⏳ **Tetto del procedurale**: per il foto-realismo VERO servono asset reali —
  **character GLTF riggato** (ora capsule low-poly = elemento più "giocattolo"),
  **texture PBR** (sabbia/roccia/corteccia), **HDRI**, alberi veri. Questi danno il
  salto più grande e si agganciano ai seam già pronti (vedi README/Blender).

## Fase 6 — Intensità esplorazione & polish (livello Messenger) ⏳
- Mondo più ricco e "pieno", cose da scoprire lungo il percorso, transizioni
  fluide mare↔terra↔sott'acqua.
- **Performance**: con mondo più grande servono LOD, culling, instancing
  aggressivo, eventualmente chunking del terreno. Budget: 60 FPS desktop.
- Audio: aggiungere un layer musicale/drone tenue opzionale; più varietà fauna.
- Camera: rifinire ancora il feeling cinematografico (lead, easing, shake minimo).

---

## Note tecniche / trappole già viste (NON ripetere)
- **`SSAOPass` di three → schermo NERO** con questa scala (AO≈0 ovunque). Usare
  AO bakata nel terreno (già fatto) o GTAO ben tarato. Non reintrodurre SSAO senza
  tuning verificato.
- **ShaderMaterial custom con `fog:true`** DEVE dichiarare gli uniform fog
  (`fogColor`/`fogDensity`/`fogNear`/`fogFar`) a mano, altrimenti il renderer va in
  eccezione a ogni frame → nero (vedi `WaterSystem`).
- **Profondità acqua** via heightmap bakata (`WaterSystem.buildHeightMap`): se il
  terreno cambia (Fase 1) si rigenera da sé. Per il fondale serve estendere il
  range di quota encodato.
- **Preview MCP in sandbox**: `npm run dev` (vite) fallisce dentro il preview
  (EPERM su node_modules). Per la preview in-app si serve `dist/` statico via
  `python3 -m http.server` (config `spiaggia-valle` in `.claude/launch.json`,
  porta 3459) → ricordarsi `npm run build` prima. In terminale normale
  `npm run dev` funziona.
- **Autoplay audio**: niente landing → l'AudioContext parte al primo input utente.
- Build = `npm run build` (typecheck + bundle). Verifica visiva via preview tools.
- Debug handle: `window.__app` in `main.ts`.
