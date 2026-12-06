// 3D-Model-Ansicht (F01): lädt die Datei client-side und rendert sie mit three.js.
//
// Automatisch generiert heißt: kein manueller Download nötig – der Backend-
// Endpunkt `/api/db/file/raw` streamt die Datei von der konfigurierten Quelle
// (lokal), und dieser Renderer parst sie direkt im Browser/Electron:
//   – STL / OBJ / PLY : three.js-Loader (Binär/ASCII/Binär)
//   – 3MF / AMF       : three.js-Loader (ZIP+XML im Paket, via fflate)
//   – STEP/STP        : occt-import-js (OpenCascade als WASM) → Mesh
// Gcode (Werkzeugweg-Ansicht) und NAS-Quelle sind noch nicht unterstützt und
// bekommen einen Hinweis.
//
// Die Komponente wird lazy geladen (React.lazy in FileDetail.jsx) → three.js
// und die Loader landen in einem eigenen Chunk und belasten das Haupt-Bundle
// nicht. Bei Dateiwechsel/Unmount wird Geometrie, Material und WASM-Renderer
// sauber disposed (StrictMode-doppelter Effekt-Aufruf mit abgedeckt).

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { AMFLoader } from 'three/examples/jsm/loaders/AMFLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import occtimportjs from 'occt-import-js';
// WASM-Binärdatei über Vite als Asset-URL ausliefern (funktioniert auch im
// gepackten Electron-Bundle, da sie nach web/dist/assets kopiert wird).
import OCCT_WASM_URL from 'occt-import-js/dist/occt-import-js.wasm?url';
import { api } from './api.js';

// Akzentfarbe der App (Orange auf Oliv-Grund – passend zum Farbschema).
const MODEL_COLOR = '#e8833a';
const BG_COLOR = '#42564a'; // var(--panel-2)

// Endungen mit automatischer 3D-Ansicht.
const PREVIEWABLE = ['stl', 'obj', 'ply', 'amf', '3mf', 'step', 'stp'];

// OpenCascade-WASM nur einmal initialisieren (Singleton-Promise).
let occtPromise = null;
function getOcct() {
  occtPromise ??= occtimportjs({
    locateFile: (file) => (file.endsWith('.wasm') ? OCCT_WASM_URL : file),
  });
  return occtPromise;
}

/** Datei-Endung (kleingeschrieben, letzter Punkt-Segment). */
function extOf(name) {
  return String(name || '').split('.').pop().toLowerCase();
}

// Deutsche Zahlformatierung (Dreiecke, Maße).
function deNum(n) {
  return Number(n).toLocaleString('de-DE', { maximumFractionDigits: 0 });
}

/**
 * 3D-Vorschau einer Datei: dreh-/zoombares Modell (OrbitControls) mit
 * Boden-Raster, Maße (X×Y×Z) und Dreieckzahl. `file` = { name, path, size }.
 */
