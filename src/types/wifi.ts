export type WifiBand = '2.4GHz' | '5GHz';
export type ChannelWidth = 20 | 40 | 80 | 160;
export type SecurityProtocol = 'WPA3-SAE' | 'WPA2/WPA3' | 'WPA2-PSK' | 'WEP' | 'Open';

export interface SurroundingNetwork {
  id: string;
  ssid: string;
  bssid: string;
  band: WifiBand;
  channel: number;
  widthMHz: ChannelWidth;
  rssiDbm: number;
  noiseDbm: number;
  security: SecurityProtocol;
  wpsEnabled: boolean;
  vendor: string;
  isHidden: boolean;
  isManaged: boolean;
  distanceMeters: number;
  lastSeen: string;
  pinned?: boolean;
}

export type DeviceType = 'phone' | 'laptop' | 'tv' | 'iot' | 'console';
export type DevicePriority = 'high' | 'normal' | 'low';
export type DeviceStatus = 'connected' | 'throttled' | 'blocked';

export interface ConnectedDevice {
  id: string;
  name: string;
  hostname: string;
  ip: string;
  mac: string;
  deviceType: DeviceType;
  band: WifiBand;
  rssiDbm: number;
  downloadMbps: number;
  uploadMbps: number;
  bandwidthCapMbps: number | null;
  priority: DevicePriority;
  status: DeviceStatus;
  isGuest: boolean;
  connectedMinutes: number;
  vendor?: string;
  latencyMs?: number;
  openPorts?: number[];
  isGateway?: boolean;
  isSelf?: boolean;
}

export interface RealMeasuredPoint {
  id: string;
  x: number;
  y: number;
  rssiDbm: number;
  ssid: string;
  measuredAt: string;
}

export interface RouterConfig {
  primarySsid: string;
  primaryPassword: string;
  guestEnabled: boolean;
  guestSsid: string;
  guestPassword: string;
  guestIsolated: boolean;
  security: SecurityProtocol;
  wpsEnabled: boolean;
  band24Channel: number;
  band5Channel: number;
  width24: 20 | 40;
  width5: 20 | 40 | 80 | 160;
  txPowerPercent: 25 | 50 | 75 | 100;
  bandSteering: boolean;
  dnsPrimary: string;
  dnsSecondary: string;
}

export interface FloorplanNode {
  id: string;
  label: string;
  type: 'router' | 'repeater';
  x: number;
  y: number;
  txPowerDbm: number;
  band: WifiBand;
}

export type WallMaterial = 'concrete' | 'brick' | 'drywall' | 'glass';

export interface FloorplanWall {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  material: WallMaterial;
}

export interface SecurityFinding {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  description: string;
  targetSsid?: string;
  actionLabel?: string;
  fixKey?: 'enable_wpa3' | 'disable_wps' | 'isolate_guest' | 'strengthen_password' | 'switch_channel';
}

export interface SystemStatePayload {
  networks: SurroundingNetwork[];
  devices: ConnectedDevice[];
  routerConfig: RouterConfig;
  floorplanNodes: FloorplanNode[];
  floorplanWalls: FloorplanWall[];
  lastScanAt: string;
}
