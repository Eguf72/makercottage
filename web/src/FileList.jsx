import { useState, useEffect } from 'react';
import { api } from './api.js';
import FileDetail from './FileDetail.jsx';
import Overview from './Overview.jsx';

/**
 * Tabelle mit Filter und Suche + Detail-Panel (seits zu Seite).
 * `onQuery(params)` löst ein Laden aus; `refreshKey` erzwingt ein Neuladen.
 * Das Detail-Panel (`FileDetail`) wird rechts inline eingeblendet,
 * sobald eine Datei per Klick ausgewählt wird.
 * Zusätzlich: Tag-Filter (ODER-Suche) – mehrere aktive Tags matchen Dateien,
 * die mindestens einen der Tags haben.
 */
// Wie viele Zeichen der Name in der Liste zeigt; längerer Text wird
// mit „…" gekürzt, der volle Name bleibt im Tooltip (title) beim Hover.
const MAX_NAME_LEN = 30;

export default function FileList({ types = [], refreshKey = 0 }) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('all');
  // Aktive Tag-Filter + Eingabefeld für den nächsten Filter-Tag.
  const [tags, setTags] = useState([]);
  const [tagInput, setTagInput] = useState('');
  const [data, setData] = useState({ files: [], count: 0, total: 0 });
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [currentFile, setCurrentFile] = useState(null);

  const load = (params = {}) => {
    setLoading(true);
    setError('');
    api.getFiles(params)
      .then((res) => {
        setData(res);
        setStatus(`${res.count} von ${res.total} Dateien`);
      })
      .catch((e) => {
        setError(e.message);
        setData({ files: [], count: 0, total: 0 });
      })
      .finally(() => setLoading(false));
  };

  // Erstes Laden + Neuladen, wenn sich die Konfiguration ändert
  useEffect(() => {
    load({ q, type });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // Klick ins Freie hebt die Auswahl auf -> die Overview erscheint wieder.
  // Der Listener hängt am document (bewusst NICHT nur am .filelist-body-Div):
  // Freie Flächen unterhalb der Liste und der Seitenhintergrund liegen außerhalb
  // jenes Divs – dort würde der Klick sonst gar nicht ankommen.
  // Ausgenommen sind bewusst: Tabellenzeilen (tr – wählen ja aus), das
  // Detail-/Übersichts-Panel rechts (.filelist-detail) und die Filterleiste
  // (.controls – dort lösen Buttons sonst unbeabsichtigt Abwahl aus).
  useEffect(() => {
    const onDocClick = (e) => {
      if (!(e.target instanceof Element)) return;
      const inRow = e.target.closest('tr');
      const inDetail = e.target.closest('.filelist-detail');
      const inControls = e.target.closest('.controls');
      if (!inRow && !inDetail && !inControls) setCurrentFile(null);
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const apply = () => {
    const params = { q, type };
    if (tags.length) params.tags = JSON.stringify(tags);
    load(params);
  };

  // Neuen Tag zum Filter hinzufügen (Enter oder Button) und sofort filtern.
  const addTagFilter = () => {
    const t = tagInput.trim();
    if (!t || tags.includes(t)) {
      setTagInput('');
      return;
    }
    const next = [...tags, t];
    setTags(next);
    setTagInput('');
    load({ q, type, tags: JSON.stringify(next) });
  };

  // Einen Filter-Tag entfernen.
  const removeTagFilter = (t) => {
    const next = tags.filter((x) => x !== t);
    setTags(next);
    const params = { q, type };
    if (next.length) params.tags = JSON.stringify(next);
    load(params);
  };

  // Alle Filter-Tags auf einmal entfernen.
  const clearTagFilters = () => {
    setTags([]);
    load({ q, type });
  };

  return (
    <div className="filelist">
      <div className="controls">
        <input
          type="search"
          placeholder="Suche nach Name …"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && apply()}
        />
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="all">Alle Typen</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button onClick={apply}>Anwenden</button>

        {/* Tag-Filter: Eingabe + aktive Chips */}
        <input
          type="search"
          placeholder="Nach Tag filtern …"
          value={tagInput}
          onChange={(e) => setTagInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addTagFilter();
            }
          }}
          style={{ maxWidth: '11rem' }}
        />
        {tags.length > 0 && (
          <>
            {tags.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => removeTagFilter(t)}
                title="Diesen Tag-Filter entfernen"
              >
                🏷️ {t} ✕
              </button>
            ))}
            <button type="button" onClick={clearTagFilters} title="Alle Tag-Filter entfernen">
              Tags zurücksetzen
            </button>
          </>
        )}
      </div>

      <p className="status">{status}</p>
      {error && <p className="error">⚠ {error}</p>}

      {loading ? (
        <p className="loading">Lädt …</p>
      ) : data.files.length === 0 ? (
        <p className="empty">Keine Dateien gefunden.</p>
      ) : (
        <div className="filelist-body">
          {/* Links: Dateitabelle */}
          <div className="filelist-table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                </tr>
              </thead>
              <tbody>
                {data.files.map((f, i) => {
                  // Angezeigter Name: Druckname, falls gesetzt, sonst Dateiname.
                  const full = f.print_name || f.name;
                  // Auf maximal 30 Zeichen kürzen (29 + Ellipsis); voller Name
                  // bleibt im Tooltip erreichbar.
                  const shown =
                    full.length > MAX_NAME_LEN
                      ? `${full.slice(0, MAX_NAME_LEN - 1)}…`
                      : full;
                  return (
                    <tr key={`${f.path}-${i}`} onClick={() => setCurrentFile(f)}>
                      <td>
                        {f.isDirectory ? '📁 ' : ''}
                        <span title={full}>{shown}</span>
                        {Array.isArray(f.tags) && f.tags.length > 0 && (
                          <span
                            className="muted"
                            style={{ marginLeft: '0.5rem', fontSize: '0.8em', whiteSpace: 'nowrap' }}
                          >
                            🏷️ {f.tags.join(', ')}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Rechts: Datei-Details (inline) – ohne Auswahl die Übersicht */}
          <div className="filelist-detail">
            {currentFile ? (
              <FileDetail
                file={currentFile}
                inline
                onSaved={() => apply()}
              />
            ) : (
              <Overview />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
