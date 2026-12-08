import React, { useMemo, useState } from 'react';
import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Gamepad2,
  Laptop,
  Plus,
  Search,
  Shield,
  Smartphone,
  Tv,
  Wifi,
} from 'lucide-react';
import type {
  ConnectedDevice,
  DevicePriority,
  DeviceType,
} from '../types/wifi';
import {
  isNativeAndroid,
  openRouterGateway,
  probeSingleLanDevice,
  type NativeConnectionStatus,
  type SingleDeviceProbeResult,
} from '../services/madarWifiBridge';

interface DevicesViewProps {
  devices: ConnectedDevice[];
  nativeConnection?: NativeConnectionStatus | null;
  isBusy: boolean;
  onScanLanDevices?: () => Promise<void>;
  onUpdateDevice: (id: string, patch: Partial<ConnectedDevice>) => void;
  onAddDevice: (payload: {
    name: string;
    mac: string;
    ip: string;
    band: '2.4GHz' | '5GHz';
    status: 'connected' | 'blocked';
  }) => Promise<void>;
}

type FilterMode = 'all' | 'connected' | 'throttled' | 'blocked' | 'guest';

function DeviceIcon({ type }: { type: DeviceType }) {
  switch (type) {
    case 'laptop':
      return <Laptop className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
    case 'phone':
      return <Smartphone className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
    case 'tv':
      return <Tv className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
    case 'console':
      return <Gamepad2 className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
    default:
      return <Wifi className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />;
  }
}

