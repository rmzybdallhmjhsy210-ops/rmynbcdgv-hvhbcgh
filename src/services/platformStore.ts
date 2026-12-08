import type {
  ConnectedDevice,
  FloorplanNode,
  FloorplanWall,
  RouterConfig,
  SystemStatePayload,
} from '../types/wifi';
import { channelToCenterFreqMHz, recommendOptimalChannel } from '../utils/wifiPhysics';
import {
  ensureWifiPermissions,
  getNativeConnectionStatus,
  isNativeAndroid,
  scanNativeLanDevices,
  scanNativeNetworks,
  type NativeConnectionStatus,
} from './madarWifiBridge';

const APK_LEGACY_STORAGE_KEY = 'madar_wifi_apk_state_v1';
const APK_STORAGE_KEY = 'madar_wifi_apk_state_v2';

export interface LoadedRuntimeState {
  state: SystemStatePayload;
  nativeConnection: NativeConnectionStatus | null;
  permissionRequired: boolean;
  locationRequired: boolean;
  wifiDisabled: boolean;
}

function createRealApkInitialState(): SystemStatePayload {
  return {
    lastScanAt: new Date().toISOString(),
    networks: [],
    devices: [],
    routerConfig: {
      primarySsid: 'غير متصل بشبكة',
      primaryPassword: '',
      security: 'WPA2/WPA3',
      band24Channel: 6,
      band5Channel: 36,
      width24: 20,
      width5: 80,
      txPowerPercent: 100,
      wpsEnabled: false,
      bandSteering: true,
      guestEnabled: false,
      guestSsid: 'Guest_WiFi',
      guestPassword: '',
      guestIsolated: true,
      dnsPrimary: '1.1.1.1',
      dnsSecondary: '8.8.8.8',
    },
    floorplanNodes: [
      { id: 'ap-main', label: 'الراوتر الرئيسي', type: 'router', x: 240, y: 210, txPowerDbm: 20, band: '5GHz' },
    ],
    floorplanWalls: [
      { id: 'wall-1', x1: 140, y1: 110, x2: 620, y2: 110, material: 'concrete' },
      { id: 'wall-2', x1: 380, y1: 110, x2: 380, y2: 350, material: 'brick' },
    ],
  };
}

function readApkPreferencesOnly(): SystemStatePayload {
  try {
    localStorage.removeItem(APK_LEGACY_STORAGE_KEY);
    const raw = localStorage.getItem(APK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SystemStatePayload;
      if (parsed && parsed.routerConfig && Array.isArray(parsed.floorplanNodes)) {
        return {
          ...parsed,
          // NEVER show stale/cached fake networks or devices before a real hardware scan
          networks: [],
          devices: [],
        };
      }
    }
  } catch {
    // Ignore parse error
  }
  const initial = createRealApkInitialState();
  saveApkState(initial);
  return initial;
}

