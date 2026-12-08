import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  QrCode,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  connectToNativeWifi,
  isNativeAndroid,
  openRouterGateway,
  type NativeConnectionStatus,
} from '../services/madarWifiBridge';
import type {
  RouterConfig,
  SecurityFinding,
  SecurityProtocol,
  SurroundingNetwork,
} from '../types/wifi';
import {
  CHANNELS_24GHZ,
  CHANNELS_5GHZ,
  evaluatePasswordStrength,
  formatWifiQrPayload,
  generateStrongWifiPassword,
  runSecurityAudit,
} from '../utils/wifiPhysics';

interface RouterControlViewProps {
  routerConfig: RouterConfig;
  networks: SurroundingNetwork[];
  nativeConnection?: NativeConnectionStatus | null;
  isBusy: boolean;
  onSaveConfig: (patch: Partial<RouterConfig>) => Promise<void>;
  onOptimizeChannel: (band: '2.4GHz' | '5GHz' | 'both') => Promise<void>;
}

export const RouterControlView: React.FC<RouterControlViewProps> = ({
  routerConfig,
  networks,
  nativeConnection = null,
  isBusy,
  onSaveConfig,
  onOptimizeChannel,
}) => {
  const nativeMode = isNativeAndroid();
  const [gatewayInput, setGatewayInput] = useState(nativeConnection?.gatewayIp || '192.168.1.1');
  const [draft, setDraft] = useState<RouterConfig>(routerConfig);
  const [showPrimaryPass, setShowPrimaryPass] = useState(false);
  const [showGuestPass, setShowGuestPass] = useState(false);
  const [copiedPass, setCopiedPass] = useState(false);
  const [qrTarget, setQrTarget] = useState<'primary' | 'guest'>('primary');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(routerConfig);
  }, [routerConfig]);

  useEffect(() => {
    if (nativeConnection?.gatewayIp && nativeConnection.gatewayIp !== '0.0.0.0') {
      setGatewayInput(nativeConnection.gatewayIp);
    }
  }, [nativeConnection?.gatewayIp]);

  const passStrength = useMemo(
    () => evaluatePasswordStrength(draft.primaryPassword),
    [draft.primaryPassword]
  );

  const findings = useMemo(
    () => runSecurityAudit(networks, draft),
    [networks, draft]
  );

  const qrPayload = useMemo(() => {
    if (qrTarget === 'guest') {
      return formatWifiQrPayload(
        draft.guestSsid,
        draft.guestPassword,
        'WPA2-PSK',
        false
      );
    }
    return formatWifiQrPayload(
      draft.primarySsid,
      draft.primaryPassword,
      draft.security,
      false
    );
  }, [qrTarget, draft]);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(qrPayload, {
      width: 240,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [qrPayload]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaveNotice(null);

    if (!draft.primarySsid.trim()) {
      setFormError('اسم الشبكة الرئيسية (SSID) مطلوب.');
      return;
    }
    if (draft.security !== 'Open' && draft.primaryPassword.length < 8) {
      setFormError('كلمة مرور الواي فاي يجب أن تكون 8 أحرف على الأقل.');
      return;
    }
    if (draft.guestEnabled && !draft.guestSsid.trim()) {
      setFormError('يرجى إدخال اسم شبكة الضيوف.');
      return;
    }

    await onSaveConfig(draft);
    setSaveNotice('تم حفظ وتطبيق إعدادات الشبكة بنجاح.');
  };

  const handleQuickFix = async (finding: SecurityFinding) => {
    setSaveNotice(null);
    if (finding.fixKey === 'enable_wpa3') {
      await onSaveConfig({ security: 'WPA2/WPA3' });
    } else if (finding.fixKey === 'disable_wps') {
      await onSaveConfig({ wpsEnabled: false });
    } else if (finding.fixKey === 'isolate_guest') {
      await onSaveConfig({ guestIsolated: true });
    } else if (finding.fixKey === 'strengthen_password') {
      await onSaveConfig({ primaryPassword: `${draft.primaryPassword}_2026#Safe` });
    } else if (finding.fixKey === 'switch_channel') {
      await onOptimizeChannel('2.4GHz');
    }
    setSaveNotice(`تم تنفيذ المعالجة: ${finding.actionLabel}`);
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `wifi-qr-${qrTarget === 'primary' ? draft.primarySsid : draft.guestSsid}.png`;
    a.click();
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Main Router Settings Form */}
      <form
        onSubmit={handleSubmit}
        className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              إعدادات نقطة الوصول والراوتر
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              إدارة اسم الشبكة، التشفير، طاقة البث، القنوات اللاسلكية، وشبكة الضيوف
            </p>
          </div>
          <button
            type="submit"
            disabled={isBusy}
            className="px-5 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            حفظ وتطبيق الإعدادات
          </button>
        </div>

        {formError && (
          <div role="alert" className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-400">
            {formError}
          </div>
        )}
        {saveNotice && (
          <div role="status" className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            {saveNotice}
          </div>
        )}

        {/* Primary Network Fields */}
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            01. الشبكة الرئيسية والتشفير
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="primary-ssid" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                اسم الشبكة (SSID)
              </label>
              <input
                id="primary-ssid"
                type="text"
                value={draft.primarySsid}
                onChange={(e) => setDraft({ ...draft, primarySsid: e.target.value })}
                className="w-full px-3 py-2 min-h-[40px] text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="primary-pass" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  كلمة المرور {nativeMode ? '(لتوليد QR والاتصال الفعلي)' : ''}
                </label>
                {draft.primaryPassword && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {passStrength.label} ({passStrength.entropyBits} bit)
                  </span>
                )}
              </div>
              <div className="relative">
                <input
                  id="primary-pass"
                  type={showPrimaryPass ? 'text' : 'password'}
                  dir="ltr"
                  value={draft.primaryPassword}
                  placeholder={nativeMode ? 'أدخل كلمة مرور الشبكة أو ولّد واحدة قوية' : ''}
                  onChange={(e) => setDraft({ ...draft, primaryPassword: e.target.value })}
                  className="w-full pl-24 pr-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <div className="absolute left-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      const generated = generateStrongWifiPassword(16);
                      setDraft({ ...draft, primaryPassword: generated });
                      setShowPrimaryPass(true);
                    }}
                    title="توليد كلمة مرور عشوائية قوية"
                    aria-label="توليد كلمة مرور قوية"
                    className="p-1.5 text-sky-600 hover:text-sky-700 dark:text-sky-400"
                  >
                    <Sparkles className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!draft.primaryPassword) return;
                      await navigator.clipboard.writeText(draft.primaryPassword).catch(() => {});
                      setCopiedPass(true);
                      setTimeout(() => setCopiedPass(false), 1600);
                    }}
                    title="نسخ كلمة المرور"
                    aria-label="نسخ كلمة المرور"
                    className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {copiedPass ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPrimaryPass((v) => !v)}
                    aria-label={showPrimaryPass ? 'إخفاء كلمة مرور الشبكة الرئيسية' : 'إظهار كلمة مرور الشبكة الرئيسية'}
                    className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showPrimaryPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              {nativeMode && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!draft.primarySsid || draft.primarySsid === 'غير متصل بشبكة'}
                    onClick={async () => {
                      try {
                        await connectToNativeWifi(draft.primarySsid, draft.primaryPassword, draft.security);
                        setSaveNotice(`تم إرسال بيانات ${draft.primarySsid} لحفظها في إعدادات واي فاي الهاتف.`);
                      } catch (err) {
                        setFormError(err instanceof Error ? err.message : 'تعذر حفظ الشبكة على الهاتف.');
                      }
                    }}
                    className="px-3 py-1.5 min-h-[34px] text-xs font-medium border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>تطبيق على الهاتف</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openRouterGateway(gatewayInput)}
                    className="px-3 py-1.5 min-h-[34px] text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>تغييرها في الراوتر</span>
                  </button>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="security-protocol" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                بروتوكول التشفير
              </label>
              <select
                id="security-protocol"
                value={draft.security}
                onChange={(e) => setDraft({ ...draft, security: e.target.value as SecurityProtocol })}
                className="w-full px-3 py-2 min-h-[40px] text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="WPA3-SAE">WPA3-SAE (أقصى أمان)</option>
                <option value="WPA2/WPA3">WPA2 / WPA3 مختلط (موصى به)</option>
                <option value="WPA2-PSK">WPA2-PSK (AES)</option>
                <option value="Open">مفتوحة بدون تشفير</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                طاقة الإرسال (TX Power)
              </span>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg" role="group" aria-label="طاقة الإرسال">
                {([25, 50, 75, 100] as const).map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setDraft({ ...draft, txPowerPercent: pct })}
                    className={`py-1.5 min-h-[34px] text-xs font-mono font-medium rounded-md transition-colors ${
                      draft.txPowerPercent === pct
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-2">
            <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.bandSteering}
                onChange={(e) => setDraft({ ...draft, bandSteering: e.target.checked })}
                className="w-4 h-4 accent-sky-600 rounded"
              />
              <span>توجيه النطاق التلقائي (Band Steering 2.4 / 5 GHz)</span>
            </label>

            <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.wpsEnabled}
                onChange={(e) => setDraft({ ...draft, wpsEnabled: e.target.checked })}
                className="w-4 h-4 accent-sky-600 rounded"
              />
              <span>تفعيل الاقتران السريع WPS (غير موصى به أمنياً)</span>
            </label>
          </div>
        </div>

        {/* Radio Channels */}
        <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            02. القنوات اللاسلكية وعرض النطاق
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label htmlFor="ch-24" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                قناة 2.4 GHz
              </label>
              <select
                id="ch-24"
                value={draft.band24Channel}
                onChange={(e) => setDraft({ ...draft, band24Channel: Number(e.target.value) })}
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {CHANNELS_24GHZ.map((ch) => (
                  <option key={ch} value={ch}>
                    CH {ch}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="w-24" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                عرض 2.4 GHz
              </label>
              <select
                id="w-24"
                value={draft.width24}
                onChange={(e) => setDraft({ ...draft, width24: Number(e.target.value) as 20 | 40 })}
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value={20}>20 MHz</option>
                <option value={40}>40 MHz</option>
              </select>
            </div>

            <div>
              <label htmlFor="ch-5" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                قناة 5 GHz
              </label>
              <select
                id="ch-5"
                value={draft.band5Channel}
                onChange={(e) => setDraft({ ...draft, band5Channel: Number(e.target.value) })}
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                {CHANNELS_5GHZ.map((ch) => (
                  <option key={ch} value={ch}>
                    CH {ch}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="w-5" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                عرض 5 GHz
              </label>
              <select
                id="w-5"
                value={draft.width5}
                onChange={(e) =>
                  setDraft({ ...draft, width5: Number(e.target.value) as 20 | 40 | 80 | 160 })
                }
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value={20}>20 MHz</option>
                <option value={40}>40 MHz</option>
                <option value={80}>80 MHz</option>
                <option value={160}>160 MHz</option>
              </select>
            </div>
          </div>
        </div>

        {/* Guest Network & DNS */}
        <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              03. شبكة الضيوف وخوادم DNS
            </h3>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.guestEnabled}
                onChange={(e) => setDraft({ ...draft, guestEnabled: e.target.checked })}
                className="w-4 h-4 accent-sky-600 rounded"
              />
              <span>تفعيل شبكة الضيوف</span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="guest-ssid" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                اسم شبكة الضيوف
              </label>
              <input
                id="guest-ssid"
                type="text"
                disabled={!draft.guestEnabled}
                value={draft.guestSsid}
                onChange={(e) => setDraft({ ...draft, guestSsid: e.target.value })}
                className="w-full px-3 py-2 min-h-[40px] text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg disabled:opacity-50"
              />
            </div>

            <div>
              <label htmlFor="guest-pass" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                كلمة مرور الضيوف
              </label>
              <div className="relative">
                <input
                  id="guest-pass"
                  type={showGuestPass ? 'text' : 'password'}
                  dir="ltr"
                  disabled={!draft.guestEnabled}
                  value={draft.guestPassword}
                  onChange={(e) => setDraft({ ...draft, guestPassword: e.target.value })}
                  className="w-full pl-10 pr-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={() => setShowGuestPass((v) => !v)}
                  aria-label={showGuestPass ? 'إخفاء كلمة مرور الضيوف' : 'إظهار كلمة مرور الضيوف'}
                  className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showGuestPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="dns-primary" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                DNS الأساسي
              </label>
              <input
                id="dns-primary"
                type="text"
                dir="ltr"
                value={draft.dnsPrimary}
                onChange={(e) => setDraft({ ...draft, dnsPrimary: e.target.value })}
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="dns-secondary" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                DNS الاحتياطي
              </label>
              <input
                id="dns-secondary"
                type="text"
                dir="ltr"
                value={draft.dnsSecondary}
                onChange={(e) => setDraft({ ...draft, dnsSecondary: e.target.value })}
                className="w-full px-3 py-2 min-h-[40px] text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
              />
            </div>
          </div>

          {draft.guestEnabled && (
            <label className="inline-flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.guestIsolated}
                onChange={(e) => setDraft({ ...draft, guestIsolated: e.target.checked })}
                className="w-4 h-4 accent-sky-600 rounded"
              />
              <span>عزل أجهزة الضيوف عن الشبكة المحلية (AP Isolation)</span>
            </label>
          )}
        </div>
      </form>

      {/* Right Column: Live QR Share & Security Audit */}
      <div className="xl:col-span-4 space-y-6">
        {/* Scannable Wi-Fi QR Code */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <QrCode className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                رمز QR للاتصال
              </h3>
            </div>
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setQrTarget('primary')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                  qrTarget === 'primary'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                الرئيسية
              </button>
              <button
                type="button"
                disabled={!draft.guestEnabled}
                onClick={() => setQrTarget('guest')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md disabled:opacity-40 ${
                  qrTarget === 'guest'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                الضيوف
              </button>
            </div>
          </div>

          <div className="pt-5 flex flex-col items-center text-center">
            {qrDataUrl ? (
              <div className="p-3 bg-white border border-slate-200 rounded-xl">
                <img
                  src={qrDataUrl}
                  alt={`رمز QR للاتصال بشبكة ${qrTarget === 'primary' ? draft.primarySsid : draft.guestSsid}`}
                  className="w-44 h-44"
                  referrerPolicy="no-referrer"
                />
              </div>
            ) : (
              <div className="w-44 h-44 bg-slate-100 dark:bg-slate-800 rounded-xl flex items-center justify-center text-xs text-slate-500">
                جاري توليد الرمز...
              </div>
            )}

            <div className="mt-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
              {qrTarget === 'primary' ? draft.primarySsid : draft.guestSsid}
            </div>
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              امسح الرمز بكاميرا الهاتف للانضمام التلقائي
            </div>

            <button
              type="button"
              onClick={handleDownloadQr}
              disabled={!qrDataUrl}
              className="mt-4 w-full py-2 px-4 min-h-[40px] text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>تنزيل بطاقة QR</span>
            </button>
          </div>
        </section>

        {/* Security Audit Panel */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              التدقيق الأمني وكشف المخاطر
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {findings.length} ملاحظات
            </span>
          </div>

          {findings.length === 0 ? (
            <div className="py-6 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                إعدادات الشبكة محصّنة بالكامل
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                لا توجد ثغرات أمنية أو شبكات توأمية مشبوهة في النطاق المحيط.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {findings.map((item) => (
                <div key={item.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-start gap-2">
                    {item.severity === 'high' ? (
                      <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : item.severity === 'medium' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {item.description}
                      </p>
                    </div>
                  </div>
                  {item.actionLabel && item.fixKey && (
                    <div className="pr-6">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleQuickFix(item)}
                        className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-slate-900 dark:bg-sky-600 hover:bg-slate-800 dark:hover:bg-sky-700 text-white rounded-lg transition-colors"
                      >
                        {item.actionLabel}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Real Router Admin Gateway */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            بوابة إدارة الراوتر الفعلية
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            افتح صفحة الإدارة الفعلية للراوتر على شبكتك لتغيير كلمة المرور، حظر المستخدمين بـ MAC، أو تعديل القناة مباشرة:
          </p>
          <div className="flex items-center gap-2">
            <label htmlFor="gateway-ip-input" className="sr-only">
              عنوان بوابة الراوتر
            </label>
            <input
              id="gateway-ip-input"
              type="text"
              dir="ltr"
              value={gatewayInput}
              onChange={(e) => setGatewayInput(e.target.value)}
              className="flex-1 px-3 py-2 min-h-[40px] text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
            <button
              type="button"
              onClick={() => openRouterGateway(gatewayInput)}
              className="px-3.5 py-2 min-h-[40px] text-xs font-medium bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              <span>فتح البوابة</span>
            </button>
          </div>
          {!nativeMode && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                تحويل المشروع إلى APK عبر GitHub Actions:
              </div>
              <div>1. ارفع المشروع إلى مستودع GitHub الخاص بك.</div>
              <div>2. افتح تبويب Actions وشغّل مسار Build Android APK.</div>
              <div>3. نزّل ملف Madar-WiFi-APK مباشرة وثبّته على هاتف أندرويد.</div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
