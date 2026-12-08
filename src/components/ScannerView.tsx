import React, { useMemo, useState } from 'react';
import {
  Download,
  ExternalLink,
  Pin,
  PinOff,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wifi,
} from 'lucide-react';
import type { RouterConfig, SurroundingNetwork, WifiBand } from '../types/wifi';
import {
  calculateChannelInterference,
  recommendOptimalChannel,
  rssiLabelAr,
  rssiToQualityPercent,
} from '../utils/wifiPhysics';
import {
  connectToNativeWifi,
  isNativeAndroid,
  openAppSettings,
  openLocationSettings,
  openRouterGateway,
  openSystemWifiSettings,
  type NativeConnectionStatus,
} from '../services/madarWifiBridge';
import { SpectrumChart } from './SpectrumChart';

interface ScannerViewProps {
  networks: SurroundingNetwork[];
  routerConfig: RouterConfig;
  lastScanAt: string;
  isBusy: boolean;
  permissionRequired?: boolean;
  locationRequired?: boolean;
  wifiDisabled?: boolean;
  nativeConnection?: NativeConnectionStatus | null;
  onRequestNativePermissions?: () => void;
  onRescan?: () => void;
  onOptimizeChannel: (band: '2.4GHz' | '5GHz' | 'both') => void;
  onTogglePin: (networkId: string) => void;
  onInspectInRouter: () => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  networks,
  routerConfig,
  lastScanAt,
  isBusy,
  permissionRequired = false,
  locationRequired = false,
  wifiDisabled = false,
  nativeConnection = null,
  onRequestNativePermissions,
  onRescan,
  onOptimizeChannel,
  onTogglePin,
  onInspectInRouter,
}) => {
  const [spectrumBand, setSpectrumBand] = useState<WifiBand>('2.4GHz');
  const [tableFilterBand, setTableFilterBand] = useState<'all' | WifiBand>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [connectTarget, setConnectTarget] = useState<SurroundingNetwork | null>(null);
  const [connectPassword, setConnectPassword] = useState('');
  const [connectStatus, setConnectStatus] = useState<string | null>(null);
  const nativeMode = isNativeAndroid();

  const rec24 = useMemo(
    () => recommendOptimalChannel(networks, '2.4GHz', routerConfig.width24),
    [networks, routerConfig.width24]
  );
  const rec5 = useMemo(
    () => recommendOptimalChannel(networks, '5GHz', routerConfig.width5),
    [networks, routerConfig.width5]
  );

  const activeInterference24 = useMemo(
    () =>
      calculateChannelInterference(
        networks,
        '2.4GHz',
        routerConfig.band24Channel,
        routerConfig.width24
      ),
    [networks, routerConfig.band24Channel, routerConfig.width24]
  );

  const activeRec = spectrumBand === '2.4GHz' ? rec24 : rec5;
  const activeChannel =
    spectrumBand === '2.4GHz' ? routerConfig.band24Channel : routerConfig.band5Channel;

  const insecureCount = useMemo(
    () =>
      networks.filter(
        (n) => n.security === 'Open' || n.security === 'WEP' || n.wpsEnabled
      ).length,
    [networks]
  );

  const filteredNetworks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...networks]
      .filter((n) => (tableFilterBand === 'all' ? true : n.band === tableFilterBand))
      .filter((n) => {
        if (!q) return true;
        return (
          n.ssid.toLowerCase().includes(q) ||
          n.bssid.toLowerCase().includes(q) ||
          n.vendor.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isManaged !== b.isManaged) return a.isManaged ? -1 : 1;
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return b.rssiDbm - a.rssiDbm;
      });
  }, [networks, tableFilterBand, searchQuery]);

  const handleExportCsv = () => {
    const headers = ['SSID', 'BSSID', 'Band', 'Channel', 'WidthMHz', 'RSSI_dBm', 'Security', 'Vendor'];
    const rows = filteredNetworks.map((n) =>
      [n.ssid, n.bssid, n.band, n.channel, n.widthMHz, n.rssiDbm, n.security, n.vendor]
        .map((val) => `"${String(val).replace(/"/g, '""')}"`)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wifi-surround-scan-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connectTarget) return;
    setConnectStatus('جاري إرسال طلب الاتصال بالشبكة...');
    try {
      const res = await connectToNativeWifi(
        connectTarget.ssid,
        connectPassword,
        connectTarget.security
      );
      if (res.openedWifiPanel) {
        setConnectStatus(`تم اقتراح الشبكة ${connectTarget.ssid}. اخترها الآن من قائمة الواي فاي لإتمام الاتصال.`);
      } else if (res.cancelled) {
        setConnectStatus(`تم إلغاء حفظ الاتصال بالشبكة ${connectTarget.ssid}.`);
      } else {
        setConnectStatus(`تمت إضافة الشبكة ${connectTarget.ssid} وجاري الاتصال بها.`);
      }
      setConnectTarget(null);
      setConnectPassword('');
      if (onRescan) {
        setTimeout(() => onRescan(), 1200);
      }
    } catch (err) {
      setConnectStatus(err instanceof Error ? err.message : 'تعذر الاتصال بالشبكة.');
    }
  };

  return (
    <div className="space-y-6">
      {nativeMode && permissionRequired && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
            يتطلب نظام أندرويد صلاحية الموقع الدقيق والأجهزة القريبة لقراءة شبكات الواي فاي الحقيقية المحيطة بك.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRequestNativePermissions}
              className="px-4 py-2 min-h-[44px] text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors whitespace-nowrap"
            >
              منح صلاحية المسح الآن
            </button>
            <button
              type="button"
              onClick={() => openAppSettings()}
              className="px-3.5 py-2 min-h-[44px] text-xs font-medium border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded-lg hover:bg-amber-100/60 dark:hover:bg-amber-950/50 whitespace-nowrap"
            >
              أذونات التطبيق
            </button>
          </div>
        </div>
      )}

      {nativeMode && !permissionRequired && locationRequired && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-200">
            خدمة الموقع (GPS) متوقفة على الهاتف. يمنع نظام أندرويد قراءة شبكات الواي فاي المحيطة إلا عند تشغيل الموقع.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openLocationSettings()}
              className="px-4 py-2 min-h-[44px] text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors whitespace-nowrap"
            >
              تشغيل الموقع (GPS)
            </button>
            {onRescan && (
              <button
                type="button"
                onClick={onRescan}
                className="px-3.5 py-2 min-h-[44px] text-xs font-medium border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 rounded-lg whitespace-nowrap"
              >
                إعادة الفحص
              </button>
            )}
          </div>
        </div>
      )}

      {nativeMode && !permissionRequired && wifiDisabled && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-rose-900 dark:text-rose-200">
            الواي فاي متوقف حالياً على هذا الهاتف. فعّل الواي فاي لعرض الشبكات المحيطة.
          </div>
          <button
            type="button"
            onClick={() => openSystemWifiSettings()}
            className="px-4 py-2 min-h-[44px] text-xs font-medium bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            فتح إعدادات الواي فاي
          </button>
        </div>
      )}

      {nativeMode && nativeConnection?.connected && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              متصل الآن: {nativeConnection.ssid}
            </span>
            <span className="text-slate-400" aria-hidden="true">·</span>
            <span className="font-mono text-slate-600 dark:text-slate-300" dir="ltr">
              {nativeConnection.linkSpeedMbps} Mbps · {nativeConnection.rssiDbm} dBm
            </span>
            {nativeConnection.gatewayIp && (
              <>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="font-mono text-slate-600 dark:text-slate-300" dir="ltr">
                  GW {nativeConnection.gatewayIp}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openSystemWifiSettings()}
              className="px-3 py-1.5 min-h-[40px] text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              إعدادات واي فاي الهاتف
            </button>
            {nativeConnection.gatewayIp && (
              <button
                type="button"
                onClick={() => openRouterGateway(nativeConnection.gatewayIp)}
                className="px-3 py-1.5 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>فتح الراوتر</span>
              </button>
            )}
          </div>
        </div>
      )}

      {connectStatus && (
        <div role="status" className="p-3 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/30 text-xs font-medium text-sky-800 dark:text-sky-300">
          {connectStatus}
        </div>
      )}

      {connectTarget && (
        <form
          onSubmit={handleConnectSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              الاتصال بشبكة: {connectTarget.ssid}
            </h3>
            <button
              type="button"
              onClick={() => setConnectTarget(null)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              إلغاء
            </button>
          </div>
          {connectTarget.security !== 'Open' && (
            <div>
              <label htmlFor="native-wifi-pass" className="block text-xs text-slate-600 dark:text-slate-400 mb-1.5">
                كلمة مرور الشبكة
              </label>
              <input
                id="native-wifi-pass"
                type="password"
                dir="ltr"
                value={connectPassword}
                onChange={(e) => setConnectPassword(e.target.value)}
                className="w-full px-3 py-2 min-h-[44px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => openSystemWifiSettings()}
              className="px-3.5 py-2 min-h-[44px] text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              قائمة واي فاي النظام
            </button>
            <button
              type="submit"
              className="px-4 py-2 min-h-[44px] text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg"
            >
              تأكيد الاتصال
            </button>
          </div>
        </form>
      )}
      {/* KPI Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            الشبكات المحيطة المرصودة
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {networks.length}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              آخر تحديث: {new Date(lastScanAt).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            التداخل على قناة 2.4GHz ({routerConfig.band24Channel})
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                activeInterference24.score >= 50
                  ? 'text-rose-600 dark:text-rose-400'
                  : activeInterference24.score >= 25
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
              dir="ltr"
            >
              {activeInterference24.score}%
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {activeInterference24.overlappingCount} شبكات متداخلة
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            القناة المثلى الموصى بها
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="font-mono tabular-nums text-sm text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0" dir="ltr">
              <span className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                CH {rec24.channel}
              </span>{' '}
              <span className="text-slate-400">·</span> CH {rec5.channel}
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => onOptimizeChannel('both')}
              className="px-3 py-1.5 min-h-[36px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تحسين</span>
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            مؤشر الأمان في المحيط
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {insecureCount}
            </span>
            <button
              type="button"
              onClick={onInspectInRouter}
              className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
            >
              فحص الثغرات ←
            </button>
          </div>
        </div>
      </div>

      {/* Spectrum Analyzer Panel */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              محلل الطيف الترددي وتداخل القنوات
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              رصد تداخل الإشارات المحيطة لاختيار القناة الأقل تشويشاً لشبكتك
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="نطاق الطيف الترددي">
              <button
                type="button"
                onClick={() => setSpectrumBand('2.4GHz')}
                className={`px-3.5 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono ${
                  spectrumBand === '2.4GHz'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
                dir="ltr"
              >
                2.4 GHz
              </button>
              <button
                type="button"
                onClick={() => setSpectrumBand('5GHz')}
                className={`px-3.5 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono ${
                  spectrumBand === '5GHz'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
                dir="ltr"
              >
                5 GHz
              </button>
            </div>

            {activeChannel !== activeRec.channel && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onOptimizeChannel(spectrumBand)}
                className="px-4 py-2 min-h-[40px] text-xs font-medium bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                تطبيق القناة {activeRec.channel} على {spectrumBand}
              </button>
            )}
          </div>
        </div>

        <div className="pt-5">
          <SpectrumChart
            networks={networks}
            band={spectrumBand}
            recommendedChannel={activeRec.channel}
            activeManagedChannel={activeChannel}
          />
        </div>

        {/* Channel Congestion Matrix Strip */}
        <div
          className={`mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 grid gap-2.5 ${
            spectrumBand === '2.4GHz'
              ? 'grid-cols-1 sm:grid-cols-3'
              : 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-8'
          }`}
        >
          {activeRec.candidates.map((cand) => {
            const isCurrent = cand.channel === activeChannel;
            const isBest = cand.channel === activeRec.channel;
            return (
              <div
                key={cand.channel}
                className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between ${
                  isCurrent
                    ? 'border-sky-500/60 bg-sky-50/60 dark:bg-sky-950/30'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                }`}
              >
                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200" dir="ltr">
                  CH {cand.channel}
                </span>
                <span
                  className={`font-mono tabular-nums ${
                    isBest
                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                      : cand.score >= 45
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                  dir="ltr"
                >
                  {cand.score}%
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Surrounding Networks Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
        <div className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              قائمة الشبكات المحيطة المكتشفة
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              تفاصيل قوة الإشارة، عرض القناة، التشفير الأمني، والشركة المصنّعة لكل نقطة بث
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <label htmlFor="network-search" className="sr-only">
                بحث عن شبكة واي فاي
              </label>
              <input
                id="network-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث بالاسم أو MAC..."
                className="pr-9 pl-3 py-2 min-h-[40px] w-56 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="تصفية جدول الشبكات">
              {(['all', '2.4GHz', '5GHz'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setTableFilterBand(b)}
                  className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    tableFilterBand === b
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {b === 'all' ? 'الكل' : b}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-2 min-h-[40px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تصدير CSV</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                <th className="py-3 px-4">اسم الشبكة (SSID)</th>
                <th className="py-3 px-4">عنوان BSSID</th>
                <th className="py-3 px-4">النطاق والقناة</th>
                <th className="py-3 px-4">قوة الإشارة</th>
                <th className="py-3 px-4">التشفير والأمان</th>
                <th className="py-3 px-4">المسافة</th>
                <th className="py-3 px-4 text-left">مراقبة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filteredNetworks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400 space-y-2">
                    <div>
                      {networks.length === 0 && nativeMode
                        ? permissionRequired
                          ? 'يرجى منح صلاحية الموقع والأجهزة القريبة في الأعلى لقراءة الشبكات الحقيقية.'
                          : locationRequired
                          ? 'يرجى تفعيل خدمة الموقع (GPS) على الهاتف ثم الضغط على إعادة الفحص لقراءة الشبكات المحيطة.'
                          : wifiDisabled
                          ? 'الواي فاي متوقف حالياً على الهاتف. قم بتشغيله ثم أعد الفحص.'
                          : 'لم يرصد الهاتف شبكات واي فاي بعد. تأكد من تشغيل الواي فاي والموقع ثم اضغط مسح.'
                        : 'لا توجد شبكات مطابقة لنتيجة البحث الحالية.'}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredNetworks.map((net) => {
                  const quality = rssiToQualityPercent(net.rssiDbm);
                  const isWeakSecurity = net.security === 'Open' || net.security === 'WEP';
                  return (
                    <tr
                      key={net.id}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                        net.isManaged ? 'bg-sky-50/40 dark:bg-sky-950/20' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <Wifi
                            className={`w-4 h-4 shrink-0 ${
                              net.isManaged
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                            aria-hidden="true"
                          />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                              <span>{net.isHidden ? `${net.ssid} (مخفية)` : net.ssid}</span>
                              {net.isManaged && (
                                <span className="text-xs font-medium text-sky-700 dark:text-sky-400">
                                  · شبكتك
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {net.vendor}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-300" dir="ltr">
                        {net.bssid}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                        <span className="font-mono" dir="ltr">
                          {net.band} · CH {net.channel} · {net.widthMHz}MHz
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-16 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                quality >= 70
                                  ? 'bg-emerald-500'
                                  : quality >= 45
                                  ? 'bg-amber-500'
                                  : 'bg-rose-500'
                              }`}
                              style={{ width: `${quality}%` }}
                            />
                          </div>
                          <div className="text-xs">
                            <span className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-200" dir="ltr">
                              {net.rssiDbm} dBm
                            </span>
                            <span className="text-slate-500 dark:text-slate-400 mr-1.5">
                              ({rssiLabelAr(net.rssiDbm)})
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 text-xs">
                          {isWeakSecurity ? (
                            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
                          ) : (
                            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                          )}
                          <span
                            className={
                              isWeakSecurity
                                ? 'font-semibold text-rose-700 dark:text-rose-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            {net.security === 'Open' ? 'مفتوحة (خطر)' : net.security}
                          </span>
                          {net.wpsEnabled && (
                            <span className="text-amber-700 dark:text-amber-400">· WPS</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        ~{net.distanceMeters} م
                      </td>
                      <td className="py-3.5 px-4 text-left">
                        <div className="inline-flex items-center gap-2">
                          {nativeMode && !net.isManaged && !net.isHidden && (
                            <button
                              type="button"
                              onClick={() => {
                                setConnectTarget(net);
                                setConnectPassword('');
                                setConnectStatus(null);
                              }}
                              className="px-2.5 py-1.5 min-h-[36px] text-xs font-medium border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-lg whitespace-nowrap"
                            >
                              اتصال
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onTogglePin(net.id)}
                            aria-label={net.pinned ? `إلغاء تثبيت ${net.ssid}` : `تثبيت ${net.ssid} للمراقبة`}
                            className={`p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border transition-colors ${
                              net.pinned
                                ? 'border-sky-500/50 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-400'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
                            }`}
                          >
                            {net.pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
