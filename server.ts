import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { createSeedState } from './src/data/seedState';
import { recommendOptimalChannel, validateHostOrIp } from './src/utils/wifiPhysics';
import type {
  ConnectedDevice,
  FloorplanNode,
  FloorplanWall,
  RouterConfig,
  SystemStatePayload,
} from './src/types/wifi';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.data');
const STATE_FILE = path.join(DATA_DIR, 'network-state.json');

function loadState(): SystemStatePayload {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as SystemStatePayload;
      if (parsed && Array.isArray(parsed.networks) && Array.isArray(parsed.devices) && parsed.routerConfig) {
        return parsed;
      }
    }
  } catch {
    // Fallback to seed state if corrupted
  }
  const initial = createSeedState();
  saveState(initial);
  return initial;
}

function saveState(state: SystemStatePayload): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to persist network state:', err);
  }
}

function syncManagedNetworksWithConfig(state: SystemStatePayload): void {
  const cfg = state.routerConfig;
  const txBoost = cfg.txPowerPercent === 100 ? 0 : cfg.txPowerPercent === 75 ? -3 : cfg.txPowerPercent === 50 ? -6 : -10;
  state.networks = state.networks.map((n) => {
    if (!n.isManaged) return n;
    if (n.band === '2.4GHz') {
      return {
        ...n,
        ssid: cfg.primarySsid,
        channel: cfg.band24Channel,
        widthMHz: cfg.width24,
        security: cfg.security,
        wpsEnabled: cfg.wpsEnabled,
        rssiDbm: -38 + txBoost,
        lastSeen: 'الآن',
      };
    }
    return {
      ...n,
      ssid: cfg.primarySsid,
      channel: cfg.band5Channel,
      widthMHz: cfg.width5,
      security: cfg.security,
      wpsEnabled: cfg.wpsEnabled,
      rssiDbm: -42 + txBoost,
      lastSeen: 'الآن',
    };
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  let state = loadState();

  app.get('/api/state', (_req, res) => {
    res.json(state);
  });

  app.post('/api/scan', (_req, res) => {
    // Simulate realistic RF RSSI micro-fluctuation and refresh timestamps
    state = {
      ...state,
      lastScanAt: new Date().toISOString(),
      networks: state.networks.map((net) => {
        if (net.isManaged) {
          return { ...net, lastSeen: 'الآن' };
        }
        const delta = Math.floor(Math.random() * 5) - 2; // -2 to +2 dBm
        const nextRssi = Math.max(-92, Math.min(-34, net.rssiDbm + delta));
        return {
          ...net,
          rssiDbm: nextRssi,
          lastSeen: 'الآن',
        };
      }),
      devices: state.devices.map((dev) => {
        if (dev.status === 'blocked') {
          return { ...dev, downloadMbps: 0, uploadMbps: 0 };
        }
        const factor = 0.88 + Math.random() * 0.24;
        let dl = Number((dev.downloadMbps * factor).toFixed(1));
        if (dev.bandwidthCapMbps !== null && dl > dev.bandwidthCapMbps) {
          dl = dev.bandwidthCapMbps;
        }
        return {
          ...dev,
          downloadMbps: dl,
        };
      }),
    };
    syncManagedNetworksWithConfig(state);
    saveState(state);
    res.json(state);
  });

  app.patch('/api/router', (req, res) => {
    const incoming = req.body as Partial<RouterConfig>;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'بيانات الإعدادات غير صالحة' });
      return;
    }

    const nextConfig: RouterConfig = {
      ...state.routerConfig,
      ...incoming,
    };

    if (!nextConfig.primarySsid || nextConfig.primarySsid.trim().length === 0) {
      res.status(400).json({ error: 'اسم الشبكة الرئيسية مطلوب' });
      return;
    }

    state = {
      ...state,
      routerConfig: nextConfig,
    };
    syncManagedNetworksWithConfig(state);
    saveState(state);
    res.json(state);
  });

  app.post('/api/optimize-channel', (req, res) => {
    const band = (req.body?.band as '2.4GHz' | '5GHz' | 'both') || 'both';
    const nextConfig = { ...state.routerConfig };
    const recommendations: Record<string, { channel: number; score: number }> = {};

    if (band === '2.4GHz' || band === 'both') {
      const rec24 = recommendOptimalChannel(state.networks, '2.4GHz', nextConfig.width24);
      nextConfig.band24Channel = rec24.channel;
      recommendations['2.4GHz'] = { channel: rec24.channel, score: rec24.interferenceScore };
    }
    if (band === '5GHz' || band === 'both') {
      const rec5 = recommendOptimalChannel(state.networks, '5GHz', nextConfig.width5);
      nextConfig.band5Channel = rec5.channel;
      recommendations['5GHz'] = { channel: rec5.channel, score: rec5.interferenceScore };
    }

    state = {
      ...state,
      routerConfig: nextConfig,
    };
    syncManagedNetworksWithConfig(state);
    saveState(state);
    res.json({ state, recommendations });
  });

  app.patch('/api/devices/:id', (req, res) => {
    const { id } = req.params;
    const patch = req.body as Partial<ConnectedDevice>;
    const exists = state.devices.some((d) => d.id === id);
    if (!exists) {
      res.status(404).json({ error: 'الجهاز غير موجود' });
      return;
    }

    state = {
      ...state,
      devices: state.devices.map((dev) => {
        if (dev.id !== id) return dev;
        const updated: ConnectedDevice = {
          ...dev,
          ...patch,
        };
        if (updated.status === 'blocked') {
          updated.downloadMbps = 0;
          updated.uploadMbps = 0;
        } else if (updated.bandwidthCapMbps !== null && updated.bandwidthCapMbps > 0) {
          updated.status = 'throttled';
          updated.downloadMbps = Math.min(dev.downloadMbps || 12.5, updated.bandwidthCapMbps);
        } else if (updated.bandwidthCapMbps === null && patch.status !== 'blocked') {
          updated.status = 'connected';
          if (updated.downloadMbps === 0) {
            updated.downloadMbps = 14.2;
            updated.uploadMbps = 3.1;
          }
        }
        return updated;
      }),
    };
    saveState(state);
    res.json(state);
  });

  app.post('/api/devices', (req, res) => {
    const { name, mac, ip, band, status } = req.body as Partial<ConnectedDevice>;
    if (!name || !mac) {
      res.status(400).json({ error: 'اسم الجهاز وعنوان MAC مطلوبان' });
      return;
    }
    const newDevice: ConnectedDevice = {
      id: `dev-${Date.now()}`,
      name: name.trim(),
      hostname: `device-${Date.now().toString().slice(-4)}.local`,
      ip: ip?.trim() || `192.168.1.${Math.floor(100 + Math.random() * 120)}`,
      mac: mac.trim().toUpperCase(),
      deviceType: 'iot',
      band: band === '5GHz' ? '5GHz' : '2.4GHz',
      rssiDbm: -62,
      downloadMbps: status === 'blocked' ? 0 : 8.4,
      uploadMbps: status === 'blocked' ? 0 : 1.9,
      bandwidthCapMbps: null,
      priority: 'normal',
      status: status === 'blocked' ? 'blocked' : 'connected',
      isGuest: false,
      connectedMinutes: 1,
    };
    state = {
      ...state,
      devices: [newDevice, ...state.devices],
    };
    saveState(state);
    res.status(201).json(state);
  });

  app.patch('/api/networks/:id/pin', (req, res) => {
    const { id } = req.params;
    state = {
      ...state,
      networks: state.networks.map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n)),
    };
    saveState(state);
    res.json(state);
  });

  app.put('/api/floorplan', (req, res) => {
    const { nodes, walls } = req.body as {
      nodes?: FloorplanNode[];
      walls?: FloorplanWall[];
    };
    state = {
      ...state,
      floorplanNodes: Array.isArray(nodes) ? nodes : state.floorplanNodes,
      floorplanWalls: Array.isArray(walls) ? walls : state.floorplanWalls,
    };
    saveState(state);
    res.json(state);
  });

  app.post('/api/reset', (_req, res) => {
    state = createSeedState();
    saveState(state);
    res.json(state);
  });

  // Real local OS network interfaces telemetry
  app.get('/api/diagnostics/interfaces', (_req, res) => {
    const rawIfaces = os.networkInterfaces();
    const interfaces = Object.entries(rawIfaces).flatMap(([name, addrs]) =>
      (addrs || []).map((addr) => ({
        name,
        address: addr.address,
        netmask: addr.netmask,
        family: addr.family,
        mac: addr.mac,
        internal: addr.internal,
      }))
    );
    res.json({
      hostname: os.hostname(),
      platform: os.platform(),
      uptimeSeconds: Math.round(os.uptime()),
      interfaces,
    });
  });

  // Safe DNS & TCP reachability probe (no shell exec)
  app.get('/api/diagnostics/probe', async (req, res) => {
    const host = String(req.query.host || '').trim();
    const portNum = Number(req.query.port || 443);

    if (!validateHostOrIp(host)) {
      res.status(400).json({ error: 'اسم النطاق أو عنوان IP غير صالح' });
      return;
    }

    const start = performance.now();
    let resolvedIp = host;
    let dnsLatencyMs = 0;

    try {
      const dnsStart = performance.now();
      const lookup = await dns.lookup(host);
      resolvedIp = lookup.address;
      dnsLatencyMs = Math.round((performance.now() - dnsStart) * 10) / 10;
    } catch {
      res.json({
        host,
        reachable: false,
        resolvedIp: null,
        dnsLatencyMs: null,
        tcpLatencyMs: null,
        note: 'تعذر تحليل اسم النطاق عبر DNS (قد تكون البيئة معزولة عن الإنترنت).',
      });
      return;
    }

    const tcpLatencyMs = await new Promise<number | null>((resolve) => {
      const tcpStart = performance.now();
      const socket = new net.Socket();
      socket.setTimeout(2500);
      socket.once('connect', () => {
        const ms = Math.round((performance.now() - tcpStart) * 10) / 10;
        socket.destroy();
        resolve(ms);
      });
      socket.once('timeout', () => {
        socket.destroy();
        resolve(null);
      });
      socket.once('error', () => {
        socket.destroy();
        resolve(null);
      });
      socket.connect(Number.isFinite(portNum) && portNum > 0 && portNum <= 65535 ? portNum : 443, resolvedIp);
    });

    const totalMs = Math.round((performance.now() - start) * 10) / 10;
    res.json({
      host,
      resolvedIp,
      port: portNum,
      reachable: tcpLatencyMs !== null,
      dnsLatencyMs,
      tcpLatencyMs,
      totalMs,
    });
  });

  // Real HTTP Speedtest & RTT measurement endpoints
  app.get('/api/speedtest/ping', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ts: Date.now() });
  });

  const downloadPayload = Buffer.alloc(2 * 1024 * 1024, 0x5a);
  app.get('/api/speedtest/download', (req, res) => {
    const requestedMb = Math.min(8, Math.max(1, Number(req.query.mb || 2)));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/octet-stream');
    if (requestedMb <= 2) {
      res.send(downloadPayload.subarray(0, requestedMb * 1024 * 1024));
      return;
    }
    const chunks = Math.ceil(requestedMb / 2);
    for (let i = 0; i < chunks; i++) {
      res.write(downloadPayload);
    }
    res.end();
  });

  app.post('/api/speedtest/upload', express.raw({ limit: '10mb', type: '*/*' }), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const bytes = Buffer.isBuffer(req.body) ? req.body.length : 0;
    res.json({ receivedBytes: bytes, ts: Date.now() });
  });

  const port = Number(process.env.PORT || 3000);
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Madar Wi-Fi server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
