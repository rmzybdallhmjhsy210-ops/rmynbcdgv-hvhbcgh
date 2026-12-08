import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { ConnectedDevice, SurroundingNetwork } from '../types/wifi';

export interface NativeConnectionStatus {
  wifiEnabled: boolean;
  locationEnabled?: boolean;
  connected: boolean;
  ssid: string;
  bssid: string;
  rssiDbm: number;
  linkSpeedMbps: number;
  txLinkSpeedMbps?: number;
  rxLinkSpeedMbps?: number;
  wifiStandard?: string;
  frequencyMHz: number;
  channel?: number;
  ipAddress: string;
  gatewayIp: string;
  netmask: string;
  dns1: string;
  dns2: string;
}

export interface LiveTelemetrySnapshot extends NativeConnectionStatus {
  liveRxMbps: number;
  liveTxMbps: number;
  totalRxMb: number;
  totalTxMb: number;
  timestampMs: number;
}

export interface ProbeResult {
  host: string;
  resolvedIp: string | null;
  port?: number;
  reachable: boolean;
  dnsLatencyMs: number | null;
  tcpLatencyMs: number | null;
  totalMs?: number;
  note?: string;
}

export interface SpeedTestProgress {
  phase: 'ping' | 'download' | 'upload' | 'done';
  label: string;
  progress: number;
  pingMs: number;
  jitterMs: number;
  downloadMbps: number;
  uploadMbps: number;
}

export interface SpeedResult {
  internetReachable?: boolean;
  pingMs: number;
  gatewayPingMs?: number;
  jitterMs: number;
  packetLossPercent?: number;
  downloadMbps: number;
  uploadMbps: number;
  serverHost?: string;
  note?: string;
  measuredAt: string;
}

export interface SingleDeviceProbeResult {
  ip: string;
  avgLatencyMs: number;
  openPorts: number[];
  httpTitle: string;
}

export interface RouterInspectionResult {
  gatewayIp: string;
  portalUrl: string;
  serverHeader: string;
  pageTitle: string;
  detectedBrand: string;
  openPorts: number[];
  telnetExposed: boolean;
  tr069Exposed: boolean;
  httpsAvailable: boolean;
}

export interface NativeConnectResult {
  connected: boolean;
  cancelled?: boolean;
  openedWifiPanel?: boolean;
  ssid: string;
}

interface MadarWifiPluginInterface {
  ensurePermissions(): Promise<{ granted: boolean; locationEnabled?: boolean }>;
  scanSurroundingNetworks(): Promise<{
    permissionRequired: boolean;
    wifiEnabled?: boolean;
    locationEnabled?: boolean;
    networks: SurroundingNetwork[];
  }>;
  getConnectionStatus(): Promise<NativeConnectionStatus>;
  getLiveTelemetry(): Promise<LiveTelemetrySnapshot>;
  runNativeSpeedTest(): Promise<{
    internetReachable: boolean;
    pingMs: number;
    gatewayPingMs: number;
    jitterMs: number;
    packetLossPercent: number;
    downloadMbps: number;
    uploadMbps: number;
    serverHost?: string;
    note?: string;
  }>;
  scanLanDevices(): Promise<{
    devices: Array<{
      id: string;
      name: string;
      hostname: string;
      ip: string;
      mac: string;
      vendor?: string;
      deviceType?: ConnectedDevice['deviceType'];
      isGateway: boolean;
      isSelf: boolean;
      latencyMs: number;
      openPorts?: number[];
    }>;
    gatewayIp: string;
    localIp: string;
  }>;
  probeSingleDevice(options: { ip: string }): Promise<SingleDeviceProbeResult>;
  inspectRouterGateway(options: { gatewayIp?: string }): Promise<RouterInspectionResult>;
  probeHost(options: { host: string; port: number }): Promise<ProbeResult>;
  openSystemWifiSettings(): Promise<void>;
  openLocationSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
  openRouterGateway(options: { gatewayIp: string }): Promise<void>;
  connectToNetwork(options: {
    ssid: string;
    password?: string;
    security?: string;
  }): Promise<NativeConnectResult>;
  addListener(
    eventName: 'speedTestProgress',
    listenerFunc: (event: SpeedTestProgress) => void
  ): Promise<PluginListenerHandle>;
}

