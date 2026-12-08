import React, { useMemo, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Gamepad2,
  Laptop,
  Plus,
  Search,
  Smartphone,
  Tv,
  Wifi,
} from 'lucide-react';
import type {
  ConnectedDevice,
  DevicePriority,
  DeviceType,
} from '../types/wifi';

import { isNativeAndroid } from '../services/madarWifiBridge';

interface DevicesViewProps {
  devices: ConnectedDevice[];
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

  const stats = useMemo(() => {
    const active = devices.filter((d) => d.status !== 'blocked');
    const totalDown = active.reduce((sum, d) => sum + d.downloadMbps, 0);
    const totalUp = active.reduce((sum, d) => sum + d.uploadMbps, 0);
    const throttledCount = devices.filter((d) => d.status === 'throttled').length;
    const blockedCount = devices.filter((d) => d.status === 'blocked').length;
    return {
      activeCount: active.length,
      totalDown: totalDown.toFixed(1),
      totalUp: totalUp.toFixed(1),
      throttledCount,
      blockedCount,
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
          d.hostname.toLowerCase().includes(q)
        );
      });
  }, [devices, filter, query]);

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
            الأجهزة النشطة حالياً
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.activeCount}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              من أصل {devices.length} مسجّل
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            إجمالي استهلاك التحميل / الرفع
          </div>
          <div className="mt-2 font-mono tabular-nums text-base font-bold text-sky-700 dark:text-sky-400 whitespace-nowrap" dir="ltr">
            ↓ {stats.totalDown} · ↑ {stats.totalUp} Mbps
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            أجهزة مقيّدة السرعة (QoS)
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {stats.throttledCount}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            عناوين MAC المحظورة
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {stats.blockedCount}
          </div>
        </div>
      </div>

      {/* Add Device / MAC Rule Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreateRule}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              إضافة جهاز أو قاعدة حظر MAC جديدة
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
              الأجهزة المتصلة وإدارة النطاق الترددي
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              حدد سرعة التنزيل القصوى، عيّن أولوية المرور (QoS)، أو احظر الأجهزة غير المصرح لها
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

            {nativeMode && onScanLanDevices && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onScanLanDevices}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                فحص أجهزة الشبكة المحلية
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="px-4 py-2 min-h-[40px] text-xs font-medium bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-700 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>إضافة قاعدة MAC</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/50">
                <th className="py-3 px-4">الجهاز</th>
                <th className="py-3 px-4">العنوان والشبكة</th>
                <th className="py-3 px-4">السحب المباشر</th>
                <th className="py-3 px-4">سقف السرعة (QoS)</th>
                <th className="py-3 px-4">الأولوية</th>
                <th className="py-3 px-4">الحالة</th>
                <th className="py-3 px-4 text-left">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filteredDevices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                    {devices.length === 0 && nativeMode
                      ? 'اضغط على «فحص أجهزة الشبكة المحلية» أعلاه لاكتشاف الأجهزة المتصلة فعلياً بنفس شبكة الواي فاي.'
                      : 'لا توجد أجهزة مطابقة للتصفية المحددة.'}
                  </td>
                </tr>
              ) : (
                filteredDevices.map((dev) => (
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
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {dev.name}
                            {dev.isGuest && (
                              <span className="text-xs font-normal text-amber-700 dark:text-amber-400 mr-1.5">
                                · ضيف
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400" dir="ltr">
                            {dev.hostname}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-xs">
                      <div className="font-mono text-slate-800 dark:text-slate-200" dir="ltr">
                        {dev.ip}
                      </div>
                      <div className="font-mono text-slate-500 dark:text-slate-400 mt-0.5" dir="ltr">
                        {dev.mac} · {dev.band} ({dev.rssiDbm} dBm)
                      </div>
                    </td>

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
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
