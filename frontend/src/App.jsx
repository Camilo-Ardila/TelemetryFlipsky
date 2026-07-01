import { Client } from '@stomp/stompjs';
import { useEffect, useMemo, useRef, useState } from 'react';

const apiBase = import.meta.env.VITE_API_BASE_URL || '';
const wsUrl = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;

const trackedMetrics = [
  { key: 'batteryVoltageV', label: 'Voltaje Bateria', unit: 'V', decimals: 2 },
  { key: 'deliveredCurrentA', label: 'Corriente', unit: 'A', decimals: 2 },
  { key: 'powerW', label: 'Potencia', unit: 'W', decimals: 2 },
  { key: 'electricalRpm', label: 'RPM Electricas', unit: 'rpm', decimals: 0 },
  { key: 'speedKmh', label: 'Velocidad', unit: 'km/h', decimals: 2 },
  { key: 'mosfetTempC', label: 'Temp. MOSFET', unit: 'C', decimals: 1 }
];

function buildEmptyAggregate() {
  return trackedMetrics.reduce((acc, metric) => {
    acc[metric.key] = { sum: 0, count: 0, max: null };
    return acc;
  }, {});
}

function buildEmptyStats() {
  return trackedMetrics.reduce((acc, metric) => {
    acc[metric.key] = { max: null, average: null };
    return acc;
  }, {});
}

function buildEmptyMetricState() {
  return trackedMetrics.reduce((acc, metric) => {
    acc[metric.key] = null;
    return acc;
  }, {});
}

function buildEmptyHistory() {
  return trackedMetrics.reduce((acc, metric) => {
    acc[metric.key] = [];
    return acc;
  }, {});
}

function formatMetric(value, decimals = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '--';
  }
  return Number(value).toFixed(decimals);
}

function formatTimestamp(value) {
  if (!value) {
    return 'Sin timestamp';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }

  return parsed.toLocaleString();
}

function MetricCard({ metric, value, timestamp, onOpen }) {
  return (
    <button type="button" className="metric-card" onClick={onOpen}>
      <h3>{metric.label}</h3>
      <p>
        <span>{formatMetric(value, metric.decimals)}</span>
        <small>{metric.unit}</small>
      </p>
      <time>{formatTimestamp(timestamp)}</time>
    </button>
  );
}

