# Visore 3D

Visualizzatore semplice di file **STL, 3MF, OBJ, PLY e GLB** nel browser.
I 3MF di Bambu Studio, Orca e PrusaSlicer si vedono con i colori dei filamenti (anche dipinti) e con tutti i piatti; dal menu si può guardarne uno solo.
In basso: misure, numero di triangoli e se la mesh è chiusa (se è aperta, un clic mostra i bordi dei buchi).

Online: https://balzowits.github.io/visore-3d/

Tutto resta nel browser: il file non viene caricato da nessuna parte.

## Sviluppo

Sito statico, nessuna compilazione; three.js r187 in `lib/`.
`js/loaders.js` lettura dei formati, `js/mesh.js` mesh chiusa/aperta, `js/view.js` scena, `js/app.js` pagina.

Prova: `node test/e2e.mjs file1 file2 …` (Chrome headless con playwright-core di Documents/officina, screenshot in `out/`).
Pubblicazione: `powershell -File publish.ps1 "messaggio"`.
