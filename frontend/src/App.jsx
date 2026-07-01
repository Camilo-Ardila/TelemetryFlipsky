import { Client } from '@stomp/stompjs';
import { useEffect, useMemo, useState } from 'react';

const apiBase = import.meta.env.VITE_API_BASE_URL || '';
const wsUrl = import.meta.env.VITE_WS_URL || `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;

function formatMetric(value, decimals = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '--';
  }
  return Number(value).toFixed(decimals);
}

function MetricCard({ title, value, unit }) {
  return (
    <article className="metric-card">
      <h3>{title}</h3>
      <p>
        <span>{value}</span>
        <small>{unit}</small>
      </p>
    </article>
  );
}

export default function App() {
  const [races, setRaces] = useState([]);
  const [raceCode, setRaceCode] = useState('');
  const [newRaceName, setNewRaceName] = useState('Carrera 1');
  const [newRaceCode, setNewRaceCode] = useState('RACE-001');
  const [connected, setConnected] = useState(false);
  const [lastPacketAt, setLastPacketAt] = useState(null);
  const [metrics, setMetrics] = useState({
    batteryVoltageV: null,
    deliveredCurrentA: null,
    powerW: null,
    electricalRpm: null,
    speedKmh: null
  });

  useEffect(() => {
    fetch(`${apiBase}/api/v1/races`)
      .then((res) => res.json())
      .then((data) => {
        setRaces(data);
        if (data.length > 0) {
          setRaceCode(data[0].raceCode);
        }
      })
      .catch(() => {
        setRaces([]);
      });
  }, []);

  useEffect(() => {
    if (!raceCode) {
      return;
    }

    const client = new Client({
      brokerURL: wsUrl,
      reconnectDelay: 2000
    });

    client.onConnect = () => {
      setConnected(true);
      client.subscribe(`/topic/races/${raceCode}`, (message) => {
        const payload = JSON.parse(message.body);
        const incoming = payload.metrics || {};
        setMetrics({
          batteryVoltageV: incoming.batteryVoltageV,
          deliveredCurrentA: incoming.deliveredCurrentA,
          powerW: incoming.powerW,
          electricalRpm: incoming.electricalRpm,
          speedKmh: incoming.speedKmh
        });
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

    fetch(`${apiBase}/api/v1/races`)
      .then((res) => res.json())
      .then((data) => {
        const selected = data.find((item) => item.raceCode === raceCode);
        if (!selected) {
          return;
        }

        fetch(`${apiBase}/api/v1/races/${selected.id}/latest`)
          .then((res) => res.json())
          .then((latest) => {
            if (latest.metrics) {
              setMetrics(latest.metrics);
              setLastPacketAt(latest.receivedAt || null);
            }
          })
          .catch(() => null);
      })
      .catch(() => null);

    return () => {
      client.deactivate();
    };
  }, [raceCode]);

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
    setRaces((prev) => [created, ...prev]);
    setRaceCode(created.raceCode);
  }

  return (
    <main className="app-shell">
      <header className="hero">
        <h1>Telemetry Flipsky</h1>
        <p>Panel de carrera en tiempo real</p>
      </header>

      <section className="toolbar">
        <label>
          Carrera activa
          <select value={raceCode} onChange={(e) => setRaceCode(e.target.value)}>
            {races.map((race) => (
              <option key={race.id} value={race.raceCode}>
                {race.raceCode} - {race.name}
              </option>
            ))}
          </select>
        </label>

        <div className={`status-pill ${connected ? 'ok' : 'down'}`}>{connectionLabel}</div>
      </section>

      <section className="metrics-grid">
        <MetricCard title="Voltaje Batería" value={formatMetric(metrics.batteryVoltageV)} unit="V" />
        <MetricCard title="Corriente Entregada" value={formatMetric(metrics.deliveredCurrentA)} unit="A" />
        <MetricCard title="Potencia" value={formatMetric(metrics.powerW)} unit="W" />
        <MetricCard title="RPM Eléctricas" value={formatMetric(metrics.electricalRpm, 0)} unit="rpm" />
        <MetricCard title="Velocidad" value={formatMetric(metrics.speedKmh)} unit="km/h" />
      </section>

      <section className="meta-row">
        <p>Último paquete: {lastPacketAt ? new Date(lastPacketAt).toLocaleString() : 'Sin datos'}</p>
      </section>

      <section className="race-form-wrap">
        <h2>Nueva carrera</h2>
        <form className="race-form" onSubmit={createRace}>
          <input value={newRaceCode} onChange={(e) => setNewRaceCode(e.target.value)} placeholder="Código" required />
          <input value={newRaceName} onChange={(e) => setNewRaceName(e.target.value)} placeholder="Nombre" required />
          <button type="submit">Crear carrera</button>
        </form>
      </section>
    </main>
  );
}