export default function ModelView({ file }) {
  const hostRef = useRef(null); // Container für den Canvas
  const runtime = useRef(null); // { renderer, scene, camera, controls, ro, raf }

  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [message, setMessage] = useState(''); // Fortschritt oder Fehler
  const [info, setInfo] = useState(null); // { dims: {x,y,z}, tris, meshes }

  const ext = extOf(file?.name);

  // --- Einmalige Init (Renderer/Szene/Kamera/Licht/Controls + Resize) --------
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG_COLOR);
    // Modell + Boden-Raster werden unter userData gehalten und nur dort
    // ausgetauscht/entsorgt – die Lichter bleiben unverändert erhalten.
    scene.userData.modelRoot = null;
    scene.userData.modelGrid = null;

    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    // Licht ist skalalunabhängig (kein Anpassen pro Modellgröße nötig):
    // weiche Grundbeleuchtung (Hemi) + eine gerichtete Quelle.
    scene.add(new THREE.HemisphereLight(0xffffff, new THREE.Color(BG_COLOR), 1.15));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(1, 2, 1.2);
    scene.add(dir);

    // ResizeObserver hält das Canvas in der Panel-Größe.
    const ro = new ResizeObserver(() => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(host);

    const rt = { renderer, scene, camera, controls, ro, raf: 0 };
    runtime.current = rt;

    const renderLoop = () => {
      rt.controls.update();
      rt.renderer.render(rt.scene, rt.camera);
      rt.raf = requestAnimationFrame(renderLoop);
    };
    renderLoop();

    return () => {
      runtime.current = null;
      cancelAnimationFrame(rt.raf);
      ro.disconnect();
      controls.dispose();
      disposeObject(scene.userData.modelRoot);
      disposeObject(scene.userData.modelGrid);
      rt.renderer.dispose();
      rt.renderer.domElement.remove();
    };
  }, []); // einmal pro Mount (StrictMode-double-Loop -> Dispose-Reihenfolge ok)

  // --- Modell laden (pro Dateiwechsel) ---------------------------------------
  useEffect(() => {
    if (!file?.name) return undefined;
    let cancelled = false;
    const abortController = new AbortController();

    (async () => {
      const rt = runtime.current;
      if (!rt) return;

      setStatus('loading');
      setMessage('');
      setInfo(null);
      clearModel(rt.scene);

      const url = api.rawFileUrl(file.name, file.path);

      try {
        if (!PREVIEWABLE.includes(ext)) {
          throw new Error(
            `Keine 3D-Ansicht für „.${ext}" – unterstützt: ${PREVIEWABLE
              .map((e) => e.toUpperCase())
              .join(', ')}`,
          );
        }

        const object = await loadByExtension(ext, url, {
          signal: abortController.signal,
          onProgress: (pct) => {
            if (!cancelled) {
              setMessage(pct == null ? 'Modell wird gelesen und in Meshes umgewandelt …' : `Lade Modell … ${pct} %`);
            }
          },
        });
        if (cancelled || !runtime.current) return; // Unmount/Rückruf unterbunden

        const stats = fitAndFrame(rt.scene, rt.camera, rt.controls, object);
        if (cancelled || !runtime.current) return;
        setInfo(stats);
        setStatus('ready');
        setMessage('');
      } catch (err) {
        if (cancelled) return;
        clearModel(rt.scene);
        setStatus('error');
        setMessage(err?.message || 'Modell konnte nicht geladen werden');
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [file?.name, file?.path, ext]);

  return (
    <div className="mv-wrap">
      <div className="mv-host" ref={hostRef} />
      {status === 'loading' && <p className="mv-msg">{message || 'Lade Modell …'}</p>}
      {status === 'error' && (
        <p className="mv-msg mv-msg-error">
          {message}
          {(message || '').includes('nur bei lokaler Quelle')
            ? ' → Wechsle in den Einstellungen auf „Lokales Verzeichnis", oder öffne die Datei im Slicer.'
            : ''}
        </p>
      )}
      {status === 'ready' && info && (
        <p className="mv-info">
          Maße: {deNum(info.dims.x)} × {deNum(info.dims.y)} × {deNum(info.dims.z)}{' '}
          (Modelleinheiten, üblicherweise mm) · Dreiecke: {deNum(info.tris)}
          {info.meshes > 1 ? ` · Körper: ${deNum(info.meshes)}` : ''}
        </p>
      )}
      <p className="mv-hint">Ziehen: drehen · Scrollen: zoomen · Rechtsziehen: verschieben</p>
    </div>
  );
}

// --- Szenen-Helfer -------------------------------------------------------------

/** Entfernt Modell + Raster aus der Szene und disposed Geometrie + Material. */
function clearModel(scene) {
  disposeObject(scene.userData.modelRoot);
  disposeObject(scene.userData.modelGrid);
  scene.userData.modelRoot = null;
  scene.userData.modelGrid = null;
}

function disposeObject(object) {
  if (!object) return;
  object.parent?.remove(object);
  object.traverse?.((node) => {
    if (node.geometry) node.geometry.dispose();
    const mats = Array.isArray(node.material)
      ? node.material
      : node.material
        ? [node.material]
        : [];
    for (const m of mats) m.dispose();
  });
  if (object.material) {
    const mats = Array.isArray(object.material) ? object.material : [object.material];
    for (const m of mats) m.dispose();
  }
}

/**
 * Lädt die Datei je nach Endung und liefert ein THREE.Mesh/Object3D/Group.
 * STL/PLY liefern BufferGeometry, OBJ/3MF/AMF fertige Object3D, STEP wird
 * über OpenCascade-WASM zu Mesh-Gruppen konvertiert.
 */
async function loadByExtension(ext, url, { signal, onProgress }) {
  switch (ext) {
    case 'stl':
      return trackLoader(new STLLoader(), url, onProgress);
    case 'ply':
      return trackLoader(new PLYLoader(), url, onProgress);
    case 'obj':
      return trackLoader(new OBJLoader(), url, onProgress);
    case 'amf':
      return trackLoader(new AMFLoader(), url, onProgress);
    case '3mf':
      return trackLoader(new ThreeMFLoader(), url, onProgress);
    case 'step':
    case 'stp':
      return loadStep(url, signal, onProgress);
    default:
      throw new Error(`Keine 3D-Ansicht für „.${ext}"`);
  }
}

/** Async-Hülle um Loader.load() (STL/PLY/OBJ/3MF/AMF) mit Fortschritt. */
function trackLoader(loader, url, onProgress) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (result) => resolve(result),
      (evt) => {
        if (evt?.total) onProgress(Math.round((evt.loaded / evt.total) * 100));
        else onProgress(null);
      },
      (err) => reject(new Error(`Modell konnte nicht geladen werden${err?.message ? `: ${err.message}` : ''}`)),
    );
  });
}

