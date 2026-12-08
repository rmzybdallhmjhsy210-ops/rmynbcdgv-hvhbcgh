import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Laptop,
  Map as MapIcon,
  Menu,
  Moon,
  Radio,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  Wifi,
  X,
} from 'lucide-react';
import type {
  ConnectedDevice,
  FloorplanNode,
  FloorplanWall,
  RouterConfig,
  SystemStatePayload,
} from './types/wifi';
import {
  ensureWifiPermissions,
  isNativeAndroid,
  openAppSettings,
  type NativeConnectionStatus,
} from './services/madarWifiBridge';
import {
  addDeviceState,
  loadInitialRuntimeState,
  optimizeChannelState,
  resetFactoryDefaultsState,
  saveFloorplanState,
  saveRouterConfigState,
  scanEnvironmentState,
  scanLanDevicesState,
  toggleNetworkPinState,
  updateDeviceState,
} from './services/platformStore';
import { ScannerView } from './components/ScannerView';
import { DevicesView } from './components/DevicesView';
import { RouterControlView } from './components/RouterControlView';
import { CoverageMapView } from './components/CoverageMapView';
import { DiagnosticsView } from './components/DiagnosticsView';

type TabKey = 'scanner' | 'devices' | 'router' | 'coverage' | 'diagnostics';