const MadarWifi = registerPlugin<MadarWifiPluginInterface>('MadarWifi');

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function ensureWifiPermissions(): Promise<{
  granted: boolean;
  locationEnabled: boolean;
}> {
  if (!isNativeAndroid()) return { granted: true, locationEnabled: true };
  const res = await MadarWifi.ensurePermissions();
  return {
    granted: Boolean(res.granted),
    locationEnabled: res.locationEnabled !== false,
  };
}

export async function scanNativeNetworks(): Promise<{
  permissionRequired: boolean;
  wifiEnabled: boolean;
  locationEnabled: boolean;
  networks: SurroundingNetwork[];
}> {
  if (!isNativeAndroid()) {
    return { permissionRequired: false, wifiEnabled: true, locationEnabled: true, networks: [] };
  }
  const res = await MadarWifi.scanSurroundingNetworks();
  return {
    permissionRequired: Boolean(res.permissionRequired),
    wifiEnabled: res.wifiEnabled !== false,
    locationEnabled: res.locationEnabled !== false,
    networks: res.networks || [],
  };
}

export async function getNativeConnectionStatus(): Promise<NativeConnectionStatus | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await MadarWifi.getConnectionStatus();
  } catch {
    return null;
  }
}

export async function getLiveNativeTelemetry(): Promise<LiveTelemetrySnapshot | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await MadarWifi.getLiveTelemetry();
  } catch {
    return null;
  }
}

export async function scanNativeLanDevices(): Promise<{
  devices: ConnectedDevice[];
  gatewayIp: string;
  localIp: string;
}> {
  const res = await MadarWifi.scanLanDevices();
  const mapped: ConnectedDevice[] = (res.devices || []).map((item) => ({
    id: item.id,
    name: item.name,
    hostname: item.hostname,
    ip: item.ip,
    mac: item.mac,
    vendor: item.vendor || '',
    deviceType: item.deviceType || (item.isGateway ? 'iot' : item.isSelf ? 'phone' : 'laptop'),
    band: '5GHz',
    rssiDbm: item.isSelf ? -36 : -54,
    downloadMbps: 0,
    uploadMbps: 0,
    bandwidthCapMbps: null,
    priority: item.isGateway || item.isSelf ? 'high' : 'normal',
    status: 'connected',
    isGuest: false,
    connectedMinutes: 1,
    latencyMs: item.latencyMs || 0,
    openPorts: item.openPorts || [],
    isGateway: item.isGateway,
    isSelf: item.isSelf,
  }));
  return {
    devices: mapped,
    gatewayIp: res.gatewayIp || '192.168.1.1',
    localIp: res.localIp || '',
  };
}

export async function probeSingleLanDevice(ip: string): Promise<SingleDeviceProbeResult> {
  if (!isNativeAndroid()) {
    const res = await probeHostAuto(ip, 80);
    return {
      ip,
      avgLatencyMs: res.tcpLatencyMs ?? 0,
      openPorts: res.reachable ? [80] : [],
      httpTitle: '',
    };
  }
  return MadarWifi.probeSingleDevice({ ip });
}

export async function inspectGatewayRouter(gatewayIp?: string): Promise<RouterInspectionResult> {
  if (!isNativeAndroid()) {
    const target = gatewayIp || '192.168.1.1';
    return {
      gatewayIp: target,
      portalUrl: `http://${target}`,
      serverHeader: '',
      pageTitle: 'بوابة الراوتر المحلية',
      detectedBrand: 'Local Gateway',
      openPorts: [80],
      telnetExposed: false,
      tr069Exposed: false,
      httpsAvailable: false,
    };
  }
  return MadarWifi.inspectRouterGateway({ gatewayIp });
}

export async function openSystemWifiSettings(): Promise<void> {
  if (isNativeAndroid()) {
    await MadarWifi.openSystemWifiSettings();
  }
}

export async function openLocationSettings(): Promise<void> {
  if (isNativeAndroid()) {
    await MadarWifi.openLocationSettings();
  }
}

export async function openAppSettings(): Promise<void> {
  if (isNativeAndroid()) {
    await MadarWifi.openAppSettings();
  }
}

