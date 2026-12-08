import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ExternalLink,
  Gauge,
  Network,
  Play,
  Radio,
  Router,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { rssiLabelAr, rssiToQualityPercent, validateHostOrIp } from '../utils/wifiPhysics';
import {
  getLiveNativeTelemetry,
  getNativeConnectionStatus,
  inspectGatewayRouter,
  isNativeAndroid,
  openRouterGateway,
  probeHostAuto,
  runAutoSpeedTest,
  type LiveTelemetrySnapshot,
  type NativeConnectionStatus,
  type ProbeResult,
  type RouterInspectionResult,
  type SpeedResult,
  type SpeedTestProgress,
} from '../services/madarWifiBridge';

interface InterfacesPayload {
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  interfaces: Array<{
    name: string;
    address: string;
    netmask: string;
    family: string;
    mac: string;
    internal: boolean;
  }>;
}

export const DiagnosticsView: React.FC = () => {
  const [speedRunning, setSpeedRunning] = useState(false);
  const [speedPhase, setSpeedPhase] = useState<string>('');
  const [speedProgress, setSpeedProgress] = useState<SpeedTestProgress | null>(null);
  const [speedResult, setSpeedResult] = useState<SpeedResult | null>(null);
  const [speedError, setSpeedError] = useState<string | null>(null);

  const [probeHost, setProbeHost] = useState('1.1.1.1');
  const [probePort, setProbePort] = useState('443');
  const [probeLoading, setProbeLoading] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);

  const [ifaces, setIfaces] = useState<InterfacesPayload | null>(null);
  const [nativeConn, setNativeConn] = useState<NativeConnectionStatus | null>(null);
  const [liveTelemetry, setLiveTelemetry] = useState<LiveTelemetrySnapshot | null>(null);
  const [rssiHistory, setRssiHistory] = useState<number[]>([]);

  const [routerInspectLoading, setRouterInspectLoading] = useState(false);
  const [routerInspectError, setRouterInspectError] = useState<string | null>(null);
  const [routerInspectResult, setRouterInspectResult] = useState<RouterInspectionResult | null>(null);

  const nativeMode = isNativeAndroid();

  useEffect(() => {
    if (!nativeMode) {
      fetch('/api/diagnostics/interfaces')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data) setIfaces(data);
        })
        .catch(() => {});
      return;
    }

    let cancelled = false;
    const poll = async () => {
      const snap = await getLiveNativeTelemetry();
      if (cancelled || !snap) return;
      setLiveTelemetry(snap);
      setNativeConn(snap);
      if (snap.connected && snap.rssiDbm > -120) {
        setRssiHistory((prev) => [...prev.slice(-23), snap.rssiDbm]);
      }
    };

    getNativeConnectionStatus().then((conn) => {
      if (!cancelled && conn) setNativeConn(conn);
    });
    poll();
    const timer = setInterval(poll, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [nativeMode]);

  const runSpeedTest = async () => {
    setSpeedRunning(true);
    setSpeedError(null);
    setSpeedProgress(null);
    try {
      const result = await runAutoSpeedTest(
        (phase) => setSpeedPhase(phase),
        (progress) => setSpeedProgress(progress)
      );
      setSpeedResult(result);
    } catch {
      setSpeedError('تعذر إكمال اختبار السرعة الفعلي.');
    } finally {
      setSpeedRunning(false);
      setSpeedPhase('');
    }
  };

  const handleInspectRouter = async () => {
    setRouterInspectLoading(true);
    setRouterInspectError(null);
    try {
      const res = await inspectGatewayRouter(nativeConn?.gatewayIp);
      setRouterInspectResult(res);
    } catch (err) {
      setRouterInspectError(err instanceof Error ? err.message : 'تعذر فحص بوابة الراوتر.');
    } finally {
      setRouterInspectLoading(false);
    }
  };

  const runProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    setProbeError(null);
    if (!validateHostOrIp(probeHost)) {
      setProbeError('يرجى إدخال اسم نطاق أو عنوان IPv4 صالح (مثال: 1.1.1.1 أو google.com).');
      return;
    }

    setProbeLoading(true);
    try {
      const data = await probeHostAuto(probeHost.trim(), Number(probePort));
      setProbeResult(data);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التشخيص.');
    } finally {
      setProbeLoading(false);
    }
  };

  const displayDownload = speedRunning && speedProgress
    ? speedProgress.downloadMbps
    : speedResult?.downloadMbps;
  const displayUpload = speedRunning && speedProgress
    ? speedProgress.uploadMbps
    : speedResult?.uploadMbps;
  const displayPing = speedRunning && speedProgress && speedProgress.pingMs > 0
    ? speedProgress.pingMs
    : speedResult?.pingMs;
  const displayJitter = speedRunning && speedProgress && speedProgress.jitterMs > 0
    ? speedProgress.jitterMs
    : speedResult?.jitterMs;

  return (
    <div className="space-y-6">
      {/* Live Real-Time Hardware Signal & TrafficStats Telemetry (Android APK) */}
      {nativeMode && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Radio className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  مراقبة الإشارة وحركة البيانات اللحظية
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  قراءة مباشرة كل ثانية من عتاد الواي فاي وعداد TrafficStats في أندرويد
                </p>
              </div>
            </div>
            {liveTelemetry?.connected && (
              <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400" dir="ltr">
                {liveTelemetry.wifiStandard || 'Wi-Fi'} · CH {liveTelemetry.channel || '—'}
              </span>
            )}
          </div>

          {!liveTelemetry?.connected ? (
            <div className="text-sm text-slate-500 dark:text-slate-400">
              الهاتف غير متصل بشبكة واي فاي حالياً. اتصل بشبكة لعرض القراءة اللحظية.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
              <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-xs text-slate-500 dark:text-slate-400">الإشارة الحية</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                    {liveTelemetry.rssiDbm} dBm
                  </div>
                  <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    {rssiLabelAr(liveTelemetry.rssiDbm)} ({rssiToQualityPercent(liveTelemetry.rssiDbm)}%)
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-xs text-slate-500 dark:text-slate-400">سحب البيانات الآن</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400" dir="ltr">
                    ↓ {liveTelemetry.liveRxMbps.toFixed(2)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400" dir="ltr">
                    Mbps ({liveTelemetry.totalRxMb} MB)
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-xs text-slate-500 dark:text-slate-400">رفع البيانات الآن</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400" dir="ltr">
                    ↑ {liveTelemetry.liveTxMbps.toFixed(2)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400" dir="ltr">
                    Mbps ({liveTelemetry.totalTxMb} MB)
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-slate-950/50">
                  <div className="text-xs text-slate-500 dark:text-slate-400">سرعة الربط Tx/Rx</div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                    {liveTelemetry.txLinkSpeedMbps || liveTelemetry.linkSpeedMbps}/{liveTelemetry.rxLinkSpeedMbps || liveTelemetry.linkSpeedMbps}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">Mbps PHY</div>
                </div>
              </div>

              {/* Live dBm Signal Trend Bars */}
              <div className="lg:col-span-4 p-3.5 rounded-lg bg-slate-50/70 dark:bg-slate-950/50">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
                  <span>استقرار الإشارة (آخر 24 ثانية)</span>
                  <span className="font-mono" dir="ltr">{liveTelemetry.ssid}</span>
                </div>
                <div className="h-12 flex items-end gap-1" aria-label="رسم استقرار الإشارة اللحظي">
                  {rssiHistory.length === 0 ? (
                    <div className="text-xs text-slate-400">جاري التجميع...</div>
                  ) : (
                    rssiHistory.map((val, idx) => {
                      const pct = Math.max(12, rssiToQualityPercent(val));
                      return (
                        <div
                          key={idx}
                          className={`flex-1 rounded-t transition-all ${
                            pct >= 70 ? 'bg-emerald-500' : pct >= 45 ? 'bg-amber-500' : 'bg-rose-500'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Live Speed Test Card */}
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Gauge className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  اختبار السرعة وزمن الاستجابة الفعلي
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {nativeMode
                    ? 'قياس حقيقي عبر مآخذ النظام لسرعة التحميل والرفع وفقدان الحزم'
                    : 'يقيس معدل النقل الحقيقي بين المتصفح وخادم الشبكة المحلي'}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={speedRunning}
              onClick={runSpeedTest}
              className="px-4 py-2 min-h-[44px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{speedRunning ? 'جاري القياس...' : 'بدء القياس'}</span>
            </button>
          </div>

          {speedRunning && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-sky-700 dark:text-sky-400">
                <span>{speedPhase || 'جاري الاختبار...'}</span>
                <span className="font-mono tabular-nums" dir="ltr">
                  {speedProgress ? `${speedProgress.progress}%` : ''}
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-sky-600 transition-all duration-200"
                  style={{ width: `${speedProgress?.progress ?? 12}%` }}
                />
              </div>
            </div>
          )}

          {speedError && (
            <div role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {speedError}
            </div>
          )}

          {speedResult?.internetReachable === false && (
            <div role="alert" className="p-3 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-xs font-medium text-amber-800 dark:text-amber-300">
              {speedResult.note || 'الشبكة متصلة بالراوتر محلياً لكن لا يوجد وصول فعلي إلى الإنترنت.'}
            </div>
          )}

          <div
            className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 dark:divide-slate-800 bg-slate-50/70 dark:bg-slate-950/50 rounded-xl overflow-hidden"
            data-testid="speedtest-results"
          >
            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">التحميل</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                {displayDownload !== undefined ? `${displayDownload}` : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-400">Mbps</div>
            </div>

            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">الرفع</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                {displayUpload !== undefined ? `${displayUpload}` : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-400">Mbps</div>
            </div>

            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Ping</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                {displayPing !== undefined ? `${displayPing}` : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-400">ms</div>
            </div>

            <div className="p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">التذبذب (Jitter)</div>
              <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                {displayJitter !== undefined ? `${displayJitter}` : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-400">ms</div>
            </div>
          </div>

          {speedResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>آخر قياس مكتمل في {speedResult.measuredAt}</span>
              <span className="font-mono" dir="ltr">
                {speedResult.gatewayPingMs ? `GW ${speedResult.gatewayPingMs}ms · ` : ''}
                Loss {speedResult.packetLossPercent ?? 0}%
                {speedResult.serverHost ? ` · ${speedResult.serverHost}` : ''}
              </span>
            </div>
          )}
        </section>

        {/* DNS & TCP Probe */}
        <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2.5 pb-4 border-b border-slate-100 dark:border-slate-800">
            <Activity className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                فحص DNS واستجابة المنافذ
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                تحقق من سرعة تحليل النطاقات وإمكانية الوصول إلى البوابات والخوادم
              </p>
            </div>
          </div>

          <form onSubmit={runProbe} className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[180px]">
              <label htmlFor="probe-host" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                النطاق أو عنوان IP
              </label>
              <input
                id="probe-host"
                type="text"
                dir="ltr"
                value={probeHost}
                onChange={(e) => setProbeHost(e.target.value)}
                placeholder="1.1.1.1 or google.com"
                className="w-full px-3 py-2 min-h-[44px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div className="w-28">
              <label htmlFor="probe-port" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                المنفذ
              </label>
              <select
                id="probe-port"
                value={probePort}
                onChange={(e) => setProbePort(e.target.value)}
                className="w-full px-3 py-2 min-h-[44px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="443">443</option>
                <option value="80">80</option>
                <option value="53">53</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={probeLoading}
              className="px-4 py-2 min-h-[44px] text-xs font-medium bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-700 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {probeLoading ? 'جاري الفحص...' : 'فحص الاتصال'}
            </button>
          </form>

          {probeError && (
            <div role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {probeError}
            </div>
          )}

          {probeResult && (
            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500 dark:text-slate-400">الحالة:</span>
                <span
                  className={
                    probeResult.reachable
                      ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                      : 'font-semibold text-amber-600 dark:text-amber-400'
                  }
                >
                  {probeResult.reachable ? 'متاح ويستجيب' : 'غير متاح'}
                </span>
              </div>
              {probeResult.resolvedIp && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">عنوان IP المحلول:</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100" dir="ltr">
                    {probeResult.resolvedIp}
                  </span>
                </div>
              )}
              {probeResult.dnsLatencyMs !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">زمن تحليل DNS:</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                    {probeResult.dnsLatencyMs} ms
                  </span>
                </div>
              )}
              {probeResult.tcpLatencyMs !== null && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">زمن استجابة TCP:</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
                    {probeResult.tcpLatencyMs} ms
                  </span>
                </div>
              )}
              {probeResult.note && (
                <div className="text-slate-500 dark:text-slate-400 pt-1">
                  {probeResult.note}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Real Router Gateway Inspector + Native Interface Details */}
      {nativeMode ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
              <Smartphone className="w-5 h-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  تفاصيل اتصال الواي فاي على الهاتف
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  قراءة مباشرة من محوّل الواي فاي وإعدادات الشبكة في أندرويد
                </p>
              </div>
            </div>

            {!nativeConn || !nativeConn.connected ? (
              <div className="text-sm text-slate-500 dark:text-slate-400 py-4">
                الهاتف غير متصل بشبكة واي فاي حالياً.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs">
                <div>
                  <div className="text-slate-500">الشبكة (SSID)</div>
                  <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{nativeConn.ssid}</div>
                </div>
                <div>
                  <div className="text-slate-500">عنوان الهاتف (IP)</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100" dir="ltr">{nativeConn.ipAddress || '—'}</div>
                </div>
                <div>
                  <div className="text-slate-500">بوابة الراوتر (Gateway)</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100" dir="ltr">{nativeConn.gatewayIp || '—'}</div>
                </div>
                <div>
                  <div className="text-slate-500">عنوان BSSID</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100" dir="ltr">{nativeConn.bssid || '—'}</div>
                </div>
                <div>
                  <div className="text-slate-500">التردد والقناة</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100" dir="ltr">
                    {nativeConn.frequencyMHz} MHz · CH {nativeConn.channel || '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">خوادم DNS</div>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100" dir="ltr">
                    {nativeConn.dns1 || '—'}{nativeConn.dns2 ? `, ${nativeConn.dns2}` : ''}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <Router className="w-5 h-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    فحص أمان بوابة الراوتر الفعلية
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    كشف نوع الراوتر والمنافذ المفتوحة والثغرات على بوابتك
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={routerInspectLoading || !nativeConn?.connected}
                onClick={handleInspectRouter}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg whitespace-nowrap"
              >
                {routerInspectLoading ? 'جاري الفحص...' : 'فحص الراوتر الآن'}
              </button>
            </div>

            {routerInspectError && (
              <div role="alert" className="text-xs text-rose-600 dark:text-rose-400">
                {routerInspectError}
              </div>
            )}

            {routerInspectResult ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-500">النوع المكتشف:</span>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                      {routerInspectResult.detectedBrand}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">المنافذ المفتوحة:</span>
                    <div className="font-mono text-slate-900 dark:text-slate-100 mt-0.5" dir="ltr">
                      {routerInspectResult.openPorts.length > 0
                        ? routerInspectResult.openPorts.join(', ')
                        : 'مغلقة'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  {routerInspectResult.telnetExposed && (
                    <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400 font-medium">
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>تحذير: منفذ Telnet (23) مفتوح على الراوتر — يوصى بتعطيله</span>
                    </div>
                  )}
                  {routerInspectResult.tr069Exposed && (
                    <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-medium">
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>منفذ الإدارة عن بُعد TR-069 (7547) مفتوح</span>
                    </div>
                  )}
                  {!routerInspectResult.telnetExposed && !routerInspectResult.tr069Exposed && (
                    <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-medium">
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>لم يتم رصد منافذ إدارة خطرة مفتوحة على البوابة</span>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => openRouterGateway(routerInspectResult.gatewayIp)}
                  className="px-3.5 py-2 min-h-[38px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>فتح صفحة الراوتر ({routerInspectResult.gatewayIp})</span>
                </button>
              </div>
            ) : (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                اضغط «فحص الراوتر الآن» لتحليل المنافذ والخدمات الفعلية على عنوان البوابة.
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
          <div className="p-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <Network className="w-5 h-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  واجهات الشبكة الفعلية على المضيف
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  قراءة مباشرة من نظام التشغيل لعناوين الواجهات المحلية
                </p>
              </div>
            </div>

            {ifaces && (
              <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
                <Server className="w-4 h-4" aria-hidden="true" />
                <span className="font-mono" dir="ltr">
                  {ifaces.hostname} ({ifaces.platform})
                </span>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                  <th className="py-3 px-4">الواجهة</th>
                  <th className="py-3 px-4">البروتوكول</th>
                  <th className="py-3 px-4">العنوان (IP)</th>
                  <th className="py-3 px-4">قناع الشبكة</th>
                  <th className="py-3 px-4">عنوان MAC</th>
                  <th className="py-3 px-4">النوع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {!ifaces ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      جاري قراءة واجهات الشبكة...
                    </td>
                  </tr>
                ) : (
                  ifaces.interfaces.map((item, idx) => (
                    <tr key={`${item.name}-${item.address}-${idx}`} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100" dir="ltr">
                        {item.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300" dir="ltr">
                        {item.family}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-900 dark:text-slate-100" dir="ltr">
                        {item.address}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400" dir="ltr">
                        {item.netmask}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300" dir="ltr">
                        {item.mac}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {item.internal ? 'داخلي (Loopback)' : 'خارجي'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
