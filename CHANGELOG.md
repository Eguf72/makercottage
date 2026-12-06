# Changelog – MakerCottage

Alle Änderungen an MakerCottage werden in dieser Datei dokumentiert.

---

## [v0.9.0] – Automatische 3D-Model-Ansicht (F01)

### Features

#### 🧊 3D-Model-Ansicht aus den Dateien generiert
- Neuer Reiter **„🧊 3D"** im Detail-Panel: das Modell wird **automatisch aus
  der Datei erzeugt** (kein Konvertieren/Herunterladen von Hand) und im Info-
  Panel dargestellt – drehen (Ziehen), zoomen (Scrollen), verschieben
  (Rechtsziehen) mit OrbitControls und Boden-Raster unter dem Modell
- **Client-side-Parsing** (kein Server-Rendern, keine native Abhängigkeit):
  - **STL** (Binär/ASCII) · **OBJ** · **PLY** – three.js-Loader
  - **3MF** · **AMF** – three.js-Loader (ZIP+XML via fflate)
  - **STEP/STP** – **occt-import-js** (OpenCascade als WASM) konvertiert zu
    Meshes – auch mehr-körpige Baugruppen („Körper: N")
  - **Gcode** und NAS-Quelle: Hinweis statt Ansicht (Werkzeugweg-Ansicht später)
- Info-Leiste nach dem Laden: **Maße X×Y×Z** (Modelleinheiten, üblicherweise mm)
  und **Dreieckzahl** (+ Körperzahl bei STEP)
- Lade-Fortschritt in Prozent (bei STEP: „in Meshes umgewandelt …"-Phase)
- Mehrere Körper in einer Gruppe, Material im App-Akzent (Orange auf Oliv)

### Changes

#### `server/index.js`
- Neuer Endpunkt **`GET /api/db/file/raw?name=&path=`**: streamt die Roh-Datei
  von der konfigurierten lokalen Quelle (`Content-Length` gesetzt);
  Pfad kommt primär aus der DB (`getFileByName`), sonst aus dem Request
- **Traversal-Schutz**: aufgelöster Pfad muss unter `cfg.path` bleiben
  (400 „Ungültiger Pfad"); NAS-Quelle → 400 mit Share-Hinweis
- Lektion (im Code dokumentiert): in einem **async-Handler muss
  `reply.send(stream)` zurückgegeben werden** (`return reply.send(...)`) –
  ohne `return` beendet Fastify die Response sofort leer
  („stream closed prematurely", getestet mit Fastify 5.2/Node 26)

#### `web/src/ModelView.jsx` (neu)
- three.js-Szene (Renderer mit ResizeObserver, Kamera auf Bounding-Box
  eingestellt, Hemisphere+Directional-Licht, GridHelper zentriert unterm Modell)
- Loader-Auswahl nach Endung; STEP via `occt.ReadStepFile(bytes, null)` →
  BufferGeometry je Mesh (Positionen/Normalen/Indices; Normalen sonst
  `computeVertexNormals()`)
- Sauberes Aufräumen: Geometrie/Material disposed bei Dateiwechsel und Unmount
  (StrictMode-Doppel-Effekte abgedeckt); WASM-Init als Singleton-Promise
- WASM wird über Vite als Asset-URL ausgeliefert (`?url`) → funktioniert auch
  im gepackten Electron-Bundle offline

#### `web/src/FileDetail.jsx` / `web/src/api.js`
- 4 Reiter: **Druck · 🧊 3D · Tags · Metadaten**; 3D-Tab via `React.lazy` +
  `Suspense` → three.js/occt laden erst beim ersten Öffnen des Tabs
- `api.rawFileUrl(name, path)` baut die Raw-URL (URLSearchParams-kodiert)

#### `web/src/style.css` / `web/vite.config.js`
- `.mv-wrap/.mv-host/.mv-msg/.mv-info/.mv-hint`: 340px-Host, Panel-Farben,
  Status-/Info-Zeilen
- `chunkSizeWarningLimit: 900` – der bewusst große 3D-Lazy-Chunk (~680 kB,
  gzip ~178 kB; nur im 3D-Tab geladen) soll keinen Fehlalarm mehr werfen

### Notes

#### Warum client-side (keine serverseitige Konvertierung)?
Desktop-App-Philosophie: keine weiteren nativen Abhängigkeiten im Bundle,
Funktion offline, gleiche Pipeline für Web- und Desktop-Modus. OpenCascade
(WASM, 7,6 MB) wird nur ausgeliefert, wenn eine STEP-Datei angezeigt wird.

#### Chunk-Größen im Build (v0.9.0)
| Artefakt | Größe | gzip |
|---|---|---|
| `index-*.js` (App) | 175,7 kB | 56,2 kB |
| `ModelView-*.js` (3D-Chunk, lazy) | 679 kB | 178,5 kB |
| `occt-import-js-*.wasm` (Asset, lazy) | 7,6 MB | – |

#### Betroffenheit NAS-Quelle
`/api/db/file/raw` liefert nur bei `source: local` Bytes aus; bei NAS kommt ein
400 mit Share-Hinweis – die 3D-Ansicht zeigt ihn als Nachricht. Eine
SMB-Byte-Übertragung wäre ein eigener Weg (ausgeschoben).

---

## [v0.8.0] – Tags, Filament-Metadaten & Vollbild-Layout

### Features

#### 🏷️ Tags / Labels für Dateien
- Tags werden als JSON-Array in SQLite gespeichert: `["Büro","Klammer"]`
- **Neuer Reiter „Tags" im Detail-Panel**: Tags als Chips ansehen, hinzufügen
  (Eingabe + Enter oder Button) und entfernen (✕ am Chip) – Änderungen werden
  **sofort gespeichert** (kein eigener Speichern-Button nötig)
- **Tag-Filter in der Dateiliste**: Eingabefeld „Nach Tag filtern …" + aktiv
  gesetzte Filter-Tags als entfernbare Chips + Button „Tags zurücksetzen"
- Datei-Zeilen zeigen gesetzte Tags als dezenten Anhang (`🏷️ Büro, Klammer`)
- Filterlogik (Backend):
  - **Einzelner Tag** (`?tags=Büro`) oder **JSON-Array** (`?tags=["Büro","Klammer"]`)
  - **Mehrere Tags werden ODER-verknüpft** – eine Datei zählt, wenn sie
    mindestens einen der geforderten Tags trägt
  - Gesucht wird nach dem Tag als **exaktes JSON-Element** (`LIKE '%"Tag"%'`),
    damit „Büro" nicht versehentlich „Bürostuhl" trifft
  - LIKE-Wildcards (`%`, `_`) und der Escape selbst werden maskiert
    (`ESCAPE '\'`) → injektions-/Wildcard-sicher
- Der Metadaten-Reiter zeigt gesetzte Tags zusätzlich als Zeile an

#### 🧵 Filament-Metadaten pro Filament-Zeile
- Filamente im Druck-Reiter sind **Blöcke in voller Panel-Breite** – je
  Filament vier Felder: **Hersteller, Typ, Farbe, Menge (g)**
- Vorschlags-Datalists: Hersteller (Bambu Lab, Prusa, Polymaker, …), Typ
  (PLA, PETG, ABS, …), Farben (Schwarz, Weiß, Grau, …) – Freitext bleibt möglich
- Gespeichert wird weiterhin im JSON-Feld `filaments` – jetzt mit den
  Feldern `manufacturer`, `material`, `color`, `grams` je Eintrag
- Zeilen ohne jeden Inhalt werden verworfen; eine leere Zeile bleibt zum Eintippen
- Dienen später als Material-Pool (noch nicht im Slicer)

#### 🖼️ Vollbild-Side-by-Side-Layout (Dateiliste + Info-Panel nebeneinander)
- Kopfzeile mit Logo und Navigation bleibt oben
- Darunter: Dateiliste links (320px, scrollt nur intern) | Datei-Info rechts
- **Footer bleibt unten am Rand** (immer sichtbar, keine abgeschnittenen Zeilen)
- Nur die Inhalte innerhalb der beiden Spalten scrollen – die Seite selbst scrollt nie
- Auf ≤800px Breite: Umbruch in stapelnde Ansicht
- Klick auf freie Fläche hebt die Auswahl auf und kehrt zur Übersicht zurück –
  jetzt über einen document-weiten Listener, der Tabellenzeilen, das Detail-Panel
  **und die Filterleiste** ausnimmt (Buttons dort lösen keine Abwahl mehr aus)

### Changes

#### `server/index.js`
- Neue `withTags(files, tagsParam)`: hängt die DB-Tags (Array) je Datei an und
  filtert bei gesetztem `?tags=` nach OR-Semantik (beschädigtes JSON wie
  „keine Tags" behandelt)
- `GET /api/files` (lokal **und** NAS): listet **nur echte Dateien**
  (`isDirectory` gefiltert – keine Ordner mehr in Liste und Zählung) und
  unterstützt jetzt `?tags=` wie `/api/db/files`

#### `server/database.js`
- `getFiles()`: Tags-Filter akzeptiert Einzel-Tag **oder** JSON-Array –
  OR-Verknüpfung über Platzhalter `%"Tag"% ESCAPE '\'`
- `updateFileTagsByName()`: konvertiert das JavaScript-Array mit
  `JSON.stringify()` für das SQLite-TEXT-Feld
- `updateFilePrint()`: Filamente speichern jetzt
  `{ manufacturer, material, color, grams }` je Eintrag

#### `electron/main.js`
- **Windows-Start-Fix:** der dynamische Import des Launchers passiert jetzt
  über `pathToFileURL(...).href` (`importLauncher()`). zuvor wurde eine
  Backslash-Pfadangabe (`C:\Program Files\…`) direkt `import()` übergeben –
  Node deckt das `C:` als URL-Scheme auf und wirft
  `ERR_UNSUPPORTED_ESM_URL_SCHEME` → Fehlerdialog „MakerCottage konnte nicht
  starten" direkt nach dem Programmbeginn (nur Windows betroffen).

#### `launcher/launcher.mjs`
- `spawn(bin/node …, { windowsHide: true })` – unter Windows öffnete der
  Server-Kindprozess (Konsolen-Subsystem `node.exe`) ein schwarzes Zweit-
  fenster neben der App; jetzt bleibt es eine reine GUI.

#### `web/src/FileList.jsx`
- Tag-Filter-UI: Eingabe (Enter/Button), entfernbare Filter-Chips,
  „Tags zurücksetzen"; Filter wird direkt beim Setzen/Entfernen angewandt
- Tags je Datei-Zeile als 🏷️-Anhang (`tags.join(', ')`)
- Hintergrund-Klick → Auswahl aufheben: Listener am `document` statt am
  `.filelist-body`-Div (freie Flächen unterhalb/außerhalb kamen dort nicht
  an); ausgenommen sind `tr`, `.filelist-detail` und `.controls`
- Klick-Auswahl bleibt bei Aktionen erhalten; Liste lädt nach dem Speichern neu

#### `web/src/FileDetail.jsx`
- Drei Reiter: **Druck · Tags · Metadaten**
- Tags-Reiter: Input + „Hinzufügen" (auch Enter), Chips mit ✕ zum Entfernen,
  „Speichere …"/„✓ Tags gespeichert"-Feedback; `api.updateFileTags` (neu)
- Druck-Reiter: Filamente als Blöcke (Hersteller/Typ/Farbe/Menge) mit
  Datalists `mc-manufacturers`/`mc-materials`/`mc-colors`; Druckname, Filamente
  und Bemerkung brechen auf volle Panel-Breite um (kein seitliches Scrollen)
- Metadaten-Reiter: Tags-Zeile, falls gesetzt

#### `web/src/style.css`
- Vollbild-Höhenkette: `html, body { height: 100% }` **+ `#root { height: 100% }`**
  + `.app { height: 100%; display: flex; flex-direction: column }` – ohne
  `#root` bricht die Kette in Reacts Render-Div, die App wächst auf
  Inhaltshöhe und der Footer war abgeschnitten
- `.filelist-body { display: flex; flex: 1 1 auto; min-height: 0 }` füllt die
  Höhe zwischen Header/Nav und Footer; Tabelle (`.filelist-table-wrap`, 320px)
  und Detail-Panel scrollen nur intern
- `.card.file-card { height: 100% }` füllt die Hauptspalte komplett
- Tag-Chip- und `.fila-block`/`.fila-field`-Stile für die Filament-Blöcke
- `@media (max-width: 800px)`: stapelnde Ansicht

### Notes

#### Tags in SQLite als JSON-Array speichern
SQLite kennt kein echtes Array – daher `JSON.stringify(tags)` → TEXT-Feld
(z. B. `["Büro","Klammer"]`). Beim Auslesen `JSON.parse()` zurück in ein
JS-Array. Der Filter matcht den Tag als **exaktes JSON-Element**
(`'%\"Büro\"%'`), mehrere Tags werden per SQL-`OR` verknüpft.

#### Layout-Höhenkette
`html/body` → `#root` → `.app` brauchen alle `height: 100%`, sonst bricht die
Kette. Flex-Spalten (`.filelist-body { flex: 1 1 auto; min-height: 0 })`
verteilen den restlichen Platz; Footer bleibt am Panels-Rand sichtbar.

---

## [v0.3.1] – Side-by-Side Layout

### Changes

#### `web/src/App.jsx`
- Dateiliste + Info-Panel nebeneinander (`display: flex`)
- Karte mit `.file-card { height: 100%; min-height: calc(100vh - 6rem); }` füllt die Höhe

#### `web/src/style.css`
- `.filelist-body`: Flexbox, spaltet Liste + Detail nebeneinander
- `.filelist-table-wrap`: Table-Wrapper (320px)
- `.filelist-detail`: Detail-Panel (breite Spalte)
- `.card.file-card`: füllt Hauptspalte komplett

---

## [v0.1] – Basis-MVP

### Features
- 50 Dateien aus NAS und lokaler Quelle
- Dateiliste mit Typ-Badge, Sortierung (Name/Größe/Datum), Suche & Filter
- Druckformular (Druckname, Zeit, Kosten, Nozzle, Filament, Bemerkung)
- Druck-History in SQLite
- Settings mit Profil, Slicer-Pfad, Theme

---

**Build**: `npm run build` → Serve auf Port 4000  
**Testen**: http://localhost:4000 (im Browser neu laden, um CSS/JS-Updates zu übernehmen)  
**Backend-Code geändert?** Server-Neustart (`cd server && npm start`) nötig  