/** STEP über OpenCascade-WASM: Bytes → Mesh-Gruppe. */
async function loadStep(url, signal, onProgress) {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    let msg = `Datei konnte nicht geladen werden (Fehler ${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      /* kein JSON – generischer Text */
    }
    throw new Error(msg);
  }
  onProgress(null); // Parsing-Phase: kein Prozentwert möglich

  const bytes = new Uint8Array(await res.arrayBuffer());
  const occt = await getOcct();
  const result = occt.ReadStepFile(bytes, null);
  if (!result || !result.success || !result.meshes?.length) {
    throw new Error('STEP-Datei konnte nicht gelesen werden (kein Mesh gefunden)');
  }

  const group = new THREE.Group();
  for (const m of result.meshes) {
    const pos = m?.attributes?.position?.array;
    if (!pos?.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    if (m.index?.array?.length) {
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(m.index.array), 1));
    }
    if (m.attributes?.normal?.array?.length) {
      geometry.setAttribute(
        'normal',
        new THREE.BufferAttribute(new Float32Array(m.attributes.normal.array), 3),
      );
    } else {
      geometry.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(geometry, meshMaterial());
    mesh.name = String(m.name || '');
    group.add(mesh);
  }
  if (!group.children.length) {
    throw new Error('STEP-Datei enthält keine zeigbare Geometrie');
  }
  return group;
}

function meshMaterial() {
  return new THREE.MeshStandardMaterial({ color: MODEL_COLOR, roughness: 0.55, metalness: 0.05 });
}

/**
 * Modell in die Szene setzen, Boden-Raster darunter und Kamera/Gier-Punkt
 * auf den Bounding-Box-Mittelpunkt richten. Liefert Maße + Dreieckzahl.
 */
function fitAndFrame(scene, camera, controls, loaded) {
  const object = normalizeToGroup(loaded);
  if (!object) throw new Error('Es wurde kein dreidimensionales Modell gefunden');

  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error('Es wurde kein dreidimensionales Modell gefunden');

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;

  // Boden-Raster ganz knapp unter der Unterkante – zentriert UNTER dem Modell
  // (GridHelper ist origin-zentriert; Modelle liegen nicht zwangsläufig am
  // Ursprung, sonst „schwebt" das Raster seitlich neben dem Modell).
  const grid = new THREE.GridHelper(Math.max(maxDim * 2, 1), 24, 0x6a7b6e, 0x4c6055);
  grid.position.set(center.x, box.min.y - maxDim * 0.01, center.z);

  scene.userData.modelRoot = object;
  scene.userData.modelGrid = grid;
  scene.add(grid);
  scene.add(object);

  let tris = 0;
  let meshes = 0;
  object.traverse((node) => {
    if (!node.isMesh) return;
    meshes += 1;
    const idx = node.geometry?.getIndex();
    const pos = node.geometry?.getAttribute?.('position');
    tris += idx ? idx.count / 3 : pos ? pos.count / 3 : 0;
    if (!node.material) node.material = meshMaterial(); // Loader ohne Material
  });

  // Kamera auf das Modell: Abstand passt auf die größte Kante, Zielpunkt
  // ist der Box-Mittelpunkt; near/far folgen der Modellgröße (mm-Bereiche).
  camera.near = maxDim / 500;
  camera.far = maxDim * 40;
  camera.updateProjectionMatrix();
  camera.position
    .copy(center)
    .addScaledVector(new THREE.Vector3(1, 0.55, 1).normalize(), maxDim * 1.9);
  controls.target.copy(center);
  controls.update();

  return { dims: size, tris: Math.round(tris), meshes };
}

/** Geometry-Ergebnisse (STL/PLY) und Object3D (OBJ/3MF/AMF/STEP) anpassen. */
function normalizeToGroup(loaded) {
  if (loaded?.isMesh) return loaded;
  if (loaded instanceof THREE.BufferGeometry) {
    return new THREE.Mesh(loaded, meshMaterial());
  }
  if (loaded?.isObject3D) return loaded;
  return null;
}
