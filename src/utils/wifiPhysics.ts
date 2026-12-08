import type {
  ChannelWidth,
  FloorplanNode,
  FloorplanWall,
  RouterConfig,
  SecurityFinding,
  SecurityProtocol,
  SurroundingNetwork,
  WallMaterial,
  WifiBand,
} from '../types/wifi';

export const CHANNELS_24GHZ = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
export const NON_OVERLAPPING_24GHZ = [1, 6, 11] as const;
export const CHANNELS_5GHZ = [36, 40, 44, 48, 52, 56, 60, 64, 149, 153, 157, 161, 165] as const;

export function rssiToQualityPercent(rssiDbm: number): number {
  if (rssiDbm >= -30) return 100;
  if (rssiDbm <= -95) return 0;
  return Math.round(((rssiDbm + 95) / 65) * 100);
}

export function rssiLabelAr(rssiDbm: number): 'ممتازة' | 'جيدة' | 'متوسطة' | 'ضعيفة' {
  if (rssiDbm >= -55) return 'ممتازة';
  if (rssiDbm >= -67) return 'جيدة';
  if (rssiDbm >= -78) return 'متوسطة';
  return 'ضعيفة';
}

export function channelToCenterFreqMHz(band: WifiBand, channel: number): number {
  if (band === '2.4GHz') {
    if (channel === 14) return 2484;
    return 2412 + (channel - 1) * 5;
  }
  return 5000 + channel * 5;
}

export function calculateChannelInterference(
  networks: SurroundingNetwork[],
  band: WifiBand,
  candidateChannel: number,
  widthMHz: ChannelWidth,
  ignoreManagedId?: string
): { score: number; overlappingCount: number; coChannelCount: number } {
  const candidateFreq = channelToCenterFreqMHz(band, candidateChannel);
  const candidateHalfSpan = widthMHz / 2;

  let interferenceWeight = 0;
  let overlappingCount = 0;
  let coChannelCount = 0;

  for (const net of networks) {
    if (net.band !== band) continue;
    if (ignoreManagedId && net.id === ignoreManagedId) continue;
    if (net.isManaged && !ignoreManagedId) continue;

    const netFreq = channelToCenterFreqMHz(band, net.channel);
    const netHalfSpan = net.widthMHz / 2;
    const distanceMHz = Math.abs(candidateFreq - netFreq);
    const combinedHalfSpan = candidateHalfSpan + netHalfSpan;

    if (distanceMHz < combinedHalfSpan) {
      const overlapRatio = Math.min(1, (combinedHalfSpan - distanceMHz) / Math.max(10, candidateHalfSpan));
      // Strong signal (-40 dBm) contributes much more interference than weak signal (-88 dBm)
      const signalFactor = Math.max(0.1, (net.rssiDbm + 95) / 60);
      interferenceWeight += overlapRatio * signalFactor * 30;
      overlappingCount += 1;
      if (net.channel === candidateChannel) {
        coChannelCount += 1;
      }
    }
  }

  const score = Math.min(100, Math.round(interferenceWeight));
  return { score, overlappingCount, coChannelCount };
}

export function recommendOptimalChannel(
  networks: SurroundingNetwork[],
  band: WifiBand,
  widthMHz: ChannelWidth,
  ignoreManagedId?: string
): {
  channel: number;
  interferenceScore: number;
  overlappingCount: number;
  candidates: Array<{ channel: number; score: number; overlappingCount: number }>;
} {
  const pool =
    band === '2.4GHz'
      ? [...NON_OVERLAPPING_24GHZ]
      : [36, 40, 44, 48, 149, 153, 157, 161];

  const evaluated = pool.map((ch) => {
    const res = calculateChannelInterference(networks, band, ch, widthMHz, ignoreManagedId);
    return {
      channel: ch,
      score: res.score,
      overlappingCount: res.overlappingCount,
    };
  });

  evaluated.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return a.overlappingCount - b.overlappingCount;
  });

  const best = evaluated[0];
  return {
    channel: best.channel,
    interferenceScore: best.score,
    overlappingCount: best.overlappingCount,
    candidates: evaluated,
  };
}