export const DevicesView: React.FC<DevicesViewProps> = ({
  devices,
  nativeConnection = null,
  isBusy,
  onScanLanDevices,
  onUpdateDevice,
  onAddDevice,
}) => {
  const nativeMode = isNativeAndroid();
  const [filter, setFilter] = useState<FilterMode>('all');
  const [query, setQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);

  const [newName, setNewName] = useState('');
  const [newMac, setNewMac] = useState('');
  const [newIp, setNewIp] = useState('');
  const [newBand, setNewBand] = useState<'2.4GHz' | '5GHz'>('5GHz');
  const [newStatus, setNewStatus] = useState<'connected' | 'blocked'>('connected');
  const [formError, setFormError] = useState<string | null>(null);

  const [probingIp, setProbingIp] = useState<string | null>(null);
  const [probeDetails, setProbeDetails] = useState<Record<string, SingleDeviceProbeResult>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  const stats = useMemo(() => {
    const active = devices.filter((d) => d.status !== 'blocked');
    const totalDown = active.reduce((sum, d) => sum + d.downloadMbps, 0);
    const totalUp = active.reduce((sum, d) => sum + d.uploadMbps, 0);
    const throttledCount = devices.filter((d) => d.status === 'throttled').length;
    const blockedCount = devices.filter((d) => d.status === 'blocked').length;
    const avgLatency =
      devices.length > 0
        ? Math.round(
            devices.reduce((sum, d) => sum + (d.latencyMs || 0), 0) /
              Math.max(1, devices.filter((d) => (d.latencyMs || 0) > 0).length)
          )
        : 0;
    return {
      activeCount: active.length,
      totalDown: totalDown.toFixed(1),
      totalUp: totalUp.toFixed(1),
      throttledCount,
      blockedCount,
      avgLatency,
    };
  }, [devices]);

  const filteredDevices = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices
      .filter((d) => {
        if (filter === 'all') return true;
        if (filter === 'guest') return d.isGuest;
        return d.status === filter;
      })
      .filter((d) => {
        if (!q) return true;
        return (
          d.name.toLowerCase().includes(q) ||
          d.ip.toLowerCase().includes(q) ||
          d.mac.toLowerCase().includes(q) ||
          (d.vendor || '').toLowerCase().includes(q) ||
          d.hostname.toLowerCase().includes(q)
        );
      });
  }, [devices, filter, query]);

  const handleCopyMac = async (dev: ConnectedDevice) => {
    try {
      await navigator.clipboard.writeText(dev.mac);
      setCopiedId(dev.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleProbeDevice = async (ip: string) => {
    setProbingIp(ip);
    try {
      const res = await probeSingleLanDevice(ip);
      setProbeDetails((prev) => ({ ...prev, [ip]: res }));
    } finally {
      setProbingIp(null);
    }
  };

  const handleBlockViaRouter = async (dev: ConnectedDevice) => {
    const gw = nativeConnection?.gatewayIp || '192.168.1.1';
    try {
      if (dev.mac && dev.mac.includes(':')) {
        await navigator.clipboard.writeText(dev.mac);
        setActionBanner(
          `تم نسخ عنوان MAC (${dev.mac}) — الصقه في قائمة حظر الأجهزة (MAC Filter) داخل صفحة الراوتر.`
        );
      } else {
        setActionBanner(
          `تم فتح صفحة الراوتر (${gw}) لإدارة حظر الجهاز ${dev.ip} مباشرة من جدول المتصلين.`
        );
      }
    } catch {
      setActionBanner(`افتح صفحة الراوتر (${gw}) لحظر الجهاز ${dev.ip}.`);
    }
    await openRouterGateway(gw);
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = newName.trim();
    const trimmedMac = newMac.trim().toUpperCase();
    const macRegex = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
    if (!trimmedName) {
      setFormError('يرجى إدخال اسم الجهاز.');
      return;
    }
    if (!macRegex.test(trimmedMac)) {
      setFormError('يرجى إدخال عنوان MAC صحيح بصيغة AA:BB:CC:DD:EE:FF.');
      return;
    }
    await onAddDevice({
      name: trimmedName,
      mac: trimmedMac,
      ip: newIp.trim(),
      band: newBand,
      status: newStatus,
    });
    setNewName('');
    setNewMac('');
    setNewIp('');
    setShowAddForm(false);
  };

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            المستخدمون والأجهزة المكتشفة
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.activeCount}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              على الشبكة المحلية
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {nativeMode ? 'متوسط استجابة الأجهزة (RTT)' : 'إجمالي استهلاك التحميل / الرفع'}
          </div>
          <div className="mt-2 font-mono tabular-nums text-base font-bold text-sky-700 dark:text-sky-400 whitespace-nowrap" dir="ltr">
            {nativeMode ? `${stats.avgLatency || '—'} ms` : `↓ ${stats.totalDown} · ↑ ${stats.totalUp} Mbps`}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {nativeMode ? 'بوابة الراوتر للتحكم الفعلي' : 'أجهزة مقيّدة السرعة (QoS)'}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            {nativeMode ? (
              <>
                <span className="text-base font-bold font-mono text-slate-900 dark:text-slate-100" dir="ltr">
                  {nativeConnection?.gatewayIp || '192.168.1.1'}
                </span>
                <button
                  type="button"
                  onClick={() => openRouterGateway(nativeConnection?.gatewayIp || '192.168.1.1')}
                  className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                >
                  <span>إدارة الراوتر</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </button>
              </>
            ) : (
              <span className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                {stats.throttledCount}
              </span>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {nativeMode ? 'عنوان هاتفك الحالي' : 'عناوين MAC المحظورة'}
          </div>
          <div className="mt-2 text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100" dir="ltr">
            {nativeMode ? (nativeConnection?.ipAddress || '—') : stats.blockedCount}
          </div>
        </div>
      </div>

      {actionBanner && (
        <div role="status" className="p-3.5 rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/30 text-xs font-medium text-sky-900 dark:text-sky-200">
          {actionBanner}
        </div>
      )}

      {/* Add Device / MAC Rule Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateRule}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              إضافة جهاز أو قاعدة MAC جديدة
            </h3>
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setFormError(null);
              }}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              إلغاء
            </button>
          </div>

          {formError && (
            <div role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            <div>
              <label htmlFor="new-device-name" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                اسم الجهاز
              </label>
              <input
                id="new-device-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="مثال: جهاز المكتب"
                className="w-full px-3 py-2 min-h-[40px] text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="new-device-mac" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                عنوان MAC
              </label>
              <input
                id="new-device-mac"
                type="text"
                dir="ltr"
                value={newMac}
                onChange={(e) => setNewMac(e.target.value)}
                placeholder="AA:BB:CC:DD:EE:FF"
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="new-device-ip" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                عنوان IP (اختياري)
              </label>
              <input
                id="new-device-ip"
                type="text"
                dir="ltr"
                value={newIp}
                onChange={(e) => setNewIp(e.target.value)}
                placeholder="192.168.1.90"
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="new-device-band" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                النطاق
              </label>
              <select
                id="new-device-band"
                value={newBand}
                onChange={(e) => setNewBand(e.target.value as '2.4GHz' | '5GHz')}
                className="w-full px-3 py-2 min-h-[40px] text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="5GHz">5 GHz</option>
                <option value="2.4GHz">2.4 GHz</option>
              </select>
            </div>

            <div>
              <label htmlFor="new-device-status" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                الحالة الأولية
              </label>
              <select
                id="new-device-status"
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as 'connected' | 'blocked')}
                className="w-full px-3 py-2 min-h-[40px] text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="connected">سماح بالاتصال</option>
                <option value="blocked">حظر فوري</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isBusy}
              className="px-5 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg transition-colors"
            >
              حفظ وإضافة القاعدة
            </button>
          </div>
        </form>
      )}

      {/* Devices Table Section */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl">
        <div className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {nativeMode ? 'المستخدمون المتصلون بالشبكة المحلية (فحص فعلي)' : 'الأجهزة المتصلة وإدارة النطاق الترددي'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {nativeMode
                ? 'كشف حقيقي للأجهزة المتصلة عبر TCP/ARP/UPnP مع فحص المنافذ والنسخ السريع لحظر MAC عبر الراوتر'
                : 'حدد سرعة التنزيل القصوى، عيّن أولوية المرور (QoS)، أو احظر الأجهزة غير المصرح لها'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <label htmlFor="device-search" className="sr-only">
                بحث عن جهاز متصل
              </label>
              <input
                id="device-search"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="بحث بالاسم أو IP..."
                className="pr-9 pl-3 py-2 min-h-[40px] w-44 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            {!nativeMode && (
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="تصفية الأجهزة">
                {(
                  [
                    ['all', 'الكل'],
                    ['connected', 'متصل'],
                    ['throttled', 'مقيّد'],
                    ['blocked', 'محظور'],
                    ['guest', 'ضيوف'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      filter === key
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {nativeMode && onScanLanDevices && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onScanLanDevices}
                className="px-4 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {isBusy ? 'جاري مسح الشبكة...' : 'فحص المستخدمين والأجهزة الآن'}
              </button>
            )}

            {!nativeMode && (
              <button
                type="button"
                onClick={() => setShowAddForm((prev) => !prev)}
                className="px-4 py-2 min-h-[40px] text-xs font-medium bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-700 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>إضافة قاعدة MAC</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                <th className="py-3 px-4">المستخدم / الجهاز</th>
                <th className="py-3 px-4">عنوان IP و MAC</th>
                {nativeMode ? (
                  <>
                    <th className="py-3 px-4">الاستجابة (RTT)</th>
                    <th className="py-3 px-4">المنافذ المفتوحة</th>
                    <th className="py-3 px-4">فحص عميق</th>
                    <th className="py-3 px-4 text-left">إدارة الراوتر</th>
                  </>
                ) : (
                  <>
                    <th className="py-3 px-4">السحب المباشر</th>
                    <th className="py-3 px-4">سقف السرعة (QoS)</th>
                    <th className="py-3 px-4">الأولوية</th>
                    <th className="py-3 px-4">الحالة</th>
                    <th className="py-3 px-4 text-left">إجراء</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filteredDevices.length === 0 ? (
                <tr>
                  <td colSpan={nativeMode ? 6 : 7} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                    {devices.length === 0 && nativeMode
                      ? 'اضغط على «فحص المستخدمين والأجهزة الآن» لاكتشاف جميع الأجهزة المتصلة فعلياً بنفس شبكة الواي فاي.'
                      : 'لا توجد أجهزة مطابقة للتصفية المحددة.'}
                  </td>
                </tr>
              ) : (
                filteredDevices.map((dev) => {
                  const detail = probeDetails[dev.ip];
                  const portsToShow = detail?.openPorts ?? dev.openPorts ?? [];
                  const effectiveRtt = detail?.avgLatencyMs || dev.latencyMs || 0;
                  return (
                    <tr
                      key={dev.id}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                        dev.status === 'blocked' ? 'opacity-70' : ''
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <DeviceIcon type={dev.deviceType} />
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                              <span>{dev.name}</span>
                              {dev.isSelf && (
                                <span className="text-xs font-normal text-sky-600 dark:text-sky-400">
                                  · هاتفك
                                </span>
                              )}
                              {dev.isGuest && (
                                <span className="text-xs font-normal text-amber-700 dark:text-amber-400">
                                  · ضيف
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {dev.vendor || dev.hostname}
                              {detail?.httpTitle ? ` · ${detail.httpTitle}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-xs">
                        <div className="font-mono text-slate-800 dark:text-slate-200" dir="ltr">
                          {dev.ip}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-slate-500 dark:text-slate-400" dir="ltr">
                            {dev.mac}
                          </span>
                          {dev.mac.includes(':') && (
                            <button
                              type="button"
                              onClick={() => handleCopyMac(dev)}
                              aria-label={`نسخ MAC للجهاز ${dev.name}`}
                              className="p-1 text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
                            >
                              {copiedId === dev.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                      </td>

                      {nativeMode ? (
                        <>
                          <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-800 dark:text-slate-200" dir="ltr">
                            {effectiveRtt > 0 ? `${effectiveRtt} ms` : dev.isSelf ? '<1 ms' : '—'}
                          </td>

                          <td className="py-3.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-300" dir="ltr">
                            {portsToShow.length > 0 ? portsToShow.join(', ') : 'لا توجد منافذ مكشوفة'}
                          </td>

                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              disabled={probingIp === dev.ip}
                              onClick={() => handleProbeDevice(dev.ip)}
                              className="px-3 py-1.5 min-h-[36px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Shield className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                              <span>{probingIp === dev.ip ? 'جاري الفحص...' : 'فحص المنافذ'}</span>
                            </button>
                          </td>

                          <td className="py-3.5 px-4 text-left">
                            {!dev.isSelf && !dev.isGateway ? (
                              <button
                                type="button"
                                onClick={() => handleBlockViaRouter(dev)}
                                className="px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap inline-flex items-center gap-1.5"
                              >
                                <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>حظر عبر الراوتر</span>
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-3.5 px-4 font-mono tabular-nums text-xs" dir="ltr">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              ↓ {dev.downloadMbps.toFixed(1)} Mbps
                            </div>
                            <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                              ↑ {dev.uploadMbps.toFixed(1)} Mbps
                            </div>
                          </td>

                          <td className="py-3.5 px-4">
                            <label htmlFor={`cap-${dev.id}`} className="sr-only">
                              تحديد سقف سرعة {dev.name}
                            </label>
                            <select
                              id={`cap-${dev.id}`}
                              disabled={isBusy || dev.status === 'blocked'}
                              value={dev.bandwidthCapMbps === null ? 'unlimited' : String(dev.bandwidthCapMbps)}
                              onChange={(e) => {
                                const val = e.target.value;
                                onUpdateDevice(dev.id, {
                                  bandwidthCapMbps: val === 'unlimited' ? null : Number(val),
                                });
                              }}
                              className="px-2.5 py-1.5 min-h-[36px] text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 disabled:opacity-50"
                            >
                              <option value="unlimited">غير محدود</option>
                              <option value="5">5 Mbps</option>
                              <option value="10">10 Mbps</option>
                              <option value="15">15 Mbps</option>
                              <option value="30">30 Mbps</option>
                              <option value="60">60 Mbps</option>
                              <option value="100">100 Mbps</option>
                            </select>
                          </td>

                          <td className="py-3.5 px-4">
                            <label htmlFor={`prio-${dev.id}`} className="sr-only">
                              أولوية المرور لجهاز {dev.name}
                            </label>
                            <select
                              id={`prio-${dev.id}`}
                              disabled={isBusy || dev.status === 'blocked'}
                              value={dev.priority}
                              onChange={(e) =>
                                onUpdateDevice(dev.id, {
                                  priority: e.target.value as DevicePriority,
                                })
                              }
                              className="px-2.5 py-1.5 min-h-[36px] text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 disabled:opacity-50"
                            >
                              <option value="high">عالية</option>
                              <option value="normal">عادية</option>
                              <option value="low">منخفضة</option>
                            </select>
                          </td>

                          <td className="py-3.5 px-4 text-xs font-medium">
                            {dev.status === 'blocked' ? (
                              <span className="text-rose-600 dark:text-rose-400">محظور</span>
                            ) : dev.status === 'throttled' ? (
                              <span className="text-amber-600 dark:text-amber-400">
                                مقيّد ({dev.bandwidthCapMbps} Mbps)
                              </span>
                            ) : (
                              <span className="text-emerald-600 dark:text-emerald-400">متصل</span>
                            )}
                          </td>

                          <td className="py-3.5 px-4 text-left">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                onUpdateDevice(dev.id, {
                                  status: dev.status === 'blocked' ? 'connected' : 'blocked',
                                })
                              }
                              aria-label={
                                dev.status === 'blocked'
                                  ? `فك حظر ${dev.name}`
                                  : `حظر ${dev.name}`
                              }
                              className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                                dev.status === 'blocked'
                                  ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                  : 'border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                              }`}
                            >
                              {dev.status === 'blocked' ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>فك الحظر</span>
                                </>
                              ) : (
                                <>
                                  <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>حظر</span>
                                </>
                              )}
                            </button>
                          </td>
                        </>
                      )}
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
