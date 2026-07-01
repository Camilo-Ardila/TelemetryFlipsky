import { Client } from '@stomp/stompjs';
import { useEffect, useMemo, useRef, useState } from 'react';

const apiBase = import.meta.env.VITE_API_BASE_URL || '';
const wsUrl = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;

const trackedMetrics = [
  { key: 'deliveredCurrentA', label: 'Corriente', unit: 'A', decimals: 2 },
  { key: 'powerW', label: 'Potencia', unit: 'W', decimals: 2 },
  { key: 'electricalRpm', label: 'RPM Eléctricas', unit: 'rpm', decimals: 0 },
  { key: 'speedKmh', label: 'Velocidad', unit: 'km/h', decimals: 2 }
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

function MetricCard({ title, value, unit, timestamp }) {
  return (
    <article className="metric-card">
      <h3>{title}</h3>
      <p>
        <span>{value}</span>
        <small>{unit}</small>
      </p>
      <time>{formatTimestamp(timestamp)}</time>
    </article>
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
  const aggregateRef = useRef(buildEmptyAggregate());
  const [metrics, setMetrics] = useState({
    batteryVoltageV: null,
    deliveredCurrentA: null,
    powerW: null,
    electricalRpm: null,
    speedKmh: null
  });

  async function loadRaces() {
    try {
      const response = await fetch(`${apiBase}/api/v1/races`);
      const data = await response.json();
      setRaces(data);
    } catch {
      setRaces([]);
    }
  }

  function resetStats() {
    aggregateRef.current = buildEmptyAggregate();
    setStats(buildEmptyStats());
  }

  function resetLiveState() {
    setConnected(false);
    setLastPacketAt(null);
    setMetricTimestamps({});
    setMetrics({
      batteryVoltageV: null,
      deliveredCurrentA: null,
      powerW: null,
      electricalRpm: null,
      speedKmh: null
    });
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

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setStats(
        trackedMetrics.reduce((acc, metric) => {
          const bucket = aggregateRef.current[metric.key];
          const average = bucket.count > 0 ? bucket.sum / bucket.count : null;
          acc[metric.key] = {
            max: bucket.max,
            average
          };
          return acc;
        }, {})
      );
    }, 10000);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    loadRaces();
  }, []);

  useEffect(() => {
    if (view !== 'live' || !selectedRace?.raceCode) {
      return;
    }

    resetStats();

    const client = new Client({
      brokerURL: wsUrl,
      reconnectDelay: 2000
    });

    client.onConnect = () => {
      setConnected(true);
      client.subscribe(`/topic/races/${selectedRace.raceCode}`, (message) => {
        const payload = JSON.parse(message.body);
        const incoming = payload.metrics || {};
        const timestamps = payload.metricTimestamps || {};
        setMetrics({
          batteryVoltageV: incoming.batteryVoltageV,
          deliveredCurrentA: incoming.deliveredCurrentA,
          powerW: incoming.powerW,
          electricalRpm: incoming.electricalRpm,
          speedKmh: incoming.speedKmh
        });
        setMetricTimestamps({
          batteryVoltageV: timestamps.batteryVoltageV || payload.receivedAt,
          deliveredCurrentA: timestamps.deliveredCurrentA || payload.receivedAt,
          powerW: timestamps.powerW || payload.receivedAt,
          electricalRpm: timestamps.electricalRpm || payload.receivedAt,
          speedKmh: timestamps.speedKmh || payload.receivedAt
        });
        registerSample(incoming);
        setLastPacketAt(payload.receivedAt || new Date().toISOString());
      });
    };

    client.onStompError = () => {
      setConnected(false);
    };

    client.onWebSocketClose = () => {
      setConnected(false);
    };

    client.activate();

    fetch(`${apiBase}/api/v1/races/${selectedRace.id}/latest`)
      .then((res) => res.json())
      .then((latest) => {
        if (latest.metrics) {
          const ts = latest.metricTimestamps || {};
          setMetrics(latest.metrics);
          setMetricTimestamps({
            batteryVoltageV: ts.batteryVoltageV || latest.receivedAt,
            deliveredCurrentA: ts.deliveredCurrentA || latest.receivedAt,
            powerW: ts.powerW || latest.receivedAt,
            electricalRpm: ts.electricalRpm || latest.receivedAt,
            speedKmh: ts.speedKmh || latest.receivedAt
          });
          registerSample(latest.metrics);
          setLastPacketAt(latest.receivedAt || null);
        }
      })
      .catch(() => null);

    return () => {
      client.deactivate();
    };
  }, [view, selectedRace?.id, selectedRace?.raceCode]);

  const connectionLabel = useMemo(() => (connected ? 'Conectado' : 'Desconectado'), [connected]);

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
      const data = await response.json();
      setSummaryData(data);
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

    const response = await fetch(`${apiBase}/api/v1/races/${selectedRace.id}/finish`, {
      method: 'PATCH'
    });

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
              <input value={newRaceCode} onChange={(e) => setNewRaceCode(e.target.value)} placeholder="Codigo" required />
              <input value={newRaceName} onChange={(e) => setNewRaceName(e.target.value)} placeholder="Nombre" required />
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
            <MetricCard
              title="Voltaje Bateria"
              value={formatMetric(metrics.batteryVoltageV)}
              unit="V"
              timestamp={metricTimestamps.batteryVoltageV || lastPacketAt}
            />
            <MetricCard
              title="Corriente Entregada"
              value={formatMetric(metrics.deliveredCurrentA)}
              unit="A"
              timestamp={metricTimestamps.deliveredCurrentA || lastPacketAt}
            />
            <MetricCard
              title="Potencia"
              value={formatMetric(metrics.powerW)}
              unit="W"
              timestamp={metricTimestamps.powerW || lastPacketAt}
            />
            <MetricCard
              title="RPM Electricas"
              value={formatMetric(metrics.electricalRpm, 0)}
              unit="rpm"
              timestamp={metricTimestamps.electricalRpm || lastPacketAt}
            />
            <MetricCard
              title="Velocidad"
              value={formatMetric(metrics.speedKmh)}
              unit="km/h"
              timestamp={metricTimestamps.speedKmh || lastPacketAt}
            />
          </section>

          <section className="meta-row">
            <p>Ultimo paquete: {formatTimestamp(lastPacketAt)}</p>
          </section>

          <section className="stats-wrap">
            <div className="stats-head">
              <h2>Resumen de Rendimiento</h2>
              <p>Maximo historico y promedio acumulado (actualiza cada 10 s)</p>
            </div>

            <div className="stats-grid">
              {trackedMetrics.map((metric) => (
                <article className="stats-card" key={metric.key}>
                  <h3>{metric.label}</h3>
                  <dl>
                    <div>
                      <dt>Maximo</dt>
                      <dd>
                        {formatMetric(stats[metric.key]?.max, metric.decimals)} {metric.unit}
                      </dd>
                    </div>
                    <div>
                      <dt>Promedio</dt>
                      <dd>
                        {formatMetric(stats[metric.key]?.average, metric.decimals)} {metric.unit}
                      </dd>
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
    </main>
  );
}