function escapeWifiField(value: string): string {
  return value.replace(/([\\;,:"'])/g, '\\$1');
}

export function formatWifiQrPayload(
  ssid: string,
  password: string,
  security: SecurityProtocol,
  isHidden = false
): string {
  const escapedSsid = escapeWifiField(ssid);
  if (security === 'Open') {
    return `WIFI:T:nopass;S:${escapedSsid};H:${isHidden ? 'true' : 'false'};;`;
  }
  const authType = security === 'WEP' ? 'WEP' : 'WPA';
  const escapedPassword = escapeWifiField(password);
  return `WIFI:T:${authType};S:${escapedSsid};P:${escapedPassword};H:${isHidden ? 'true' : 'false'};;`;
}

export function wallAttenuationDb(material: WallMaterial): number {
  switch (material) {
    case 'concrete':
      return 12;
    case 'brick':
      return 8;
    case 'drywall':
      return 3.5;
    case 'glass':
      return 2;
  }
}

export function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);

  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

export function computePointRssiDbm(
  x: number,
  y: number,
  nodes: FloorplanNode[],
  walls: FloorplanWall[],
  scaleMetersPerPx = 0.055,
  bandFilter?: WifiBand
): number {
  const activeNodes = bandFilter ? nodes.filter((n) => n.band === bandFilter) : nodes;
  if (activeNodes.length === 0) return -95;

  let strongestRssi = -100;

  for (const node of activeNodes) {
    const dxPx = x - node.x;
    const dyPx = y - node.y;
    const distanceMeters = Math.max(0.5, Math.hypot(dxPx, dyPx) * scaleMetersPerPx);

    // 1-meter reference loss: ~40 dB at 2.4GHz, ~46 dB at 5GHz
    const refLoss = node.band === '5GHz' ? 46 : 40;
    const pathLossExponent = node.band === '5GHz' ? 3.2 : 2.7;
    const freeSpaceLoss = refLoss + 10 * pathLossExponent * Math.log10(distanceMeters);

    let wallLoss = 0;
    for (const wall of walls) {
      if (segmentsIntersect(node.x, node.y, x, y, wall.x1, wall.y1, wall.x2, wall.y2)) {
        const bandFactor = node.band === '5GHz' ? 1.25 : 1.0;
        wallLoss += wallAttenuationDb(wall.material) * bandFactor;
      }
    }

    const rssi = node.txPowerDbm - freeSpaceLoss - wallLoss;
    if (rssi > strongestRssi) {
      strongestRssi = rssi;
    }
  }

  return Math.max(-95, Math.min(-25, Math.round(strongestRssi)));
}

export function runSecurityAudit(
  networks: SurroundingNetwork[],
  routerConfig: RouterConfig
): SecurityFinding[] {
  const findings: SecurityFinding[] = [];

  if (routerConfig.security === 'Open' || routerConfig.security === 'WEP' || routerConfig.security === 'WPA2-PSK') {
    findings.push({
      id: 'sec-protocol',
      severity: routerConfig.security === 'WPA2-PSK' ? 'medium' : 'high',
      title:
        routerConfig.security === 'WPA2-PSK'
          ? 'بروتوكول التشفير WPA2 قابل للترقية'
          : 'تشفير الشبكة ضعيف أو مفتوح',
      description:
        routerConfig.security === 'WPA2-PSK'
          ? 'تفعيل WPA2/WPA3 أو WPA3-SAE يوفر حماية أقوى ضد هجمات القاموس والتقاط المصافحة.'
          : 'الشبكة الحالية لا تستخدم تشفيراً حديثاً، مما يعرّض حركة البيانات للتنصت المباشر.',
      targetSsid: routerConfig.primarySsid,
      actionLabel: 'ترقية إلى WPA3',
      fixKey: 'enable_wpa3',
    });
  }

  if (routerConfig.wpsEnabled) {
    findings.push({
      id: 'sec-wps',
      severity: 'high',
      title: 'ميزة WPS مفعّلة وتشكل ثغرة',
      description: 'بروتوكول WPS PIN عرضة لهجمات التخمين السريع؛ يُوصى بتعطيله فوراً.',
      targetSsid: routerConfig.primarySsid,
      actionLabel: 'تعطيل WPS',
      fixKey: 'disable_wps',
    });
  }

  if (routerConfig.guestEnabled && !routerConfig.guestIsolated) {
    findings.push({
      id: 'sec-guest-isolation',
      severity: 'medium',
      title: 'شبكة الضيوف غير معزولة عن الشبكة المحلية',
      description: 'الأجهزة المتصلة بشبكة الضيوف يمكنها الوصول إلى أجهزتك الداخلية والطابعات.',
      targetSsid: routerConfig.guestSsid,
      actionLabel: 'تفعيل عزل الضيوف',
      fixKey: 'isolate_guest',
    });
  }

  if (routerConfig.primaryPassword.length > 0 && routerConfig.primaryPassword.length < 12) {
    findings.push({
      id: 'sec-weak-pass',
      severity: 'medium',
      title: 'طول كلمة مرور الواي فاي أقل من الموصى به',
      description: 'كلمة المرور الحالية أقل من 12 محرفاً. يُفضل استخدام عبارة مرور مركبة لرفع الأمان.',
      targetSsid: routerConfig.primarySsid,
      actionLabel: 'تعزيز كلمة المرور',
      fixKey: 'strengthen_password',
    });
  }

  // Evil Twin / duplicate SSID detection from surrounding scan
  const primaryMatches = networks.filter(
    (n) => !n.isManaged && n.ssid.trim().toLowerCase() === routerConfig.primarySsid.trim().toLowerCase()
  );
  for (const rogue of primaryMatches) {
    findings.push({
      id: `sec-evil-twin-${rogue.id}`,
      severity: 'high',
      title: 'تنبيه شبكة توأمية محتملة (Evil Twin)',
      description: `تم رصد نقطة بث مجاورة تحمل نفس الاسم (${rogue.ssid}) بعنوان MAC مختلف (${rogue.bssid}) بقوة ${rogue.rssiDbm} dBm.`,
      targetSsid: rogue.ssid,
    });
  }

  // Channel congestion check on 2.4GHz
  const current24Score = calculateChannelInterference(
    networks,
    '2.4GHz',
    routerConfig.band24Channel,
    routerConfig.width24
  );
  if (current24Score.score >= 45) {
    findings.push({
      id: 'perf-channel-congestion',
      severity: 'low',
      title: `ازدحام مرتفع على القناة ${routerConfig.band24Channel} في نطاق 2.4GHz`,
      description: `نسبة التداخل الحالية ${current24Score.score}% مع ${current24Score.overlappingCount} شبكة مجاورة.`,
      targetSsid: routerConfig.primarySsid,
      actionLabel: 'تحسين القناة الآن',
      fixKey: 'switch_channel',
    });
  }

  return findings;
}

export function validateHostOrIp(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 253) return false;
  // IPv4 check
  const ipv4Regex =
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  if (ipv4Regex.test(trimmed)) return true;

  // Domain / hostname check (no spaces, slashes, shell metacharacters)
  const hostRegex =
    /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])$/;
  return hostRegex.test(trimmed);
}

export function evaluatePasswordStrength(password: string): {
  score: number;
  label: string;
  entropyBits: number;
} {
  if (!password) {
    return { score: 0, label: 'غير مدخلة', entropyBits: 0 };
  }
  let charset = 0;
  if (/[a-z]/.test(password)) charset += 26;
  if (/[A-Z]/.test(password)) charset += 26;
  if (/[0-9]/.test(password)) charset += 10;
  if (/[^a-zA-Z0-9]/.test(password)) charset += 32;
  const entropyBits = Math.round(password.length * Math.log2(Math.max(2, charset)));
  const score = Math.min(100, Math.round((entropyBits / 90) * 100));
  let label = 'ضعيفة';
  if (score >= 80 && password.length >= 12) label = 'قوية جداً';
  else if (score >= 55 && password.length >= 10) label = 'جيدة';
  else if (password.length >= 8) label = 'متوسطة';
  return { score, label, entropyBits };
}

export function generateStrongWifiPassword(length = 16): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*_-';
  const arr = new Uint32Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < length; i++) arr[i] = Math.floor(Math.random() * chars.length);
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[arr[i] % chars.length];
  }
  return out;
}
