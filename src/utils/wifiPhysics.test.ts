import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateChannelInterference,
  channelToCenterFreqMHz,
  computePointRssiDbm,
  evaluatePasswordStrength,
  formatWifiQrPayload,
  generateStrongWifiPassword,
  recommendOptimalChannel,
  rssiToQualityPercent,
  runSecurityAudit,
  validateHostOrIp,
} from './wifiPhysics';
import type { FloorplanNode, FloorplanWall, RouterConfig, SurroundingNetwork } from '../types/wifi';

const sampleNetworks: SurroundingNetwork[] = [
  {
    id: 'n1',
    ssid: 'Neighbor_One',
    bssid: 'AA:BB:CC:11:22:33',
    band: '2.4GHz',
    channel: 1,
    widthMHz: 20,
    rssiDbm: -48,
    noiseDbm: -92,
    security: 'WPA2-PSK',
    wpsEnabled: false,
    vendor: 'TP-Link',
    isHidden: false,
    isManaged: false,
    distanceMeters: 6,
    lastSeen: 'الآن',
  },
  {
    id: 'n2',
    ssid: 'Neighbor_Two',
    bssid: 'AA:BB:CC:11:22:44',
    band: '2.4GHz',
    channel: 6,
    widthMHz: 20,
    rssiDbm: -52,
    noiseDbm: -92,
    security: 'WPA2-PSK',
    wpsEnabled: false,
    vendor: 'Huawei',
    isHidden: false,
    isManaged: false,
    distanceMeters: 9,
    lastSeen: 'الآن',
  },
];

test('channelToCenterFreqMHz maps 2.4GHz and 5GHz IEEE channels accurately', () => {
  assert.equal(channelToCenterFreqMHz('2.4GHz', 1), 2412);
  assert.equal(channelToCenterFreqMHz('2.4GHz', 6), 2437);
  assert.equal(channelToCenterFreqMHz('2.4GHz', 11), 2462);
  assert.equal(channelToCenterFreqMHz('5GHz', 36), 5180);
  assert.equal(channelToCenterFreqMHz('5GHz', 149), 5745);
});

test('rssiToQualityPercent clamps boundaries and scales middle values', () => {
  assert.equal(rssiToQualityPercent(-25), 100);
  assert.equal(rssiToQualityPercent(-98), 0);
  assert.ok(rssiToQualityPercent(-55) > 55 && rssiToQualityPercent(-55) < 70);
});

test('recommendOptimalChannel selects channel 11 when channels 1 and 6 are busy', () => {
  const result = recommendOptimalChannel(sampleNetworks, '2.4GHz', 20);
  assert.equal(result.channel, 11);
  assert.equal(result.interferenceScore, 0);
  assert.equal(result.overlappingCount, 0);
});

test('calculateChannelInterference detects adjacent channel overlap in 2.4GHz', () => {
  const ch2 = calculateChannelInterference(sampleNetworks, '2.4GHz', 2, 20);
  const ch11 = calculateChannelInterference(sampleNetworks, '2.4GHz', 11, 20);
  assert.ok(ch2.score > ch11.score);
  assert.ok(ch2.overlappingCount >= 1);
});

test('formatWifiQrPayload escapes special characters properly', () => {
  assert.equal(
    formatWifiQrPayload('Home;Net', 'pass:123,4', 'WPA3-SAE', false),
    'WIFI:T:WPA;S:Home\\;Net;P:pass\\:123\\,4;H:false;;'
  );
  assert.equal(
    formatWifiQrPayload('CafeFree', '', 'Open', true),
    'WIFI:T:nopass;S:CafeFree;H:true;;'
  );
});

test('computePointRssiDbm attenuates signal across concrete walls', () => {
  const nodes: FloorplanNode[] = [
    { id: 'r1', label: 'الراوتر', type: 'router', x: 100, y: 100, txPowerDbm: 20, band: '2.4GHz' },
  ];
  const openRssi = computePointRssiDbm(250, 100, nodes, [], 0.03);
  const walls: FloorplanWall[] = [
    { id: 'w1', x1: 175, y1: 40, x2: 175, y2: 180, material: 'concrete' },
  ];
  const walledRssi = computePointRssiDbm(250, 100, nodes, walls, 0.03);
  assert.ok(openRssi - walledRssi >= 10);
});

test('runSecurityAudit flags WPS, weak encryption, and Evil Twin SSIDs', () => {
  const config: RouterConfig = {
    primarySsid: 'Neighbor_One',
    primaryPassword: 'short',
    guestEnabled: true,
    guestSsid: 'Guest_Net',
    guestPassword: 'guestpassword123',
    guestIsolated: false,
    security: 'WPA2-PSK',
    wpsEnabled: true,
    band24Channel: 1,
    band5Channel: 36,
    width24: 20,
    width5: 80,
    txPowerPercent: 100,
    bandSteering: true,
    dnsPrimary: '1.1.1.1',
    dnsSecondary: '8.8.8.8',
  };
  const findings = runSecurityAudit(sampleNetworks, config);
  const ids = findings.map((f) => f.id);
  assert.ok(ids.includes('sec-protocol'));
  assert.ok(ids.includes('sec-wps'));
  assert.ok(ids.includes('sec-guest-isolation'));
  assert.ok(ids.includes('sec-weak-pass'));
  assert.ok(ids.some((id) => id.startsWith('sec-evil-twin-')));
});

test('validateHostOrIp rejects injection characters and accepts valid hosts/IPs', () => {
  assert.equal(validateHostOrIp('1.1.1.1'), true);
  assert.equal(validateHostOrIp('google.com'), true);
  assert.equal(validateHostOrIp('192.168.1.1'), true);
  assert.equal(validateHostOrIp('google.com; rm -rf /'), false);
  assert.equal(validateHostOrIp('999.999.1.1'), false);
  assert.equal(validateHostOrIp(''), false);
});

test('evaluatePasswordStrength and generateStrongWifiPassword enforce strong entropy', () => {
  const empty = evaluatePasswordStrength('');
  assert.equal(empty.score, 0);
  const weak = evaluatePasswordStrength('12345');
  assert.ok(weak.score < 50);

  const generated = generateStrongWifiPassword(18);
  assert.equal(generated.length, 18);
  const strong = evaluatePasswordStrength(generated);
  assert.ok(strong.score >= 80);
  assert.ok(strong.entropyBits >= 80);
});