function saveApkState(state: SystemStatePayload): void {
  try {
    // Persist user router/floorplan preferences without caching stale RF scans as real
    const sanitized: SystemStatePayload = {
      ...state,
      networks: [],
      devices: [],
    };
    localStorage.setItem(APK_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota error
  }
}

function freqToChannel(freqMHz: number): number {
  if (freqMHz === 2484) return 14;
  if (freqMHz >= 2412 && freqMHz <= 2472) return Math.round((freqMHz - 2412) / 5) + 1;
  if (freqMHz >= 5000 && freqMHz <= 5900) return Math.round((freqMHz - 5000) / 5);
  return 0;
}

function applyNativeConnectionToRouterConfig(
  config: RouterConfig,
  conn: NativeConnectionStatus | null,
  networks: SystemStatePayload['networks']
): RouterConfig {
  if (!conn || !conn.connected) return config;
  const activeChannel = conn.frequencyMHz > 0 ? freqToChannel(conn.frequencyMHz) : 0;
  const matchedNet = networks.find((n) => n.isManaged || (conn.bssid && n.bssid === conn.bssid));
  return {
    ...config,
    primarySsid: conn.ssid || config.primarySsid,
    dnsPrimary: conn.dns1 || config.dnsPrimary,
    dnsSecondary: conn.dns2 || config.dnsSecondary,
    band24Channel:
      conn.frequencyMHz > 0 && conn.frequencyMHz < 4900 && activeChannel > 0
        ? activeChannel
        : config.band24Channel,
    band5Channel:
      conn.frequencyMHz >= 4900 && activeChannel > 0
        ? activeChannel
        : config.band5Channel,
    security: matchedNet?.security || config.security,
  };
}

export async function loadInitialRuntimeState(): Promise<LoadedRuntimeState> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/state');
    if (!res.ok) throw new Error('تعذر تحميل حالة الشبكة');
    const state = (await res.json()) as SystemStatePayload;
    return {
      state,
      nativeConnection: null,
      permissionRequired: false,
      locationRequired: false,
      wifiDisabled: false,
    };
  }

  let state = readApkPreferencesOnly();

  // Proactively request real Wi-Fi/Location permissions on first Android launch
  let scan = await scanNativeNetworks();
  if (scan.permissionRequired) {
    const perm = await ensureWifiPermissions();
    if (perm.granted) {
      scan = await scanNativeNetworks();
    }
  }

  const conn = await getNativeConnectionStatus();
  let lanDevices: ConnectedDevice[] = [];
  if (conn?.connected) {
    try {
      const lan = await scanNativeLanDevices();
      lanDevices = lan.devices;
    } catch {
      lanDevices = [];
    }
  }

  state = {
    ...state,
    lastScanAt: new Date().toISOString(),
    networks: scan.networks,
    devices: lanDevices,
    routerConfig: applyNativeConnectionToRouterConfig(state.routerConfig, conn, scan.networks),
  };

  saveApkState(state);
  return {
    state,
    nativeConnection: conn,
    permissionRequired: scan.permissionRequired,
    locationRequired: !scan.locationEnabled,
    wifiDisabled: !scan.wifiEnabled,
  };
}

export async function scanEnvironmentState(current: SystemStatePayload): Promise<LoadedRuntimeState> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/scan', { method: 'POST' });
    if (!res.ok) throw new Error('فشل المسح');
    const state = (await res.json()) as SystemStatePayload;
    return {
      state,
      nativeConnection: null,
      permissionRequired: false,
      locationRequired: false,
      wifiDisabled: false,
    };
  }

  let scan = await scanNativeNetworks();
  if (scan.permissionRequired) {
    const perm = await ensureWifiPermissions();
    if (perm.granted) {
      scan = await scanNativeNetworks();
    }
  }

  const conn = await getNativeConnectionStatus();
  const nextState: SystemStatePayload = {
    ...current,
    lastScanAt: new Date().toISOString(),
    networks: scan.networks,
    routerConfig: applyNativeConnectionToRouterConfig(current.routerConfig, conn, scan.networks),
  };
  saveApkState(nextState);
  return {
    state: nextState,
    nativeConnection: conn,
    permissionRequired: scan.permissionRequired,
    locationRequired: !scan.locationEnabled,
    wifiDisabled: !scan.wifiEnabled,
  };
}

export async function scanLanDevicesState(current: SystemStatePayload): Promise<{
  state: SystemStatePayload;
  gatewayIp: string;
}> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/scan', { method: 'POST' });
    if (!res.ok) throw new Error('فشل المسح');
    const state = (await res.json()) as SystemStatePayload;
    return { state, gatewayIp: '192.168.1.1' };
  }

  const lan = await scanNativeLanDevices();
  const nextState: SystemStatePayload = {
    ...current,
    devices: lan.devices,
  };
  saveApkState(nextState);
  return { state: nextState, gatewayIp: lan.gatewayIp };
}

export async function optimizeChannelState(
  current: SystemStatePayload,
  band: '2.4GHz' | '5GHz' | 'both'
): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/optimize-channel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ band }),
    });
    if (!res.ok) throw new Error('فشل تحسين القناة');
    const data = (await res.json()) as { state: SystemStatePayload };
    return data.state;
  }

  const nextConfig = { ...current.routerConfig };
  if (band === '2.4GHz' || band === 'both') {
    nextConfig.band24Channel = recommendOptimalChannel(current.networks, '2.4GHz', nextConfig.width24).channel;
  }
  if (band === '5GHz' || band === 'both') {
    nextConfig.band5Channel = recommendOptimalChannel(current.networks, '5GHz', nextConfig.width5).channel;
  }
  const nextState = { ...current, routerConfig: nextConfig };
  saveApkState(nextState);
  return nextState;
}

