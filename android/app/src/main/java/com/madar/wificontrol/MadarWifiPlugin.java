package com.madar.wificontrol;

import android.Manifest;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.DhcpInfo;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.TrafficStats;
import android.net.Uri;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSuggestion;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.FileReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(
    name = "MadarWifi",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        ),
        @Permission(
            alias = "nearby",
            strings = {
                "android.permission.NEARBY_WIFI_DEVICES"
            }
        )
    }
)
public class MadarWifiPlugin extends Plugin {

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private long prevRxBytes = -1L;
    private long prevTxBytes = -1L;
    private long prevTrafficTs = 0L;

    private boolean hasWifiScanPermission() {
        boolean fine = ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED;

        if (Build.VERSION.SDK_INT >= 33) {
            boolean nearby = ContextCompat.checkSelfPermission(
                getContext(),
                "android.permission.NEARBY_WIFI_DEVICES"
            ) == PackageManager.PERMISSION_GRANTED;
            return fine && nearby;
        }
        return fine;
    }

    private boolean isLocationServiceEnabled() {
        Context ctx = getContext();
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return lm.isLocationEnabled();
            }
            boolean gps = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
            boolean network = lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
            return gps || network;
        }
        try {
            int mode = Settings.Secure.getInt(
                ctx.getContentResolver(),
                Settings.Secure.LOCATION_MODE,
                Settings.Secure.LOCATION_MODE_OFF
            );
            return mode != Settings.Secure.LOCATION_MODE_OFF;
        } catch (Exception ignored) {
            return true;
        }
    }

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (hasWifiScanPermission()) {
            JSObject res = new JSObject();
            res.put("granted", true);
            res.put("locationEnabled", isLocationServiceEnabled());
            call.resolve(res);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissionForAliases(new String[] { "location", "nearby" }, call, "permissionsCallback");
        } else {
            requestPermissionForAlias("location", call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", hasWifiScanPermission());
        res.put("locationEnabled", isLocationServiceEnabled());
        res.put("fineState", getPermissionState("location").toString());
        call.resolve(res);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void scanSurroundingNetworks(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة على هذا الجهاز");
            return;
        }

        boolean wifiEnabled = wifiManager.isWifiEnabled();
        boolean locationEnabled = isLocationServiceEnabled();

        if (!hasWifiScanPermission()) {
            JSObject res = new JSObject();
            res.put("permissionRequired", true);
            res.put("wifiEnabled", wifiEnabled);
            res.put("locationEnabled", locationEnabled);
            res.put("networks", new JSArray());
            call.resolve(res);
            return;
        }

        if (!wifiEnabled || !locationEnabled) {
            JSObject res = new JSObject();
            res.put("permissionRequired", false);
            res.put("wifiEnabled", wifiEnabled);
            res.put("locationEnabled", locationEnabled);
            res.put("networks", new JSArray());
            call.resolve(res);
            return;
        }

        final AtomicBoolean settled = new AtomicBoolean(false);
        final BroadcastReceiver[] receiverHolder = new BroadcastReceiver[1];

        Runnable finishScan = () -> {
            if (!settled.compareAndSet(false, true)) return;
            if (receiverHolder[0] != null) {
                try {
                    getContext().unregisterReceiver(receiverHolder[0]);
                } catch (Exception ignored) {}
            }
            JSArray networks = buildScanResultsArray(wifiManager);
            JSObject res = new JSObject();
            res.put("permissionRequired", false);
            res.put("wifiEnabled", wifiManager.isWifiEnabled());
            res.put("locationEnabled", isLocationServiceEnabled());
            res.put("networks", networks);
            call.resolve(res);
        };

        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                mainHandler.removeCallbacks(finishScan);
                finishScan.run();
            }
        };
        receiverHolder[0] = receiver;

        IntentFilter filter = new IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION);
        if (Build.VERSION.SDK_INT >= 33) {
            getContext().registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            getContext().registerReceiver(receiver, filter);
        }

        boolean started = false;
        try {
            started = wifiManager.startScan();
        } catch (Exception ignored) {
            started = false;
        }

        long waitMs = started ? 3500L : 400L;
        mainHandler.postDelayed(finishScan, waitMs);
    }

    @SuppressWarnings("deprecation")
    private JSArray buildScanResultsArray(WifiManager wifiManager) {
        WifiInfo currentInfo = wifiManager.getConnectionInfo();
        String connectedBssid = currentInfo != null && currentInfo.getBSSID() != null
            ? currentInfo.getBSSID().toUpperCase(Locale.US)
            : "";

        List<ScanResult> rawResults = null;
        try {
            rawResults = wifiManager.getScanResults();
        } catch (SecurityException ignored) {
            rawResults = Collections.emptyList();
        }

        JSArray networks = new JSArray();
        if (rawResults == null || rawResults.isEmpty()) {
            return networks;
        }

        List<ScanResult> sorted = new ArrayList<>(rawResults);
        Collections.sort(sorted, new Comparator<ScanResult>() {
            @Override
            public int compare(ScanResult a, ScanResult b) {
                return Integer.compare(b.level, a.level);
            }
        });

        for (int i = 0; i < sorted.size(); i++) {
            ScanResult sr = sorted.get(i);
            String bssid = sr.BSSID != null ? sr.BSSID.toUpperCase(Locale.US) : ("00:00:00:00:00:" + i);
            String rawSsid = sr.SSID != null ? sr.SSID.trim() : "";
            boolean isHidden = rawSsid.isEmpty();
            String ssid = isHidden ? "شبكة مخفية" : rawSsid;

            int freq = sr.frequency;
            String band = freq >= 4900 ? "5GHz" : "2.4GHz";
            int channel = frequencyToChannel(freq);
            int widthMHz = mapChannelWidth(sr.channelWidth);
            int rssi = sr.level;
            String caps = sr.capabilities != null ? sr.capabilities.toUpperCase(Locale.US) : "";
            String security = mapSecurity(caps);
            boolean wps = caps.contains("WPS");
            boolean isManaged = !connectedBssid.isEmpty() && bssid.equals(connectedBssid);

            double distanceMeters = Math.round(
                Math.pow(10.0, (27.55 - (20.0 * Math.log10(Math.max(2400, freq))) + Math.abs(rssi)) / 20.0) * 10.0
            ) / 10.0;

            JSObject obj = new JSObject();
            obj.put("id", "scan-" + bssid.replace(":", "") + "-" + freq);
            obj.put("ssid", ssid);
            obj.put("bssid", bssid);
            obj.put("band", band);
            obj.put("channel", channel);
            obj.put("widthMHz", widthMHz);
            obj.put("rssiDbm", rssi);
            obj.put("noiseDbm", band.equals("5GHz") ? -95 : -92);
            obj.put("security", security);
            obj.put("wpsEnabled", wps);
            obj.put("vendor", isManaged ? "شبكتك المتصلة حالياً (" + lookupOuiPrefix(bssid) + ")" : lookupOuiPrefix(bssid));
            obj.put("isHidden", isHidden);
            obj.put("isManaged", isManaged);
            obj.put("distanceMeters", Math.max(1, Math.round(distanceMeters)));
            obj.put("lastSeen", "مباشر");
            networks.put(obj);
        }

        return networks;
    }

    @SuppressWarnings("deprecation")
    private JSObject readConnectionSnapshot(WifiManager wifiManager) {
        WifiInfo wifiInfo = wifiManager.getConnectionInfo();
        DhcpInfo dhcp = wifiManager.getDhcpInfo();
        String ipAddress = dhcp != null ? intToIp(dhcp.ipAddress) : "";
        String gatewayIp = dhcp != null ? intToIp(dhcp.gateway) : "";
        String netmask = dhcp != null ? intToIp(dhcp.netmask) : "";
        String dns1 = dhcp != null ? intToIp(dhcp.dns1) : "";
        String dns2 = dhcp != null ? intToIp(dhcp.dns2) : "";
        boolean hasWifiTransport = false;

        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null) {
            Network activeNet = cm.getActiveNetwork();
            if (activeNet != null) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(activeNet);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    hasWifiTransport = true;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && caps.getTransportInfo() instanceof WifiInfo) {
                        WifiInfo modernInfo = (WifiInfo) caps.getTransportInfo();
                        if (wifiInfo == null || "<unknown ssid>".equalsIgnoreCase(cleanSsid(wifiInfo.getSSID()))) {
                            wifiInfo = modernInfo;
                        }
                    }
                }
                LinkProperties lp = cm.getLinkProperties(activeNet);
                if (lp != null && hasWifiTransport) {
                    for (LinkAddress la : lp.getLinkAddresses()) {
                        if (la.getAddress() instanceof Inet4Address) {
                            ipAddress = la.getAddress().getHostAddress();
                            netmask = prefixLengthToNetmask(la.getPrefixLength());
                            break;
                        }
                    }
                    for (RouteInfo route : lp.getRoutes()) {
                        if (isDefaultV4Route(route)) {
                            gatewayIp = route.getGateway().getHostAddress();
                            break;
                        }
                    }
                    List<InetAddress> dnsList = lp.getDnsServers();
                    if (dnsList != null) {
                        List<String> v4Dns = new ArrayList<>();
                        for (InetAddress d : dnsList) {
                            if (d instanceof Inet4Address) {
                                v4Dns.add(d.getHostAddress());
                            }
                        }
                        if (v4Dns.size() >= 1) dns1 = v4Dns.get(0);
                        if (v4Dns.size() >= 2) dns2 = v4Dns.get(1);
                    }
                }
            }
        }

        String cleanedSsid = wifiInfo != null ? cleanSsid(wifiInfo.getSSID()) : "";
        boolean ssidKnown = !cleanedSsid.isEmpty() && !"<unknown ssid>".equalsIgnoreCase(cleanedSsid);
        boolean connected = hasWifiTransport || (wifiInfo != null && wifiInfo.getNetworkId() != -1 && ssidKnown);

        int linkSpeed = connected && wifiInfo != null ? wifiInfo.getLinkSpeed() : 0;
        int txLinkSpeed = linkSpeed;
        int rxLinkSpeed = linkSpeed;
        String wifiStandard = "Wi-Fi";

        if (connected && wifiInfo != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int tx = wifiInfo.getTxLinkSpeedMbps();
                int rx = wifiInfo.getRxLinkSpeedMbps();
                if (tx > 0) txLinkSpeed = tx;
                if (rx > 0) rxLinkSpeed = rx;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                wifiStandard = mapWifiStandard(wifiInfo.getWifiStandard());
            } else {
                wifiStandard = wifiInfo.getFrequency() >= 4900 ? "Wi-Fi 5 (5GHz)" : "Wi-Fi 4 (2.4GHz)";
            }
        }

        int freqMHz = connected && wifiInfo != null ? wifiInfo.getFrequency() : 0;

        JSObject res = new JSObject();
        res.put("wifiEnabled", wifiManager.isWifiEnabled());
        res.put("locationEnabled", isLocationServiceEnabled());
        res.put("connected", connected);
        res.put("ssid", connected ? (ssidKnown ? cleanedSsid : "شبكة Wi-Fi متصلة (فعّل الموقع لعرض الاسم)") : "");
        res.put("bssid", connected && wifiInfo != null && wifiInfo.getBSSID() != null ? wifiInfo.getBSSID().toUpperCase(Locale.US) : "");
        res.put("rssiDbm", connected && wifiInfo != null ? wifiInfo.getRssi() : -95);
        res.put("linkSpeedMbps", linkSpeed);
        res.put("txLinkSpeedMbps", txLinkSpeed);
        res.put("rxLinkSpeedMbps", rxLinkSpeed);
        res.put("wifiStandard", wifiStandard);
        res.put("frequencyMHz", freqMHz);
        res.put("channel", freqMHz > 0 ? frequencyToChannel(freqMHz) : 0);
        res.put("ipAddress", ipAddress);
        res.put("gatewayIp", gatewayIp);
        res.put("netmask", netmask);
        res.put("dns1", dns1);
        res.put("dns2", dns2);
        return res;
    }

    @PluginMethod
    public void getConnectionStatus(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }
        call.resolve(readConnectionSnapshot(wifiManager));
    }

    @PluginMethod
    public void getLiveTelemetry(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }
        JSObject snap = readConnectionSnapshot(wifiManager);

        long now = System.currentTimeMillis();
        long rxTotal = TrafficStats.getTotalRxBytes();
        long txTotal = TrafficStats.getTotalTxBytes();
        double liveRxMbps = 0.0;
        double liveTxMbps = 0.0;

        if (rxTotal >= 0 && txTotal >= 0 && prevTrafficTs > 0 && prevRxBytes >= 0 && prevTxBytes >= 0) {
            long dtMs = Math.max(100L, now - prevTrafficTs);
            long dRx = Math.max(0L, rxTotal - prevRxBytes);
            long dTx = Math.max(0L, txTotal - prevTxBytes);
            liveRxMbps = Math.round(((dRx * 8.0) / (dtMs * 1000.0)) * 100.0) / 100.0;
            liveTxMbps = Math.round(((dTx * 8.0) / (dtMs * 1000.0)) * 100.0) / 100.0;
        }
        if (rxTotal >= 0 && txTotal >= 0) {
            prevRxBytes = rxTotal;
            prevTxBytes = txTotal;
            prevTrafficTs = now;
        }

        snap.put("liveRxMbps", liveRxMbps);
        snap.put("liveTxMbps", liveTxMbps);
        snap.put("totalRxMb", rxTotal >= 0 ? Math.round((rxTotal / (1024.0 * 1024.0)) * 10.0) / 10.0 : 0.0);
        snap.put("totalTxMb", txTotal >= 0 ? Math.round((txTotal / (1024.0 * 1024.0)) * 10.0) / 10.0 : 0.0);
        snap.put("timestampMs", now);
        call.resolve(snap);
    }

    @PluginMethod
    public void runNativeSpeedTest(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }
        JSObject connSnap = readConnectionSnapshot(wifiManager);
        final String gatewayIp = connSnap.getString("gatewayIp", "");

        executor.submit(() -> {
            // Phase 1: Real Gateway & Internet Ping + Jitter + Packet Loss
            emitSpeedProgress("ping", "قياس زمن الاستجابة (Ping & Jitter)...", 10, 0, 0, 0, 0);

            List<Double> gwPings = new ArrayList<>();
            if (gatewayIp != null && !gatewayIp.isEmpty() && !gatewayIp.equals("0.0.0.0")) {
                for (int i = 0; i < 4; i++) {
                    double rtt = measureTcpConnectMs(gatewayIp, 80, 1200);
                    if (rtt < 0) rtt = measureTcpConnectMs(gatewayIp, 443, 1200);
                    if (rtt < 0) rtt = measureTcpConnectMs(gatewayIp, 53, 1200);
                    if (rtt >= 0) gwPings.add(rtt);
                }
            }
            double gatewayPingMs = gwPings.isEmpty() ? 0.0 : round1(avgList(gwPings));

            List<Double> inetPings = new ArrayList<>();
            int attempts = 6;
            for (int i = 0; i < attempts; i++) {
                double rtt = measureTcpConnectMs("1.1.1.1", 443, 2000);
                if (rtt < 0) rtt = measureTcpConnectMs("8.8.8.8", 443, 2000);
                if (rtt >= 0) inetPings.add(rtt);
            }

            if (inetPings.isEmpty()) {
                JSObject offlineRes = new JSObject();
                offlineRes.put("internetReachable", false);
                offlineRes.put("pingMs", 0);
                offlineRes.put("gatewayPingMs", gatewayPingMs);
                offlineRes.put("jitterMs", 0);
                offlineRes.put("packetLossPercent", 100);
                offlineRes.put("downloadMbps", 0);
                offlineRes.put("uploadMbps", 0);
                offlineRes.put("note", "الشبكة متصلة محلياً لكن لا يوجد وصول فعلي إلى الإنترنت");
                call.resolve(offlineRes);
                return;
            }

            double avgPing = round1(avgList(inetPings));
            double jitter = round1(computeJitter(inetPings));
            double packetLoss = round1(((attempts - inetPings.size()) * 100.0) / attempts);

            emitSpeedProgress("download", "قياس سرعة التحميل الفعلية...", 28, avgPing, jitter, 0, 0);

            // Phase 2: Real HTTP Download Benchmark (no CORS limits in Java!)
            String[] downloadUrls = new String[] {
                "https://speed.cloudflare.com/__down?bytes=8000000&t=" + System.currentTimeMillis(),
                "https://proof.ovh.net/files/10Mb.dat",
                "https://ash-speed.hetzner.com/10MB.bin"
            };
            double downloadMbps = 0.0;
            String speedServer = "";

            for (String urlStr : downloadUrls) {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(urlStr);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(4500);
                    conn.setReadTimeout(6000);
                    conn.setRequestProperty("User-Agent", "MadarWifi-Android/2.0");
                    conn.setRequestProperty("Cache-Control", "no-store");

                    if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                        byte[] buf = new byte[16384];
                        long totalBytes = 0;
                        long startNs = System.nanoTime();
                        long lastEmitNs = startNs;

                        try (InputStream is = conn.getInputStream()) {
                            int read;
                            while ((read = is.read(buf)) != -1) {
                                totalBytes += read;
                                long nowNs = System.nanoTime();
                                double elapsedSec = (nowNs - startNs) / 1_000_000_000.0;
                                if ((nowNs - lastEmitNs) >= 220_000_000L && elapsedSec > 0.05) {
                                    double liveMbps = round1((totalBytes * 8.0) / (elapsedSec * 1_000_000.0));
                                    int pct = (int) Math.min(65, 28 + (elapsedSec / 5.5) * 37);
                                    emitSpeedProgress("download", "قياس سرعة التحميل الفعلية...", pct, avgPing, jitter, liveMbps, 0);
                                    lastEmitNs = nowNs;
                                }
                                if (elapsedSec >= 5.5 || totalBytes >= 8_000_000L) {
                                    break;
                                }
                            }
                        }

                        double totalSec = Math.max(0.05, (System.nanoTime() - startNs) / 1_000_000_000.0);
                        if (totalBytes > 16384) {
                            downloadMbps = round1((totalBytes * 8.0) / (totalSec * 1_000_000.0));
                            speedServer = url.getHost();
                            break;
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }

            emitSpeedProgress("upload", "قياس سرعة الرفع الفعلية...", 68, avgPing, jitter, downloadMbps, 0);

            // Phase 3: Real HTTP Upload Benchmark
            String[] uploadUrls = new String[] {
                "https://speed.cloudflare.com/__up",
                "https://httpbin.org/post"
            };
            double uploadMbps = 0.0;
            int uploadSizeBytes = downloadMbps > 20.0 ? 2_500_000 : 1_000_000;
            byte[] payloadChunk = new byte[16384];
            for (int i = 0; i < payloadChunk.length; i++) {
                payloadChunk[i] = (byte) (i & 0xFF);
            }

            for (String upUrl : uploadUrls) {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(upUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setDoOutput(true);
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(4500);
                    conn.setReadTimeout(7500);
                    conn.setFixedLengthStreamingMode(uploadSizeBytes);
                    conn.setRequestProperty("Content-Type", "application/octet-stream");
                    conn.setRequestProperty("User-Agent", "MadarWifi-Android/2.0");

                    long startNs = System.nanoTime();
                    long lastEmitNs = startNs;
                    int sent = 0;

                    try (OutputStream os = conn.getOutputStream()) {
                        while (sent < uploadSizeBytes) {
                            int chunk = Math.min(payloadChunk.length, uploadSizeBytes - sent);
                            os.write(payloadChunk, 0, chunk);
                            sent += chunk;
                            long nowNs = System.nanoTime();
                            double elapsedSec = (nowNs - startNs) / 1_000_000_000.0;
                            if ((nowNs - lastEmitNs) >= 220_000_000L && elapsedSec > 0.05) {
                                double liveUp = round1((sent * 8.0) / (elapsedSec * 1_000_000.0));
                                int pct = (int) Math.min(95, 68 + (sent * 27.0 / uploadSizeBytes));
                                emitSpeedProgress("upload", "قياس سرعة الرفع الفعلية...", pct, avgPing, jitter, downloadMbps, liveUp);
                                lastEmitNs = nowNs;
                            }
                        }
                        os.flush();
                    }

                    int code = conn.getResponseCode();
                    double totalSec = Math.max(0.05, (System.nanoTime() - startNs) / 1_000_000_000.0);
                    if (code >= 200 && code < 300) {
                        uploadMbps = round1((sent * 8.0) / (totalSec * 1_000_000.0));
                        break;
                    }
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }

            emitSpeedProgress("done", "اكتمل القياس الفعلي", 100, avgPing, jitter, downloadMbps, uploadMbps);

            JSObject finalRes = new JSObject();
            finalRes.put("internetReachable", true);
            finalRes.put("pingMs", avgPing);
            finalRes.put("gatewayPingMs", gatewayPingMs);
            finalRes.put("jitterMs", jitter);
            finalRes.put("packetLossPercent", packetLoss);
            finalRes.put("downloadMbps", downloadMbps);
            finalRes.put("uploadMbps", uploadMbps);
            finalRes.put("serverHost", speedServer);
            call.resolve(finalRes);
        });
    }

    private void emitSpeedProgress(
        String phase,
        String label,
        int progress,
        double pingMs,
        double jitterMs,
        double downloadMbps,
        double uploadMbps
    ) {
        JSObject obj = new JSObject();
        obj.put("phase", phase);
        obj.put("label", label);
        obj.put("progress", progress);
        obj.put("pingMs", pingMs);
        obj.put("jitterMs", jitterMs);
        obj.put("downloadMbps", downloadMbps);
        obj.put("uploadMbps", uploadMbps);
        notifyListeners("speedTestProgress", obj);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void scanLanDevices(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }

        JSObject snap = readConnectionSnapshot(wifiManager);
        final String localIp = snap.getString("ipAddress", "");
        final String gatewayIp = snap.getString("gatewayIp", "");

        if (localIp.isEmpty() || localIp.equals("0.0.0.0")) {
            JSObject empty = new JSObject();
            empty.put("devices", new JSArray());
            empty.put("gatewayIp", gatewayIp);
            empty.put("localIp", "");
            call.resolve(empty);
            return;
        }

        String[] parts = localIp.split("\\.");
        if (parts.length != 4) {
            JSObject empty = new JSObject();
            empty.put("devices", new JSArray());
            empty.put("gatewayIp", gatewayIp);
            empty.put("localIp", localIp);
            call.resolve(empty);
            return;
        }
        final String subnetPrefix = parts[0] + "." + parts[1] + "." + parts[2] + ".";

        executor.submit(() -> {
            // Run SSDP UPnP discovery + subnet TCP/ICMP sweep in parallel
            Map<String, String> ssdpServerMap = discoverSsdpDevices();
            ExecutorService pool = Executors.newFixedThreadPool(36);
            List<Callable<JSObject>> tasks = new ArrayList<>();
            final int[] probePorts = new int[] { 80, 443, 62078, 8008, 8009, 5555, 445, 22, 53, 9100 };

            // First trigger lightweight ARP population
            Map<String, String> initialArp = readArpAndNeighborTable();

            for (int host = 1; host <= 254; host++) {
                final String targetIp = subnetPrefix + host;
                tasks.add(() -> {
                    boolean isSelf = targetIp.equals(localIp);
                    boolean isGw = targetIp.equals(gatewayIp);
                    boolean reachable = isSelf || isGw || initialArp.containsKey(targetIp) || ssdpServerMap.containsKey(targetIp);
                    long rtt = 0;
                    List<Integer> openPorts = new ArrayList<>();

                    if (!isSelf) {
                        long t0 = System.nanoTime();
                        try {
                            InetAddress addr = InetAddress.getByName(targetIp);
                            if (addr.isReachable(120)) {
                                reachable = true;
                                rtt = Math.max(1, (System.nanoTime() - t0) / 1_000_000);
                            }
                        } catch (Exception ignored) {}

                        for (int p : probePorts) {
                            try (Socket s = new Socket()) {
                                long pt0 = System.nanoTime();
                                s.connect(new InetSocketAddress(targetIp, p), 85);
                                reachable = true;
                                openPorts.add(p);
                                if (rtt == 0) rtt = Math.max(1, (System.nanoTime() - pt0) / 1_000_000);
                            } catch (Exception e) {
                                String msg = e.getMessage();
                                if (msg != null && msg.toLowerCase(Locale.US).contains("refused")) {
                                    reachable = true;
                                }
                            }
                            if (!reachable && openPorts.isEmpty() && p == 8008) {
                                // Skip remaining slow probes if host hasn't responded to anything yet unless gateway
                                if (!isGw && !ssdpServerMap.containsKey(targetIp)) break;
                            }
                        }
                    }

                    if (!reachable) return null;

                    JSObject item = new JSObject();
                    item.put("ip", targetIp);
                    item.put("isGateway", isGw);
                    item.put("isSelf", isSelf);
                    item.put("latencyMs", rtt);
                    item.put("ssdpBanner", ssdpServerMap.getOrDefault(targetIp, ""));
                    JSArray portsArr = new JSArray();
                    for (Integer op : openPorts) portsArr.put(op);
                    item.put("openPorts", portsArr);
                    item.put("openPortsList", openPorts);
                    return item;
                });
            }

            List<JSObject> rawFound = new ArrayList<>();
            try {
                List<Future<JSObject>> futures = pool.invokeAll(tasks);
                for (Future<JSObject> f : futures) {
                    JSObject item = f.get();
                    if (item != null) rawFound.add(item);
                }
            } catch (Exception ignored) {
            } finally {
                pool.shutdown();
            }

            // Read ARP/Neighbor table AFTER probes so newly discovered hosts appear in kernel neighbor cache
            Map<String, String> freshArp = readArpAndNeighborTable();
            JSArray devices = new JSArray();

            for (JSObject item : rawFound) {
                String targetIp = item.getString("ip", "");
                boolean isSelf = item.getBoolean("isSelf", false);
                boolean isGw = item.getBoolean("isGateway", false);
                String mac = freshArp.containsKey(targetIp)
                    ? freshArp.get(targetIp)
                    : (isSelf ? "هذا الجهاز" : "مخفي بواسطة أندرويد");

                String vendor = isSelf
                    ? Build.MANUFACTURER
                    : (mac.contains(":") ? lookupOuiPrefix(mac) : "جهاز شبكة محلي");

                String hostname = targetIp;
                try {
                    String resolved = InetAddress.getByName(targetIp).getCanonicalHostName();
                    if (resolved != null && !resolved.isEmpty() && !resolved.equals(targetIp)) {
                        hostname = resolved;
                    }
                } catch (Exception ignored) {}

                String ssdp = item.getString("ssdpBanner", "");
                String openPortsStr = item.optJSONArray("openPorts") != null ? item.optJSONArray("openPorts").toString() : "[]";

                String deviceType = inferDeviceType(isGw, isSelf, openPortsStr, ssdp, vendor);
                String displayName;
                if (isGw) {
                    displayName = vendor.equals("نقطة وصول لاسلكية") ? "الراوتر الرئيسي (Gateway)" : ("راوتر " + vendor);
                } else if (isSelf) {
                    displayName = Build.MANUFACTURER + " " + Build.MODEL + " (هاتفك)";
                } else if (!hostname.equals(targetIp)) {
                    displayName = hostname;
                } else if (!ssdp.isEmpty()) {
                    displayName = ssdp;
                } else if (!vendor.equals("نقطة وصول لاسلكية") && !vendor.equals("جهاز شبكة محلي")) {
                    displayName = "جهاز " + vendor + " (" + targetIp + ")";
                } else {
                    displayName = "مستخدم متصل (" + targetIp + ")";
                }

                JSObject finalItem = new JSObject();
                finalItem.put("id", "lan-" + targetIp.replace(".", "-"));
                finalItem.put("name", displayName);
                finalItem.put("hostname", hostname);
                finalItem.put("ip", targetIp);
                finalItem.put("mac", mac);
                finalItem.put("vendor", vendor);
                finalItem.put("deviceType", deviceType);
                finalItem.put("isGateway", isGw);
                finalItem.put("isSelf", isSelf);
                finalItem.put("latencyMs", item.optLong("latencyMs", 0));
                finalItem.put("openPorts", item.optJSONArray("openPorts"));
                devices.put(finalItem);
            }

            JSObject res = new JSObject();
            res.put("devices", devices);
            res.put("gatewayIp", gatewayIp);
            res.put("localIp", localIp);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void probeSingleDevice(PluginCall call) {
        final String ip = call.getString("ip", "").trim();
        if (ip.isEmpty()) {
            call.reject("عنوان IP مطلوب");
            return;
        }
        executor.submit(() -> {
            int[] auditPorts = new int[] { 21, 22, 23, 53, 80, 443, 445, 554, 1900, 3389, 5555, 7547, 8008, 8080, 9100, 62078 };
            List<Integer> openPorts = new ArrayList<>();
            for (int port : auditPorts) {
                if (measureTcpConnectMs(ip, port, 250) >= 0) {
                    openPorts.add(port);
                }
            }

            List<Double> rtts = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                int testPort = !openPorts.isEmpty() ? openPorts.get(0) : 80;
                double r = measureTcpConnectMs(ip, testPort, 600);
                if (r >= 0) rtts.add(r);
                else {
                    try {
                        long t0 = System.nanoTime();
                        if (InetAddress.getByName(ip).isReachable(500)) {
                            rtts.add(Math.max(0.5, (System.nanoTime() - t0) / 1_000_000.0));
                        }
                    } catch (Exception ignored) {}
                }
            }

            String httpTitle = "";
            if (openPorts.contains(80) || openPorts.contains(8080)) {
                int p = openPorts.contains(80) ? 80 : 8080;
                httpTitle = fetchHttpTitle("http://" + ip + ":" + p);
            }

            JSArray portsArr = new JSArray();
            for (Integer p : openPorts) portsArr.put(p);

            JSObject res = new JSObject();
            res.put("ip", ip);
            res.put("avgLatencyMs", rtts.isEmpty() ? 0 : round1(avgList(rtts)));
            res.put("openPorts", portsArr);
            res.put("httpTitle", httpTitle);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void inspectRouterGateway(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        String gateway = call.getString("gatewayIp", "").trim();
        if (gateway.isEmpty() && wifiManager != null) {
            gateway = readConnectionSnapshot(wifiManager).getString("gatewayIp", "");
        }
        if (gateway == null || gateway.isEmpty() || gateway.equals("0.0.0.0")) {
            call.reject("لم يتم اكتشاف عنوان بوابة الراوتر. تأكد من الاتصال بالواي فاي.");
            return;
        }
        final String targetGw = gateway;

        executor.submit(() -> {
            int[] checkPorts = new int[] { 22, 23, 53, 80, 443, 7547, 8080 };
            JSArray openPorts = new JSArray();
            List<Integer> openList = new ArrayList<>();
            for (int p : checkPorts) {
                if (measureTcpConnectMs(targetGw, p, 450) >= 0) {
                    openPorts.put(p);
                    openList.add(p);
                }
            }

            String serverHeader = "";
            String pageTitle = "";
            String scheme = openList.contains(80) ? "http" : (openList.contains(443) ? "https" : "http");
            HttpURLConnection conn = null;
            try {
                URL url = new URL("http://" + targetGw);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(1800);
                conn.setReadTimeout(1800);
                conn.setInstanceFollowRedirects(true);
                serverHeader = conn.getHeaderField("Server");
                if (serverHeader == null) serverHeader = "";
                try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    int lines = 0;
                    while ((line = br.readLine()) != null && lines < 60) {
                        sb.append(line).append(' ');
                        lines++;
                    }
                    pageTitle = extractHtmlTitle(sb.toString());
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }

            String detectedBrand = detectRouterBrand(pageTitle, serverHeader);

            JSObject res = new JSObject();
            res.put("gatewayIp", targetGw);
            res.put("portalUrl", scheme + "://" + targetGw);
            res.put("serverHeader", serverHeader);
            res.put("pageTitle", pageTitle);
            res.put("detectedBrand", detectedBrand);
            res.put("openPorts", openPorts);
            res.put("telnetExposed", openList.contains(23));
            res.put("tr069Exposed", openList.contains(7547));
            res.put("httpsAvailable", openList.contains(443));
            call.resolve(res);
        });
    }

    @PluginMethod
    public void probeHost(PluginCall call) {
        final String host = call.getString("host", "").trim();
        Integer portObj = call.getInt("port", 443);
        final int port = portObj != null ? portObj : 443;
        if (host.isEmpty()) {
            call.reject("اسم النطاق أو عنوان IP مطلوب");
            return;
        }

        executor.submit(() -> {
            long startNs = System.nanoTime();
            String resolvedIp = null;
            Long dnsMs = null;
            Long tcpMs = null;

            try {
                long dnsStart = System.nanoTime();
                InetAddress addr = InetAddress.getByName(host);
                resolvedIp = addr.getHostAddress();
                dnsMs = Math.max(1L, (System.nanoTime() - dnsStart) / 1_000_000L);

                long tcpStart = System.nanoTime();
                try (Socket socket = new Socket()) {
                    socket.connect(new InetSocketAddress(resolvedIp, port), 2500);
                    tcpMs = Math.max(1L, (System.nanoTime() - tcpStart) / 1_000_000L);
                } catch (Exception ignored) {
                    tcpMs = null;
                }
            } catch (Exception e) {
                JSObject fail = new JSObject();
                fail.put("host", host);
                fail.put("reachable", false);
                fail.put("resolvedIp", JSONObjectNull());
                fail.put("dnsLatencyMs", JSONObjectNull());
                fail.put("tcpLatencyMs", JSONObjectNull());
                fail.put("note", "تعذر حل اسم النطاق أو الوصول إلى الشبكة");
                call.resolve(fail);
                return;
            }

            JSObject res = new JSObject();
            res.put("host", host);
            res.put("resolvedIp", resolvedIp);
            res.put("port", port);
            res.put("reachable", tcpMs != null);
            res.put("dnsLatencyMs", dnsMs);
            res.put("tcpLatencyMs", tcpMs);
            res.put("totalMs", Math.max(1L, (System.nanoTime() - startNs) / 1_000_000L));
            call.resolve(res);
        });
    }

    @PluginMethod
    public void openSystemWifiSettings(PluginCall call) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            intent = new Intent(Settings.Panel.ACTION_WIFI);
        } else {
            intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openRouterGateway(PluginCall call) {
        String gateway = call.getString("gatewayIp", "192.168.1.1").trim();
        if (gateway.isEmpty() || gateway.equals("0.0.0.0")) {
            gateway = "192.168.1.1";
        }
        String url = gateway.startsWith("http") ? gateway : ("http://" + gateway);
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void connectToNetwork(PluginCall call) {
        String ssid = call.getString("ssid", "").trim();
        String password = call.getString("password", "");
        String security = call.getString("security", "WPA2-PSK");
        if (ssid.isEmpty()) {
            call.reject("اسم الشبكة مطلوب");
            return;
        }

        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WifiNetworkSuggestion.Builder suggestionBuilder = new WifiNetworkSuggestion.Builder().setSsid(ssid);
            if (password != null && !password.isEmpty()) {
                if ("WPA3-SAE".equalsIgnoreCase(security)) {
                    suggestionBuilder.setWpa3Passphrase(password);
                } else {
                    suggestionBuilder.setWpa2Passphrase(password);
                }
            }
            ArrayList<WifiNetworkSuggestion> suggestions = new ArrayList<>();
            suggestions.add(suggestionBuilder.build());

            try {
                Intent addIntent = new Intent(Settings.ACTION_WIFI_ADD_NETWORKS);
                addIntent.putParcelableArrayListExtra(Settings.EXTRA_WIFI_NETWORK_LIST, suggestions);
                startActivityForResult(call, addIntent, "onAddNetworkResult");
                return;
            } catch (Exception e) {
                if (wifiManager != null) {
                    wifiManager.addNetworkSuggestions(suggestions);
                }
                openSystemWifiSettings(call);
                return;
            }
        }

        if (Build.VERSION.SDK_INT == Build.VERSION_CODES.Q) {
            if (wifiManager != null) {
                WifiNetworkSuggestion.Builder sb = new WifiNetworkSuggestion.Builder().setSsid(ssid);
                if (password != null && !password.isEmpty()) {
                    if ("WPA3-SAE".equalsIgnoreCase(security)) {
                        sb.setWpa3Passphrase(password);
                    } else {
                        sb.setWpa2Passphrase(password);
                    }
                }
                List<WifiNetworkSuggestion> list = new ArrayList<>();
                list.add(sb.build());
                wifiManager.addNetworkSuggestions(list);
            }
            Intent panelIntent = new Intent(Settings.Panel.ACTION_WIFI);
            panelIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(panelIntent);
            JSObject res = new JSObject();
            res.put("connected", true);
            res.put("openedWifiPanel", true);
            res.put("ssid", ssid);
            call.resolve(res);
            return;
        }

        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }
        WifiConfiguration conf = new WifiConfiguration();
        conf.SSID = "\"" + ssid + "\"";
        if (password == null || password.isEmpty() || "Open".equalsIgnoreCase(security)) {
            conf.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.NONE);
        } else {
            conf.preSharedKey = "\"" + password + "\"";
        }
        int netId = wifiManager.addNetwork(conf);
        if (netId == -1) {
            call.reject("تعذر إضافة إعدادات الشبكة " + ssid);
            return;
        }
        wifiManager.disconnect();
        boolean enabled = wifiManager.enableNetwork(netId, true);
        wifiManager.reconnect();
        JSObject res = new JSObject();
        res.put("connected", enabled);
        res.put("ssid", ssid);
        call.resolve(res);
    }

    @ActivityCallback
    private void onAddNetworkResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String ssid = call.getString("ssid", "");
        boolean saved = result != null && result.getResultCode() == Activity.RESULT_OK;
        JSObject res = new JSObject();
        res.put("connected", saved);
        res.put("cancelled", !saved);
        res.put("ssid", ssid);
        call.resolve(res);
    }

    private static double measureTcpConnectMs(String host, int port, int timeoutMs) {
        long t0 = System.nanoTime();
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), timeoutMs);
            return Math.max(0.4, (System.nanoTime() - t0) / 1_000_000.0);
        } catch (Exception e) {
            return -1.0;
        }
    }

    private static double avgList(List<Double> values) {
        if (values.isEmpty()) return 0.0;
        double sum = 0.0;
        for (double v : values) sum += v;
        return sum / values.size();
    }

    private static double computeJitter(List<Double> values) {
        if (values.size() < 2) return 0.0;
        double diffSum = 0.0;
        for (int i = 1; i < values.size(); i++) {
            diffSum += Math.abs(values.get(i) - values.get(i - 1));
        }
        return diffSum / (values.size() - 1);
    }

    private static double round1(double v) {
        return Math.round(v * 10.0) / 10.0;
    }

    private static Map<String, String> discoverSsdpDevices() {
        Map<String, String> map = new ConcurrentHashMap<>();
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.setSoTimeout(850);
            String query = "M-SEARCH * HTTP/1.1\r\n" +
                "HOST: 239.255.255.250:1900\r\n" +
                "MAN: \"ssdp:discover\"\r\n" +
                "MX: 1\r\n" +
                "ST: ssdp:all\r\n\r\n";
            byte[] data = query.getBytes(StandardCharsets.UTF_8);
            DatagramPacket packet = new DatagramPacket(data, data.length, InetAddress.getByName("239.255.255.250"), 1900);
            socket.send(packet);

            long end = System.currentTimeMillis() + 850;
            byte[] buf = new byte[1024];
            while (System.currentTimeMillis() < end) {
                try {
                    DatagramPacket resp = new DatagramPacket(buf, buf.length);
                    socket.receive(resp);
                    String ip = resp.getAddress().getHostAddress();
                    String text = new String(resp.getData(), 0, resp.getLength(), StandardCharsets.UTF_8);
                    String server = "";
                    for (String line : text.split("\r?\n")) {
                        if (line.toUpperCase(Locale.US).startsWith("SERVER:")) {
                            server = line.substring(7).trim();
                            break;
                        }
                    }
                    if (!server.isEmpty()) {
                        map.put(ip, server);
                    } else if (!map.containsKey(ip)) {
                        map.put(ip, "UPnP / Smart Device");
                    }
                } catch (Exception timeout) {
                    break;
                }
            }
        } catch (Exception ignored) {}
        return map;
    }

    private static String fetchHttpTitle(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(900);
            conn.setReadTimeout(900);
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder sb = new StringBuilder();
                String line;
                int count = 0;
                while ((line = br.readLine()) != null && count < 40) {
                    sb.append(line).append(' ');
                    count++;
                }
                return extractHtmlTitle(sb.toString());
            }
        } catch (Exception ignored) {
            return "";
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String extractHtmlTitle(String html) {
        if (html == null || html.isEmpty()) return "";
        Matcher m = Pattern.compile("<title[^>]*>(.*?)</title>", Pattern.CASE_INSENSITIVE | Pattern.DOTALL).matcher(html);
        if (m.find()) {
            return m.group(1).replaceAll("\\s+", " ").trim();
        }
        return "";
    }

    private static String detectRouterBrand(String title, String server) {
        String combined = (title + " " + server).toLowerCase(Locale.US);
        if (combined.contains("tp-link") || combined.contains("archer") || combined.contains("tplink")) return "TP-Link";
        if (combined.contains("huawei") || combined.contains("hg8") || combined.contains("ax3")) return "Huawei";
        if (combined.contains("zte") || combined.contains("f660") || combined.contains("f670")) return "ZTE";
        if (combined.contains("mikrotik") || combined.contains("routeros")) return "MikroTik";
        if (combined.contains("asus") || combined.contains("rt-")) return "ASUS";
        if (combined.contains("d-link") || combined.contains("dir-")) return "D-Link";
        if (combined.contains("tenda")) return "Tenda";
        if (combined.contains("openwrt") || combined.contains("luci")) return "OpenWrt";
        if (combined.contains("ubiquiti") || combined.contains("unifi")) return "Ubiquiti";
        if (combined.contains("netgear")) return "Netgear";
        if (combined.contains("linksys")) return "Linksys";
        return title.isEmpty() ? "Router Gateway" : title;
    }

    private static String inferDeviceType(boolean isGw, boolean isSelf, String openPortsJson, String ssdp, String vendor) {
        if (isGw) return "iot";
        if (isSelf) return "phone";
        String lower = (ssdp + " " + vendor).toLowerCase(Locale.US);
        if (openPortsJson.contains("8008") || openPortsJson.contains("8009") || lower.contains("tv") || lower.contains("lg") || lower.contains("bravia")) {
            return "tv";
        }
        if (openPortsJson.contains("62078") || lower.contains("apple") || lower.contains("samsung") || lower.contains("xiaomi") || lower.contains("oppo") || lower.contains("vivo") || lower.contains("huawei")) {
            return "phone";
        }
        if (openPortsJson.contains("445") || openPortsJson.contains("3389") || openPortsJson.contains("22") || lower.contains("intel")) {
            return "laptop";
        }
        if (lower.contains("playstation") || lower.contains("xbox") || lower.contains("nintendo")) {
            return "console";
        }
        return "iot";
    }

    private static String mapWifiStandard(int code) {
        switch (code) {
            case 4: return "Wi-Fi 4 (802.11n)";
            case 5: return "Wi-Fi 5 (802.11ac)";
            case 6: return "Wi-Fi 6 (802.11ax)";
            case 7: return "Wi-Fi 7 (802.11be)";
            default: return "Wi-Fi";
        }
    }

    private Object JSONObjectNull() {
        return org.json.JSONObject.NULL;
    }

    private static boolean isDefaultV4Route(RouteInfo route) {
        if (!(route.getGateway() instanceof Inet4Address)) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return route.isDefaultRoute();
        }
        return route.getDestination() != null && route.getDestination().getPrefixLength() == 0;
    }

    private static String cleanSsid(String raw) {
        if (raw == null) return "";
        if (raw.length() >= 2 && raw.startsWith("\"") && raw.endsWith("\"")) {
            return raw.substring(1, raw.length() - 1);
        }
        return raw;
    }

    private static String prefixLengthToNetmask(int prefixLength) {
        if (prefixLength <= 0 || prefixLength > 32) return "255.255.255.0";
        int mask = 0xffffffff << (32 - prefixLength);
        return ((mask >> 24) & 0xFF) + "." + ((mask >> 16) & 0xFF) + "." + ((mask >> 8) & 0xFF) + "." + (mask & 0xFF);
    }

    private static String intToIp(int ip) {
        if (ip == 0) return "";
        return (ip & 0xFF) + "." + ((ip >> 8) & 0xFF) + "." + ((ip >> 16) & 0xFF) + "." + ((ip >> 24) & 0xFF);
    }

    private static int frequencyToChannel(int freq) {
        if (freq == 2484) return 14;
        if (freq >= 2412 && freq <= 2472) return (freq - 2412) / 5 + 1;
        if (freq >= 5000 && freq <= 5900) return (freq - 5000) / 5;
        if (freq >= 5950 && freq <= 7125) return (freq - 5950) / 5;
        return 0;
    }

    private static int mapChannelWidth(int widthCode) {
        if (widthCode == ScanResult.CHANNEL_WIDTH_40MHZ) return 40;
        if (widthCode == ScanResult.CHANNEL_WIDTH_80MHZ) return 80;
        if (widthCode == ScanResult.CHANNEL_WIDTH_160MHZ) return 160;
        return 20;
    }

    private static String mapSecurity(String caps) {
        if (caps.contains("SAE") && (caps.contains("PSK") || caps.contains("RSN"))) return "WPA2/WPA3";
        if (caps.contains("SAE")) return "WPA3-SAE";
        if (caps.contains("WPA2") || caps.contains("RSN") || caps.contains("WPA") || caps.contains("PSK")) return "WPA2-PSK";
        if (caps.contains("WEP")) return "WEP";
        return "Open";
    }

    private static String lookupOuiPrefix(String bssid) {
        String p = bssid.toUpperCase(Locale.US);
        if (p.startsWith("C4:E9:84") || p.startsWith("B0:BE:76") || p.startsWith("50:C7:BF") || p.startsWith("18:D6:C7") || p.startsWith("AC:84:C6")) return "TP-Link";
        if (p.startsWith("00:E0:FC") || p.startsWith("48:46:FB") || p.startsWith("E0:24:7F") || p.startsWith("28:6E:D4") || p.startsWith("88:CE:FA")) return "Huawei";
        if (p.startsWith("D8:47:32") || p.startsWith("04:D4:C4") || p.startsWith("AC:9E:17") || p.startsWith("38:D5:47")) return "ASUS";
        if (p.startsWith("F8:32:E4") || p.startsWith("28:C6:8E") || p.startsWith("C0:3F:0E")) return "Netgear";
        if (p.startsWith("74:DA:88") || p.startsWith("D4:60:E3") || p.startsWith("84:74:2A")) return "ZTE";
        if (p.startsWith("E4:8D:8C") || p.startsWith("4C:5E:0C") || p.startsWith("B8:69:F4")) return "MikroTik";
        if (p.startsWith("00:1A:2B") || p.startsWith("74:83:C2") || p.startsWith("FC:EC:DA")) return "Ubiquiti";
        if (p.startsWith("3C:22:FB") || p.startsWith("A4:83:E7") || p.startsWith("F0:18:98") || p.startsWith("8C:85:90")) return "Apple";
        if (p.startsWith("24:4B:81") || p.startsWith("8C:71:F8") || p.startsWith("CC:07:AB") || p.startsWith("38:01:95")) return "Samsung";
        if (p.startsWith("64:CC:2E") || p.startsWith("78:11:DC") || p.startsWith("28:6C:07") || p.startsWith("F4:F5:DB")) return "Xiaomi";
        if (p.startsWith("3C:52:82") || p.startsWith("48:2C:A0") || p.startsWith("A0:C5:89")) return "Intel";
        if (p.startsWith("24:0A:C4") || p.startsWith("30:AE:A4") || p.startsWith("A4:CF:12")) return "Espressif IoT";
        return "نقطة وصول لاسلكية";
    }

    private static Map<String, String> readArpAndNeighborTable() {
        Map<String, String> map = new HashMap<>();
        try (BufferedReader br = new BufferedReader(new FileReader("/proc/net/arp"))) {
            String line;
            boolean first = true;
            while ((line = br.readLine()) != null) {
                if (first) {
                    first = false;
                    continue;
                }
                String[] cols = line.trim().split("\\s+");
                if (cols.length >= 4) {
                    String ip = cols[0];
                    String mac = cols[3].toUpperCase(Locale.US);
                    if (!mac.equals("00:00:00:00:00:00")) {
                        map.put(ip, mac);
                    }
                }
            }
        } catch (Exception ignored) {}

        if (map.isEmpty()) {
            Process proc = null;
            try {
                proc = Runtime.getRuntime().exec(new String[] { "ip", "neigh" });
                try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream()))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        String[] tokens = line.trim().split("\\s+");
                        if (tokens.length >= 5) {
                            String ip = tokens[0];
                            for (int i = 0; i < tokens.length - 1; i++) {
                                if ("lladdr".equals(tokens[i])) {
                                    map.put(ip, tokens[i + 1].toUpperCase(Locale.US));
                                    break;
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (proc != null) proc.destroy();
            }
        }

        return map;
    }
}