function MetricGraphModal({ metric, samples, stats, onClose }) {
  if (!metric) {
    return null;
  }

  const values = samples.map((sample) => sample.value);
  const min = values.length > 0 ? Math.min(...values) : 0;
  const max = values.length > 0 ? Math.max(...values) : 0;
  const span = max - min || 1;
  const points = samples.map((sample, index) => {
    const x = samples.length <= 1 ? 0 : (index / (samples.length - 1)) * 100;
    const y = 100 - ((sample.value - min) / span) * 100;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const lastSample = samples[samples.length - 1];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal metric-modal" onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>{metric.label}</h2>
          <button type="button" className="ghost-btn" onClick={onClose}>Cerrar</button>
        </header>

        <div className="modal-meta metric-modal-meta">
          <p>Actual: {formatMetric(lastSample?.value, metric.decimals)} {metric.unit}</p>
          <p>Maximo: {formatMetric(stats?.max, metric.decimals)} {metric.unit}</p>
          <p>Promedio: {formatMetric(stats?.average, metric.decimals)} {metric.unit}</p>
          <p>Muestras: {samples.length}</p>
        </div>

        <div className="chart-panel">
          {samples.length > 1 ? (
            <svg className="metric-chart" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Grafica de ${metric.label}`}>
              <polyline points={points} />
            </svg>
          ) : (
            <div className="empty-chart">Esperando mas muestras</div>
          )}
        </div>
      </section>
    </div>
  );
}

function SummaryModal({ open, race, summary, loading, onClose, onDownload }) {
  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal" onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>{race?.raceCode} - {race?.name}</h2>
          <button type="button" className="ghost-btn" onClick={onClose}>Cerrar</button>
        </header>

        {loading ? (
          <p>Cargando resumen...</p>
        ) : (
          <>
            <div className="modal-meta">
              <p>Muestras: {summary?.sampleCount ?? 0}</p>
              <p>Inicio: {formatTimestamp(summary?.startedAt)}</p>
              <p>Fin: {formatTimestamp(summary?.endedAt)}</p>
            </div>

            <div className="stats-grid">
              {trackedMetrics.map((metric) => {
                const metricSummary = summary?.metrics?.[metric.key] || {};
                return (
                  <article className="stats-card" key={`summary-${metric.key}`}>
                    <h3>{metric.label}</h3>
                    <dl>
                      <div>
                        <dt>Maximo</dt>
                        <dd>{formatMetric(metricSummary.max, metric.decimals)} {metric.unit}</dd>
                      </div>
                      <div>
                        <dt>Promedio</dt>
                        <dd>{formatMetric(metricSummary.average, metric.decimals)} {metric.unit}</dd>
                      </div>
                    </dl>
                  </article>
                );
              })}
            </div>

            <div className="modal-actions">
              <button type="button" onClick={onDownload}>Descargar CSV</button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState('history');
  const [races, setRaces] = useState([]);
  const [selectedRace, setSelectedRace] = useState(null);
  const [newRaceName, setNewRaceName] = useState('Carrera 1');
  const [newRaceCode, setNewRaceCode] = useState('RACE-001');
  const [connected, setConnected] = useState(false);
  const [lastPacketAt, setLastPacketAt] = useState(null);
  const [metricTimestamps, setMetricTimestamps] = useState({});
  const [stats, setStats] = useState(buildEmptyStats);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryRace, setSummaryRace] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState(null);
  const [selectedMetricKey, setSelectedMetricKey] = useState(null);
  const [metricHistory, setMetricHistory] = useState(buildEmptyHistory);
  const aggregateRef = useRef(buildEmptyAggregate());
  const lastSeqRef = useRef(null);
  const [metrics, setMetrics] = useState(buildEmptyMetricState);

  const selectedMetric = trackedMetrics.find((metric) => metric.key === selectedMetricKey) || null;
  const connectionLabel = useMemo(() => (connected ? 'Conectado' : 'Desconectado'), [connected]);

  async function loadRaces() {
    try {
      const response = await fetch(`${apiBase}/api/v1/races`);
      const data = await response.json();
      setRaces(data);
    } catch {
      setRaces([]);
    }
  }

  function refreshStats() {
    setStats(
      trackedMetrics.reduce((acc, metric) => {
        const bucket = aggregateRef.current[metric.key];
        acc[metric.key] = {
          max: bucket.max,
          average: bucket.count > 0 ? bucket.sum / bucket.count : null
        };
        return acc;
      }, {})
    );
  }

  function resetStats() {
    aggregateRef.current = buildEmptyAggregate();
    setStats(buildEmptyStats());
    setMetricHistory(buildEmptyHistory());
  }

  function resetLiveState() {
    setConnected(false);
    setLastPacketAt(null);
    setMetricTimestamps({});
    lastSeqRef.current = null;
    setMetrics(buildEmptyMetricState());
    setSelectedMetricKey(null);
    resetStats();
  }

  function registerSample(incoming) {
    trackedMetrics.forEach((metric) => {
      const rawValue = incoming?.[metric.key];
      if (rawValue === null || rawValue === undefined) {
        return;
      }

      const value = Number(rawValue);
      if (Number.isNaN(value)) {
        return;
      }

      const bucket = aggregateRef.current[metric.key];
      bucket.sum += value;
      bucket.count += 1;
      bucket.max = bucket.max === null ? value : Math.max(bucket.max, value);
    });
  }

  function registerHistory(incoming, timestamp) {
    setMetricHistory((current) => {
      const next = { ...current };
      trackedMetrics.forEach((metric) => {
        const rawValue = incoming?.[metric.key];
        if (rawValue === null || rawValue === undefined) {
          return;
        }
        const value = Number(rawValue);
        if (Number.isNaN(value)) {
          return;
        }
        next[metric.key] = [...(current[metric.key] || []), { value, timestamp }].slice(-240);
      });
      return next;
    });
  }

  function applyTelemetrySample(payload) {
    const incoming = payload?.metrics || {};
    const timestamps = payload?.metricTimestamps || {};
    const seqValue = payload?.seq ?? payload?.q ?? null;

    if (seqValue !== null && seqValue !== undefined && lastSeqRef.current === seqValue) {
      return;
    }

    if (seqValue !== null && seqValue !== undefined) {
      lastSeqRef.current = seqValue;
    }

    const sampleTimestamp = payload?.receivedAt || new Date().toISOString();

    setMetrics(trackedMetrics.reduce((acc, metric) => {
      acc[metric.key] = incoming[metric.key];
      return acc;
    }, {}));
    setMetricTimestamps(trackedMetrics.reduce((acc, metric) => {
      acc[metric.key] = timestamps[metric.key] || sampleTimestamp;
      return acc;
    }, {}));

    registerSample(incoming);
    registerHistory(incoming, sampleTimestamp);
    refreshStats();
    setLastPacketAt(sampleTimestamp);
    setConnected(true);
  }

  useEffect(() => {
    const intervalId = window.setInterval(refreshStats, 10000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    loadRaces();
  }, []);

  useEffect(() => {
    if (view !== 'live' || !selectedRace?.raceCode) {
      return;
    }

    resetStats();
    let active = true;

    const pollLatest = async () => {
      try {
        const response = await fetch(`${apiBase}/api/v1/races/${selectedRace.id}/latest`);
        if (!response.ok) {
          return;
        }

        const latest = await response.json();
        if (active && latest && latest.metrics) {
          setConnected(true);
          applyTelemetrySample(latest);
        }
      } catch {
        if (active) {
          setConnected(false);
        }
      }
    };

    pollLatest();
    const pollId = window.setInterval(pollLatest, 500);

    const client = new Client({ brokerURL: wsUrl, reconnectDelay: 2000 });
    client.onConnect = () => {
      client.subscribe(`/topic/races/${selectedRace.raceCode}`, (message) => {
        try {
          const payload = JSON.parse(message.body);
          if (active) {
            applyTelemetrySample(payload);
          }
        } catch {
          return;
        }
      });
    };
    client.onStompError = () => active && setConnected(false);
    client.onWebSocketClose = () => active && setConnected(false);
    client.activate();

    return () => {
      active = false;
      window.clearInterval(pollId);
      client.deactivate();
    };
  }, [view, selectedRace?.id, selectedRace?.raceCode]);

  async function createRace(event) {
    event.preventDefault();
    const response = await fetch(`${apiBase}/api/v1/races`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raceCode: newRaceCode, name: newRaceName })
    });

    if (!response.ok) {
      return;
    }

    const created = await response.json();
    await loadRaces();
    setSelectedRace(created);
    resetLiveState();
    setView('live');
  }

  async function openSummary(race) {
    setSummaryRace(race);
    setSummaryOpen(true);
    setSummaryLoading(true);
    setSummaryData(null);

    try {
      const response = await fetch(`${apiBase}/api/v1/races/${race.id}/summary`);
      if (!response.ok) {
        throw new Error('Cannot load summary');
      }
      setSummaryData(await response.json());
    } catch {
      setSummaryData(null);
    } finally {
      setSummaryLoading(false);
    }
  }

  function closeSummary() {
    setSummaryOpen(false);
    setSummaryRace(null);
    setSummaryData(null);
  }

  async function downloadCsv() {
    if (!summaryRace?.id) {
      return;
    }

    const response = await fetch(`${apiBase}/api/v1/races/${summaryRace.id}/telemetry.csv`);
    if (!response.ok) {
      return;
    }

    const csvContent = await response.text();
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${summaryRace.raceCode || 'race'}_telemetry.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  function enterLive(race) {
    setSelectedRace(race);
    resetLiveState();
    setView('live');
  }

  async function finishRace() {
    if (!selectedRace?.id) {
      return;
    }

    const response = await fetch(`${apiBase}/api/v1/races/${selectedRace.id}/finish`, { method: 'PATCH' });
    if (!response.ok) {
      return;
    }

    await loadRaces();
    setView('history');
    setSelectedRace(null);
    resetLiveState();
  }

  function goHistory() {
    setView('history');
    setSelectedRace(null);
    resetLiveState();
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <h1>Telemetry Flipsky</h1>
        <p>{view === 'history' ? 'Historial de carreras' : `Panel en vivo: ${selectedRace?.raceCode || ''}`}</p>
      </header>

      {view === 'history' && (
        <>
          <section className="race-form-wrap">
            <h2>Crear Carrera</h2>
            <form className="race-form" onSubmit={createRace}>
              <input value={newRaceCode} onChange={(event) => setNewRaceCode(event.target.value)} placeholder="Codigo" required />
              <input value={newRaceName} onChange={(event) => setNewRaceName(event.target.value)} placeholder="Nombre" required />
              <button type="submit">Crear Carrera</button>
            </form>
          </section>

          <section className="history-wrap">
            <h2>Menu de carreras</h2>
            <div className="history-list">
              {races.map((race) => (
                <article className="history-item" key={race.id}>
                  <div>
                    <h3>{race.raceCode}</h3>
                    <p>{race.name}</p>
                    <p className="status-line">Estado: {race.status}</p>
                  </div>
                  <div className="history-actions">
                    <button type="button" onClick={() => openSummary(race)}>Ver resumen</button>
                    {race.status === 'ACTIVE' && (
                      <button type="button" className="ghost-btn" onClick={() => enterLive(race)}>Abrir panel</button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        </>
      )}

      {view === 'live' && (
        <>
          <section className="toolbar">
            <div className={`status-pill ${connected ? 'ok' : 'down'}`}>{connectionLabel}</div>
            <button type="button" className="ghost-btn" onClick={goHistory}>Volver al historial</button>
            <button type="button" onClick={finishRace}>Finalizar Carrera</button>
          </section>

          <section className="metrics-grid">
            {trackedMetrics.map((metric) => (
              <MetricCard
                key={metric.key}
                metric={metric}
                value={metrics[metric.key]}
                timestamp={metricTimestamps[metric.key] || lastPacketAt}
                onOpen={() => setSelectedMetricKey(metric.key)}
              />
            ))}
          </section>

          <section className="meta-row">
            <p>Ultimo paquete: {formatTimestamp(lastPacketAt)}</p>
          </section>

          <section className="stats-wrap">
            <div className="stats-head">
              <h2>Resumen de Rendimiento</h2>
              <p>Maximo historico y promedio acumulado</p>
            </div>

            <div className="stats-grid">
              {trackedMetrics.map((metric) => (
                <article className="stats-card" key={metric.key}>
                  <h3>{metric.label}</h3>
                  <dl>
                    <div>
                      <dt>Maximo</dt>
                      <dd>{formatMetric(stats[metric.key]?.max, metric.decimals)} {metric.unit}</dd>
                    </div>
                    <div>
                      <dt>Promedio</dt>
                      <dd>{formatMetric(stats[metric.key]?.average, metric.decimals)} {metric.unit}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          </section>
        </>
      )}

      <SummaryModal
        open={summaryOpen}
        race={summaryRace}
        summary={summaryData}
        loading={summaryLoading}
        onClose={closeSummary}
        onDownload={downloadCsv}
      />
      <MetricGraphModal
        metric={selectedMetric}
        samples={selectedMetric ? metricHistory[selectedMetric.key] || [] : []}
        stats={selectedMetric ? stats[selectedMetric.key] : null}
        onClose={() => setSelectedMetricKey(null)}
      />
    </main>
  );
}