export async function toggleNetworkPinState(
  current: SystemStatePayload,
  networkId: string
): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch(`/api/networks/${encodeURIComponent(networkId)}/pin`, {
      method: 'PATCH',
    });
    if (!res.ok) return current;
    return (await res.json()) as SystemStatePayload;
  }

  const nextState: SystemStatePayload = {
    ...current,
    networks: current.networks.map((n) => (n.id === networkId ? { ...n, pinned: !n.pinned } : n)),
  };
  saveApkState(nextState);
  return nextState;
}

export async function updateDeviceState(
  current: SystemStatePayload,
  id: string,
  patch: Partial<ConnectedDevice>
): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch(`/api/devices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('فشل تحديث الجهاز');
    return (await res.json()) as SystemStatePayload;
  }

  const nextState: SystemStatePayload = {
    ...current,
    devices: current.devices.map((dev) => {
      if (dev.id !== id) return dev;
      const updated: ConnectedDevice = { ...dev, ...patch };
      if (updated.status === 'blocked') {
        updated.downloadMbps = 0;
        updated.uploadMbps = 0;
      } else if (updated.bandwidthCapMbps !== null && updated.bandwidthCapMbps > 0) {
        updated.status = 'throttled';
        updated.downloadMbps = Math.min(dev.downloadMbps || 12.5, updated.bandwidthCapMbps);
      } else if (updated.bandwidthCapMbps === null && patch.status !== 'blocked') {
        updated.status = 'connected';
      }
      return updated;
    }),
  };
  saveApkState(nextState);
  return nextState;
}

export async function addDeviceState(
  current: SystemStatePayload,
  payload: {
    name: string;
    mac: string;
    ip: string;
    band: '2.4GHz' | '5GHz';
    status: 'connected' | 'blocked';
  }
): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/devices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('فشل إضافة القاعدة');
    return (await res.json()) as SystemStatePayload;
  }

  const newDevice: ConnectedDevice = {
    id: `dev-${Date.now()}`,
    name: payload.name.trim(),
    hostname: payload.ip.trim() || 'manual-rule.local',
    ip: payload.ip.trim() || '—',
    mac: payload.mac.trim().toUpperCase(),
    deviceType: 'iot',
    band: payload.band,
    rssiDbm: -60,
    downloadMbps: 0,
    uploadMbps: 0,
    bandwidthCapMbps: null,
    priority: 'normal',
    status: payload.status,
    isGuest: false,
    connectedMinutes: 1,
  };
  const nextState: SystemStatePayload = {
    ...current,
    devices: [newDevice, ...current.devices],
  };
  saveApkState(nextState);
  return nextState;
}

export async function saveRouterConfigState(
  current: SystemStatePayload,
  patch: Partial<RouterConfig>
): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/router', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('فشل حفظ الإعدادات');
    return (await res.json()) as SystemStatePayload;
  }

  const nextState: SystemStatePayload = {
    ...current,
    routerConfig: { ...current.routerConfig, ...patch },
  };
  saveApkState(nextState);
  return nextState;
}

export async function saveFloorplanState(
  current: SystemStatePayload,
  nodes: FloorplanNode[],
  walls: FloorplanWall[]
): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/floorplan', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodes, walls }),
    });
    if (!res.ok) throw new Error('فشل حفظ المخطط');
    return (await res.json()) as SystemStatePayload;
  }

  const nextState: SystemStatePayload = {
    ...current,
    floorplanNodes: nodes,
    floorplanWalls: walls,
  };
  saveApkState(nextState);
  return nextState;
}

export async function resetFactoryDefaultsState(): Promise<SystemStatePayload> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/reset', { method: 'POST' });
    if (!res.ok) throw new Error('فشل إعادة الضبط');
    return (await res.json()) as SystemStatePayload;
  }

  const fresh = createRealApkInitialState();
  saveApkState(fresh);
  const [scan, conn] = await Promise.all([scanNativeNetworks(), getNativeConnectionStatus()]);
  return {
    ...fresh,
    lastScanAt: new Date().toISOString(),
    networks: scan.networks,
    routerConfig: applyNativeConnectionToRouterConfig(fresh.routerConfig, conn, scan.networks),
  };
}

// Re-export helper to avoid unused import lint if needed
export { channelToCenterFreqMHz };
