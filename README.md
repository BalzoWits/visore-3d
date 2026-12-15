# Visore 3D

Apri un file **STL, 3MF, OBJ, PLY o GLB** e scopri subito se è pronto da stampare.
I 3MF di Bambu Studio, Orca e PrusaSlicer si vedono con i colori dei filamenti, anche quelli dipinti.

Online: https://balzowits.github.io/visore-3d/

## Cosa controlla

- **Misure**: ingombro in mm e se ci sta nella stampante scelta (Bambu, Prusa, Creality, Elegoo o misure a mano). Per i file in pollici, cm o metri c'è la scala rapida.
- **Mesh chiusa**: bordi aperti (buchi), spigoli non manifold, facce o normali rovesciate. I bordi difettosi si vedono colorati sul modello.
- **Pezzi sospesi**: parti che non toccano il piatto e non poggiano su altro.
- **Sporgenze**: facce oltre l'angolo massimo senza supporti (45° di default, regolabile), con l'area da supportare. Non contano le facce posate su un'altra parte (intarsi, parti multicolore).
- **Appoggio**: area a contatto col piatto, e avviso quando il pezzo è alto e stretto (serve il brim).
- **Pareti sottili**: spessore misurato con un raggio verso l'interno da ogni triangolo; rosso sotto la larghezza dell'ugello, arancio sotto due linee.
- **Peso**: volume e stima dei grammi per PLA, PETG, ABS/ASA, TPU.

## Strumenti

- Viste Colori / Sporgenze / Spessori / Pezzi, taglio in altezza per guardare dentro.
- **Orientamento consigliato**: prova gli assi e le facce piane più grandi e sceglie quella con meno sporgenze.
- **Appoggia su una faccia**: clic sulla faccia che deve stare sul piatto.
- Scarica l'STL orientato e scalato, salva un'immagine.

Tutto resta nel browser: il file non viene caricato da nessuna parte.

## Sviluppo

Sito statico, nessuna compilazione. Librerie in `lib/`: three.js r187, three-mesh-bvh (licenze in `lib/licenses`).

- `js/loaders.js` lettura dei formati (3MF con piatti, filamenti, pittura multicolore)
- `js/analysis.js` analisi di stampabilità
- `js/view.js` scena 3D
- `js/app.js` interfaccia

Prove: `node test/e2e.mjs` (Chrome headless con playwright-core di Documents/officina), oppure `node test/e2e.mjs percorso/modello.3mf` per un file qualsiasi.
Esempio con difetti: `node tools/esempi.mjs`. Pubblicazione: `powershell -File publish.ps1 "messaggio"`.