export async function openRouterGateway(gatewayIp: string): Promise<void> {
  const target = gatewayIp && gatewayIp !== '0.0.0.0' ? gatewayIp : '192.168.1.1';
  if (isNativeAndroid()) {
    await MadarWifi.openRouterGateway({ gatewayIp: target });
    return;
  }
  const a = document.createElement('a');
  a.href = target.startsWith('http') ? target : `http://${target}`;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.click();
}

export async function connectToNativeWifi(
  ssid: string,
  password?: string,
  security?: string
): Promise<NativeConnectResult> {
  if (!isNativeAndroid()) return { connected: false, ssid };
  return MadarWifi.connectToNetwork({
    ssid,
    password: password || '',
    security: security || 'WPA2-PSK',
  });
}

export async function probeHostAuto(host: string, port: number): Promise<ProbeResult> {
  if (isNativeAndroid()) {
    return MadarWifi.probeHost({ host, port });
  }
  const res = await fetch(
    `/api/diagnostics/probe?host=${encodeURIComponent(host)}&port=${encodeURIComponent(String(port))}`
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'فشل فحص الاتصال');
  }
  return data as ProbeResult;
}

export async function runAutoSpeedTest(
  onPhase?: (phase: string) => void,
  onProgress?: (progress: SpeedTestProgress) => void
): Promise<SpeedResult> {
  if (!isNativeAndroid()) {
    onPhase?.('قياس زمن الاستجابة (RTT)...');
    const pings: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      await fetch(`/api/speedtest/ping?i=${i}&t=${Date.now()}`, { cache: 'no-store' });
      pings.push(performance.now() - t0);
    }
    const avgPing = Math.round((pings.reduce((a, b) => a + b, 0) / pings.length) * 10) / 10;
    const jitter =
      Math.round(
        (pings.slice(1).reduce((acc, v, idx) => acc + Math.abs(v - pings[idx]), 0) /
          Math.max(1, pings.length - 1)) *
          10
      ) / 10;

    onProgress?.({
      phase: 'download',
      label: 'قياس سرعة التحميل الفعلية...',
      progress: 30,
      pingMs: avgPing,
      jitterMs: jitter,
      downloadMbps: 0,
      uploadMbps: 0,
    });

    onPhase?.('قياس سرعة التحميل الفعلية...');
    const dlStart = performance.now();
    const dlRes = await fetch(`/api/speedtest/download?mb=4&t=${Date.now()}`, {
      cache: 'no-store',
    });
    const dlBuf = await dlRes.arrayBuffer();
    const dlSec = Math.max(0.001, (performance.now() - dlStart) / 1000);
    const downloadMbps = Math.round(((dlBuf.byteLength * 8) / (dlSec * 1_000_000)) * 10) / 10;

    onProgress?.({
      phase: 'upload',
      label: 'قياس سرعة الرفع الفعلية...',
      progress: 65,
      pingMs: avgPing,
      jitterMs: jitter,
      downloadMbps,
      uploadMbps: 0,
    });

    onPhase?.('قياس سرعة الرفع الفعلية...');
    const uploadBytes = new Uint8Array(2 * 1024 * 1024);
    const ulStart = performance.now();
    const ulRes = await fetch('/api/speedtest/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: uploadBytes,
    });
    if (!ulRes.ok) throw new Error('فشل اختبار الرفع');
    const ulSec = Math.max(0.001, (performance.now() - ulStart) / 1000);
    const uploadMbps = Math.round(((uploadBytes.byteLength * 8) / (ulSec * 1_000_000)) * 10) / 10;

    onProgress?.({
      phase: 'done',
      label: 'اكتمل القياس',
      progress: 100,
      pingMs: avgPing,
      jitterMs: jitter,
      downloadMbps,
      uploadMbps,
    });

    return {
      internetReachable: true,
      pingMs: avgPing,
      jitterMs: jitter,
      packetLossPercent: 0,
      downloadMbps,
      uploadMbps,
      measuredAt: new Date().toLocaleTimeString('ar-EG'),
    };
  }

  let handle: PluginListenerHandle | null = null;
  try {
    handle = await MadarWifi.addListener('speedTestProgress', (ev) => {
      onPhase?.(ev.label);
      onProgress?.(ev);
    });
    const result = await MadarWifi.runNativeSpeedTest();
    return {
      ...result,
      measuredAt: new Date().toLocaleTimeString('ar-EG'),
    };
  } finally {
    if (handle) {
      await handle.remove().catch(() => {});
    }
  }
}
