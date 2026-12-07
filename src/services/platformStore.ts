import { createSeedState } from '../data/seedState';
import type {
  ConnectedDevice,
  FloorplanNode,
  FloorplanWall,
  RouterConfig,
  SystemStatePayload,
} from '../types/wifi';
import { recommendOptimalChannel } from '../utils/wifiPhysics';
import {
  getNativeConnectionStatus,
  isNativeAndroid,
  scanNativeLanDevices,
  scanNativeNetworks,
  type NativeConnectionStatus,
} from './madarWifiBridge';

const APK_STORAGE_KEY = 'madar_wifi_apk_state_v1';

export interface LoadedRuntimeState {
  state: SystemStatePayload;
  nativeConnection: NativeConnectionStatus | null;
  permissionRequired: boolean;
}

function readApkState(): SystemStatePayload {
  try {
    const raw = localStorage.getItem(APK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SystemStatePayload;
      if (parsed && Array.isArray(parsed.networks) && Array.isArray(parsed.devices) && parsed.routerConfig) {
        return parsed;
      }
    }
  } catch {
    // Ignore parse error
  }
  const initial = createSeedState();
  saveApkState(initial);
  return initial;
}

function saveApkState(state: SystemStatePayload): void {
  try {
    localStorage.setItem(APK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota error
  }
}

export async function loadInitialRuntimeState(): Promise<LoadedRuntimeState> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/state');
    if (!res.ok) throw new Error('تعذر تحميل حالة الشبكة');
    const state = (await res.json()) as SystemStatePayload;
    return { state, nativeConnection: null, permissionRequired: false };
  }

  let state = readApkState();
  const [conn, scan] = await Promise.all([
    getNativeConnectionStatus(),
    scanNativeNetworks(),
  ]);

  if (conn?.connected && conn.ssid) {
    state = {
      ...state,
      routerConfig: {
        ...state.routerConfig,
        primarySsid: conn.ssid,
      },
    };
  }

  if (scan.networks.length > 0) {
    state = {
      ...state,
      networks: scan.networks,
      lastScanAt: new Date().toISOString(),
    };
  }

  saveApkState(state);
  return {
    state,
    nativeConnection: conn,
    permissionRequired: scan.permissionRequired,
  };
}

export async function scanEnvironmentState(current: SystemStatePayload): Promise<LoadedRuntimeState> {
  if (!isNativeAndroid()) {
    const res = await fetch('/api/scan', { method: 'POST' });
    if (!res.ok) throw new Error('فشل المسح');
    const state = (await res.json()) as SystemStatePayload;
    return { state, nativeConnection: null, permissionRequired: false };
  }

  const [conn, scan] = await Promise.all([
    getNativeConnectionStatus(),
    scanNativeNetworks(),
  ]);

  const nextState: SystemStatePayload = {
    ...current,
    lastScanAt: new Date().toISOString(),
    networks: scan.networks.length > 0 ? scan.networks : current.networks,
    routerConfig: conn?.connected && conn.ssid
      ? { ...current.routerConfig, primarySsid: conn.ssid }
      : current.routerConfig,
  };
  saveApkState(nextState);
  return {
    state: nextState,
    nativeConnection: conn,
    permissionRequired: scan.permissionRequired,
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
    devices: lan.devices.length > 0 ? lan.devices : current.devices,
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
    hostname: `device-${Date.now().toString().slice(-4)}.local`,
    ip: payload.ip.trim() || `192.168.1.${Math.floor(100 + Math.random() * 120)}`,
    mac: payload.mac.trim().toUpperCase(),
    deviceType: 'iot',
    band: payload.band,
    rssiDbm: -62,
    downloadMbps: payload.status === 'blocked' ? 0 : 8.4,
    uploadMbps: payload.status === 'blocked' ? 0 : 1.9,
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

  const fresh = createSeedState();
  saveApkState(fresh);
  return fresh;
}
