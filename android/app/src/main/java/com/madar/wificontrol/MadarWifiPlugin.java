package com.madar.wificontrol;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.DhcpInfo;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.net.wifi.ScanResult;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.FileReader;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;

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
            return fine || nearby;
        }
        return fine;
    }

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (hasWifiScanPermission()) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("nearby") != PermissionState.GRANTED) {
            requestPermissionForAliases(new String[] { "location", "nearby" }, call, "permissionsCallback");
        } else {
            requestPermissionForAlias("location", call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        JSObject res = new JSObject();
        res.put("granted", hasWifiScanPermission());
        call.resolve(res);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void scanSurroundingNetworks(PluginCall call) {
        if (!hasWifiScanPermission()) {
            JSObject res = new JSObject();
            res.put("permissionRequired", true);
            res.put("networks", new JSArray());
            call.resolve(res);
            return;
        }

        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة على هذا الجهاز");
            return;
        }

        try {
            wifiManager.startScan();
        } catch (Exception ignored) {
            // Android 9+ throttles startScan; still read cached fresh results
        }

        WifiInfo currentInfo = wifiManager.getConnectionInfo();
        String connectedBssid = currentInfo != null && currentInfo.getBSSID() != null
            ? currentInfo.getBSSID().toUpperCase()
            : "";

        List<ScanResult> results = wifiManager.getScanResults();
        JSArray networks = new JSArray();

        if (results != null) {
            for (int i = 0; i < results.size(); i++) {
                ScanResult sr = results.get(i);
                String bssid = sr.BSSID != null ? sr.BSSID.toUpperCase() : ("00:00:00:00:00:" + i);
                String rawSsid = sr.SSID != null ? sr.SSID.trim() : "";
                boolean isHidden = rawSsid.isEmpty();
                String ssid = isHidden ? "شبكة مخفية" : rawSsid;

                int freq = sr.frequency;
                String band = freq >= 4900 ? "5GHz" : "2.4GHz";
                int channel = frequencyToChannel(freq);
                int widthMHz = mapChannelWidth(sr.channelWidth);
                int rssi = sr.level;
                String caps = sr.capabilities != null ? sr.capabilities.toUpperCase() : "";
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
                obj.put("vendor", isManaged ? "شبكتك المتصلة حالياً" : lookupOuiPrefix(bssid));
                obj.put("isHidden", isHidden);
                obj.put("isManaged", isManaged);
                obj.put("distanceMeters", Math.max(1, Math.round(distanceMeters)));
                obj.put("lastSeen", "مباشر");
                networks.put(obj);
            }
        }

        JSObject res = new JSObject();
        res.put("permissionRequired", false);
        res.put("wifiEnabled", wifiManager.isWifiEnabled());
        res.put("networks", networks);
        call.resolve(res);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void getConnectionStatus(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }

        WifiInfo info = wifiManager.getConnectionInfo();
        DhcpInfo dhcp = wifiManager.getDhcpInfo();

        String rawSsid = info != null && info.getSSID() != null ? info.getSSID().replace("\"", "") : "";
        boolean connected = info != null && info.getNetworkId() != -1 && !rawSsid.equals("<unknown ssid>");

        JSObject res = new JSObject();
        res.put("wifiEnabled", wifiManager.isWifiEnabled());
        res.put("connected", connected);
        res.put("ssid", connected ? rawSsid : "");
        res.put("bssid", connected && info.getBSSID() != null ? info.getBSSID().toUpperCase() : "");
        res.put("rssiDbm", connected ? info.getRssi() : -95);
        res.put("linkSpeedMbps", connected ? info.getLinkSpeed() : 0);
        res.put("frequencyMHz", connected ? info.getFrequency() : 0);
        res.put("ipAddress", dhcp != null ? intToIp(dhcp.ipAddress) : "");
        res.put("gatewayIp", dhcp != null ? intToIp(dhcp.gateway) : "");
        res.put("netmask", dhcp != null ? intToIp(dhcp.netmask) : "");
        res.put("dns1", dhcp != null ? intToIp(dhcp.dns1) : "");
        res.put("dns2", dhcp != null ? intToIp(dhcp.dns2) : "");
        call.resolve(res);
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void scanLanDevices(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }

        DhcpInfo dhcp = wifiManager.getDhcpInfo();
        final String localIp = dhcp != null ? intToIp(dhcp.ipAddress) : "";
        final String gatewayIp = dhcp != null ? intToIp(dhcp.gateway) : "";

        if (localIp.isEmpty() || localIp.equals("0.0.0.0")) {
            JSObject empty = new JSObject();
            empty.put("devices", new JSArray());
            call.resolve(empty);
            return;
        }

        String[] parts = localIp.split("\\.");
        if (parts.length != 4) {
            JSObject empty = new JSObject();
            empty.put("devices", new JSArray());
            call.resolve(empty);
            return;
        }
        final String subnetPrefix = parts[0] + "." + parts[1] + "." + parts[2] + ".";

        executor.submit(() -> {
            Map<String, String> arpMap = readArpTable();
            ExecutorService pool = Executors.newFixedThreadPool(24);
            List<Callable<JSObject>> tasks = new ArrayList<>();

            for (int host = 1; host <= 254; host++) {
                final String targetIp = subnetPrefix + host;
                tasks.add(() -> {
                    boolean isSelf = targetIp.equals(localIp);
                    boolean isGw = targetIp.equals(gatewayIp);
                    boolean reachable = isSelf || isGw;
                    long rtt = 0;

                    if (!isSelf) {
                        long t0 = System.nanoTime();
                        try {
                            InetAddress addr = InetAddress.getByName(targetIp);
                            if (addr.isReachable(160)) {
                                reachable = true;
                                rtt = Math.max(1, (System.nanoTime() - t0) / 1_000_000);
                            } else if (arpMap.containsKey(targetIp)) {
                                reachable = true;
                            }
                        } catch (Exception ignored) {
                            if (arpMap.containsKey(targetIp)) {
                                reachable = true;
                            }
                        }
                    }

                    if (!reachable) return null;

                    String mac = arpMap.containsKey(targetIp)
                        ? arpMap.get(targetIp)
                        : (isSelf ? "هذا الجهاز" : "غير متاح (Android 11+)");
                    String hostname = targetIp;
                    try {
                        String resolved = InetAddress.getByName(targetIp).getHostName();
                        if (resolved != null && !resolved.isEmpty()) {
                            hostname = resolved;
                        }
                    } catch (Exception ignored) {}

                    JSObject item = new JSObject();
                    item.put("id", "lan-" + targetIp.replace(".", "-"));
                    item.put("name", isGw ? "الراوتر الرئيسي (Gateway)" : isSelf ? "هاتفك الحالي" : hostname);
                    item.put("hostname", hostname);
                    item.put("ip", targetIp);
                    item.put("mac", mac);
                    item.put("isGateway", isGw);
                    item.put("isSelf", isSelf);
                    item.put("latencyMs", rtt);
                    return item;
                });
            }

            JSArray found = new JSArray();
            try {
                List<Future<JSObject>> futures = pool.invokeAll(tasks);
                for (Future<JSObject> f : futures) {
                    JSObject item = f.get();
                    if (item != null) {
                        found.put(item);
                    }
                }
            } catch (Exception ignored) {
            } finally {
                pool.shutdown();
            }

            JSObject res = new JSObject();
            res.put("devices", found);
            res.put("gatewayIp", gatewayIp);
            res.put("localIp", localIp);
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
    public void connectToNetwork(PluginCall call) {
        String ssid = call.getString("ssid", "").trim();
        String password = call.getString("password", "");
        if (ssid.isEmpty()) {
            call.reject("اسم الشبكة مطلوب");
            return;
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            openSystemWifiSettings(call);
            return;
        }

        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) {
            call.reject("خدمة الاتصال غير متوفرة");
            return;
        }

        WifiNetworkSpecifier.Builder builder = new WifiNetworkSpecifier.Builder().setSsid(ssid);
        if (password != null && !password.isEmpty()) {
            builder.setWpa2Passphrase(password);
        }

        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .setNetworkSpecifier(builder.build())
            .build();

        final AtomicBoolean settled = new AtomicBoolean(false);
        cm.requestNetwork(request, new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network network) {
                if (settled.compareAndSet(false, true)) {
                    JSObject res = new JSObject();
                    res.put("connected", true);
                    res.put("ssid", ssid);
                    call.resolve(res);
                }
            }

            @Override
            public void onUnavailable() {
                if (settled.compareAndSet(false, true)) {
                    call.reject("تم إلغاء الاتصال أو تعذر الانضمام إلى الشبكة " + ssid);
                }
            }
        });
    }

    private Object JSONObjectNull() {
        return org.json.JSONObject.NULL;
    }

    private static String intToIp(int ip) {
        if (ip == 0) return "";
        return (ip & 0xFF) + "." + ((ip >> 8) & 0xFF) + "." + ((ip >> 16) & 0xFF) + "." + ((ip >> 24) & 0xFF);
    }

    private static int frequencyToChannel(int freq) {
        if (freq == 2484) return 14;
        if (freq >= 2412 && freq <= 2472) return (freq - 2412) / 5 + 1;
        if (freq >= 5000 && freq <= 5900) return (freq - 5000) / 5;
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
        if (bssid.startsWith("C4:E9:84") || bssid.startsWith("B0:BE:76") || bssid.startsWith("50:C7:BF")) return "TP-Link";
        if (bssid.startsWith("00:E0:FC") || bssid.startsWith("48:46:FB") || bssid.startsWith("E0:24:7F")) return "Huawei";
        if (bssid.startsWith("D8:47:32") || bssid.startsWith("04:D4:C4") || bssid.startsWith("AC:9E:17")) return "ASUS";
        if (bssid.startsWith("F8:32:E4") || bssid.startsWith("28:C6:8E")) return "Netgear";
        if (bssid.startsWith("74:DA:88") || bssid.startsWith("D4:60:E3")) return "ZTE";
        if (bssid.startsWith("E4:8D:8C")) return "MikroTik";
        if (bssid.startsWith("00:1A:2B") || bssid.startsWith("74:83:C2")) return "Ubiquiti";
        return "نقطة وصول لاسلكية";
    }

    private static Map<String, String> readArpTable() {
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
                    String mac = cols[3].toUpperCase();
                    if (!mac.equals("00:00:00:00:00:00")) {
                        map.put(ip, mac);
                    }
                }
            }
        } catch (Exception ignored) {
            return Collections.emptyMap();
        }
        return map;
    }
}