const NAV_ITEMS: Array<{
  key: TabKey;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { key: 'scanner', label: 'المسح والطيف الترددي', shortLabel: 'المسح', icon: Radio },
  { key: 'devices', label: 'الأجهزة المتصلة', shortLabel: 'الأجهزة', icon: Laptop },
  { key: 'router', label: 'إعدادات الراوتر والأمان', shortLabel: 'الراوتر', icon: Settings },
  { key: 'coverage', label: 'خريطة التغطية', shortLabel: 'التغطية', icon: MapIcon },
  { key: 'diagnostics', label: 'مختبر التشخيص', shortLabel: 'التشخيص', icon: Activity },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('scanner');
  const [state, setState] = useState<SystemStatePayload | null>(null);
  const [nativeConnection, setNativeConnection] = useState<NativeConnectionStatus | null>(null);
  const [permissionRequired, setPermissionRequired] = useState(false);
  const [locationRequired, setLocationRequired] = useState(false);
  const [wifiDisabled, setWifiDisabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const fetchState = useCallback(async () => {
    try {
      setError(null);
      const loaded = await loadInitialRuntimeState();
      setState(loaded.state);
      setNativeConnection(loaded.nativeConnection);
      setPermissionRequired(loaded.permissionRequired);
      setLocationRequired(loaded.locationRequired);
      setWifiDisabled(loaded.wifiDisabled);
    } catch {
      setError('تعذر الاتصال بخادم إدارة الشبكة.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  const handleScan = useCallback(async () => {
    if (!state) return;
    setIsBusy(true);
    setError(null);
    try {
      const updated = await scanEnvironmentState(state);
      setState(updated.state);
      setNativeConnection(updated.nativeConnection);
      setPermissionRequired(updated.permissionRequired);
      setLocationRequired(updated.locationRequired);
      setWifiDisabled(updated.wifiDisabled);
    } catch {
      setError('حدث خطأ أثناء إعادة مسح الشبكات المحيطة.');
    } finally {
      setIsBusy(false);
    }
  }, [state]);

  const lastAutoScanRef = React.useRef<number>(0);

  // Auto-refresh real Wi-Fi state when returning from Android Settings (Location / Wi-Fi / Permissions)
  useEffect(() => {
    if (!isNativeAndroid()) return;
    const onVisibilityChange = () => {
      const now = Date.now();
      if (
        document.visibilityState === 'visible' &&
        !loading &&
        !isBusy &&
        state &&
        now - lastAutoScanRef.current > 4000
      ) {
        lastAutoScanRef.current = now;
        handleScan();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [handleScan, isBusy, loading, state]);

  const handleRequestNativePermissions = async () => {
    setIsBusy(true);
    try {
      const perm = await ensureWifiPermissions();
      if (!perm.granted) {
        await openAppSettings();
        return;
      }
      if (state) {
        const updated = await scanEnvironmentState(state);
        setState(updated.state);
        setNativeConnection(updated.nativeConnection);
        setPermissionRequired(updated.permissionRequired);
        setLocationRequired(updated.locationRequired);
        setWifiDisabled(updated.wifiDisabled);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleScanLanDevices = async () => {
    if (!state) return;
    setIsBusy(true);
    try {
      const res = await scanLanDevicesState(state);
      setState(res.state);
    } catch {
      setError('تعذر فحص الأجهزة المتصلة على الشبكة المحلية.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleOptimizeChannel = async (band: '2.4GHz' | '5GHz' | 'both') => {
    if (!state) return;
    setIsBusy(true);
    try {
      const next = await optimizeChannelState(state, band);
      setState(next);
    } catch {
      setError('تعذر تطبيق القناة المثلى على الراوتر.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleTogglePin = async (networkId: string) => {
    if (!state) return;
    try {
      const next = await toggleNetworkPinState(state, networkId);
      setState(next);
    } catch {
      // Ignore transient failure
    }
  };

  const handleUpdateDevice = async (id: string, patch: Partial<ConnectedDevice>) => {
    if (!state) return;
    setIsBusy(true);
    try {
      const next = await updateDeviceState(state, id, patch);
      setState(next);
    } catch {
      setError('تعذر تحديث إعدادات الجهاز.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddDevice = async (payload: {
    name: string;
    mac: string;
    ip: string;
    band: '2.4GHz' | '5GHz';
    status: 'connected' | 'blocked';
  }) => {
    if (!state) return;
    setIsBusy(true);
    try {
      const next = await addDeviceState(state, payload);
      setState(next);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveConfig = async (patch: Partial<RouterConfig>) => {
    if (!state) return;
    setIsBusy(true);
    try {
      const next = await saveRouterConfigState(state, patch);
      setState(next);
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveFloorplan = async (nodes: FloorplanNode[], walls: FloorplanWall[]) => {
    if (!state) return;
    setIsBusy(true);
    try {
      const next = await saveFloorplanState(state, nodes, walls);
      setState(next);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReset = async () => {
    setIsBusy(true);
    try {
      const next = await resetFactoryDefaultsState();
      setState(next);
    } finally {
      setIsBusy(false);
    }
  };

  const activeNav = NAV_ITEMS.find((item) => item.key === activeTab)!;

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-slate-950/40 z-40 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Workspace Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 right-0 z-50 h-screen w-64 shrink-0 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col justify-between transition-transform duration-200 lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
        }`}
      >
        <div>
          <div className="h-14 lg:h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
              <Wifi className="w-5 h-5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
                مدار الواي فاي
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="إغلاق القائمة الجانبية"
              className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="p-3 space-y-1" aria-label="التنقل الرئيسي">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.key);
                    setMobileNavOpen(false);
                  }}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 min-h-[44px] rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-400'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Active Router Summary Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          {state && (
            <div className="text-xs space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {state.routerConfig.primarySsid}
              </div>
              <div className="text-slate-500 dark:text-slate-400 font-mono" dir="ltr">
                2.4G CH {state.routerConfig.band24Channel} · 5G CH {state.routerConfig.band5Channel}
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                {state.routerConfig.security} · {state.routerConfig.txPowerPercent}% طاقة
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={handleReset}
            className="w-full py-2 px-3 min-h-[40px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 rounded-lg transition-colors flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>استعادة الإعدادات الافتراضية</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (compact 56px on mobile so Top + Bottom bar <= 15% of viewport) */}
        <header className="h-14 lg:h-16 px-4 sm:px-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="فتح القائمة الجانبية"
              className="lg:hidden p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              <Menu className="w-5 h-5" />
            </button>

            <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
              {activeNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
              className="p-2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleScan}
              aria-label="مسح الشبكات المحيطة"
              className="px-3.5 sm:px-4 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">مسح الشبكات المحيطة</span>
              <span className="sm:hidden">مسح</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 pb-20 lg:pb-6 max-w-[1440px] w-full mx-auto">
          {error && (
            <div role="alert" className="mb-6 p-4 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-sm text-rose-700 dark:text-rose-400">
              {error}
            </div>
          )}

          {loading || !state ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true">
              {[1, 2, 3, 4].map((k) => (
                <div
                  key={k}
                  className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <>
              {activeTab === 'scanner' && (
                <ScannerView
                  networks={state.networks}
                  routerConfig={state.routerConfig}
                  lastScanAt={state.lastScanAt}
                  isBusy={isBusy}
                  permissionRequired={permissionRequired}
                  locationRequired={locationRequired}
                  wifiDisabled={wifiDisabled}
                  nativeConnection={nativeConnection}
                  onRequestNativePermissions={handleRequestNativePermissions}
                  onRescan={handleScan}
                  onOptimizeChannel={handleOptimizeChannel}
                  onTogglePin={handleTogglePin}
                  onInspectInRouter={() => setActiveTab('router')}
                />
              )}
              {activeTab === 'devices' && (
                <DevicesView
                  devices={state.devices}
                  nativeConnection={nativeConnection}
                  isBusy={isBusy}
                  onScanLanDevices={handleScanLanDevices}
                  onUpdateDevice={handleUpdateDevice}
                  onAddDevice={handleAddDevice}
                />
              )}
              {activeTab === 'router' && (
                <RouterControlView
                  routerConfig={state.routerConfig}
                  networks={state.networks}
                  nativeConnection={nativeConnection}
                  isBusy={isBusy}
                  onSaveConfig={handleSaveConfig}
                  onOptimizeChannel={handleOptimizeChannel}
                />
              )}
              {activeTab === 'coverage' && (
                <CoverageMapView
                  nodes={state.floorplanNodes}
                  walls={state.floorplanWalls}
                  isBusy={isBusy}
                  onSaveFloorplan={handleSaveFloorplan}
                />
              )}
              {activeTab === 'diagnostics' && <DiagnosticsView />}
            </>
          )}
        </main>
      </div>

      {/* Native-Style Mobile Bottom Tab Bar (60px height) */}
      <nav
        aria-label="التنقل السريع للجوال"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-[60px] pb-safe bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 items-center"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center min-h-[44px] py-1 transition-colors ${
                isActive
                  ? 'text-sky-600 dark:text-sky-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
              <span className="text-[10px] mt-0.5 leading-tight whitespace-nowrap">
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
