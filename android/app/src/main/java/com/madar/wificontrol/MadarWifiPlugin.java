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
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.FileReader;
import java.io.InputStreamReader;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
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
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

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

        // If Android throttles startScan or hardware takes >3.5s, fall back cleanly to latest scan buffer
        long waitMs = started ? 3500L : 400L;
        mainHandler.postDelayed(finishScan, waitMs);
    }

    @SuppressWarnings("deprecation")
    private JSArray buildScanResultsArray(WifiManager wifiManager) {
        WifiInfo currentInfo = wifiManager.getConnectionInfo();
        String connectedBssid = currentInfo != null && currentInfo.getBSSID() != null
            ? currentInfo.getBSSID().toUpperCase()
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

        return networks;
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void getConnectionStatus(PluginCall call) {
        WifiManager wifiManager = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifiManager == null) {
            call.reject("خدمة الواي فاي غير متوفرة");
            return;
        }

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
                        if (wifiInfo == null || "<unknown ssid>".equals(cleanSsid(wifiInfo.getSSID()))) {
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

        JSObject res = new JSObject();
        res.put("wifiEnabled", wifiManager.isWifiEnabled());
        res.put("locationEnabled", isLocationServiceEnabled());
        res.put("connected", connected);
        res.put("ssid", connected ? (ssidKnown ? cleanedSsid : "شبكة Wi-Fi متصلة (فعّل الموقع لعرض الاسم)") : "");
        res.put("bssid", connected && wifiInfo != null && wifiInfo.getBSSID() != null ? wifiInfo.getBSSID().toUpperCase() : "");
        res.put("rssiDbm", connected && wifiInfo != null ? wifiInfo.getRssi() : -95);
        res.put("linkSpeedMbps", connected && wifiInfo != null ? wifiInfo.getLinkSpeed() : 0);
        res.put("frequencyMHz", connected && wifiInfo != null ? wifiInfo.getFrequency() : 0);
        res.put("ipAddress", ipAddress);
        res.put("gatewayIp", gatewayIp);
        res.put("netmask", netmask);
        res.put("dns1", dns1);
        res.put("dns2", dns2);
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

        String detectedLocalIp = "";
        String detectedGatewayIp = "";

        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null && cm.getActiveNetwork() != null) {
            LinkProperties lp = cm.getLinkProperties(cm.getActiveNetwork());
            if (lp != null) {
                for (LinkAddress la : lp.getLinkAddresses()) {
                    if (la.getAddress() instanceof Inet4Address) {
                        detectedLocalIp = la.getAddress().getHostAddress();
                        break;
                    }
                }
                for (RouteInfo route : lp.getRoutes()) {
                    if (isDefaultV4Route(route)) {
                        detectedGatewayIp = route.getGateway().getHostAddress();
                        break;
                    }
                }
            }
        }

        DhcpInfo dhcp = wifiManager.getDhcpInfo();
        if (detectedLocalIp.isEmpty() && dhcp != null) {
            detectedLocalIp = intToIp(dhcp.ipAddress);
        }
        if (detectedGatewayIp.isEmpty() && dhcp != null) {
            detectedGatewayIp = intToIp(dhcp.gateway);
        }

        final String localIp = detectedLocalIp;
        final String gatewayIp = detectedGatewayIp;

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
            Map<String, String> arpMap = readArpAndNeighborTable();
            ExecutorService pool = Executors.newFixedThreadPool(32);
            List<Callable<JSObject>> tasks = new ArrayList<>();
            final int[] probePorts = new int[] { 80, 443, 62078, 8008, 53 };

            for (int host = 1; host <= 254; host++) {
                final String targetIp = subnetPrefix + host;
                tasks.add(() -> {
                    boolean isSelf = targetIp.equals(localIp);
                    boolean isGw = targetIp.equals(gatewayIp);
                    boolean reachable = isSelf || isGw || arpMap.containsKey(targetIp);
                    long rtt = 0;

                    if (!isSelf) {
                        long t0 = System.nanoTime();
                        try {
                            InetAddress addr = InetAddress.getByName(targetIp);
                            if (addr.isReachable(120)) {
                                reachable = true;
                                rtt = Math.max(1, (System.nanoTime() - t0) / 1_000_000);
                            }
                        } catch (Exception ignored) {}

                        if (!reachable) {
                            for (int p : probePorts) {
                                try (Socket s = new Socket()) {
                                    long pt0 = System.nanoTime();
                                    s.connect(new InetSocketAddress(targetIp, p), 90);
                                    reachable = true;
                                    rtt = Math.max(1, (System.nanoTime() - pt0) / 1_000_000);
                                    break;
                                } catch (Exception e) {
                                    String msg = e.getMessage();
                                    if (msg != null && msg.toLowerCase().contains("refused")) {
                                        // Connection refused means host IS alive on LAN!
                                        reachable = true;
                                        break;
                                    }
                                }
                            }
                        }
                    }

                    if (!reachable) return null;

                    String mac = arpMap.containsKey(targetIp)
                        ? arpMap.get(targetIp)
                        : (isSelf ? "هذا الهاتف" : "مخفي بواسطة أندرويد");
                    String hostname = targetIp;
                    try {
                        String resolved = InetAddress.getByName(targetIp).getHostName();
                        if (resolved != null && !resolved.isEmpty() && !resolved.equals(targetIp)) {
                            hostname = resolved;
                        }
                    } catch (Exception ignored) {}

                    String displayName;
                    if (isGw) {
                        displayName = "الراوتر الرئيسي (Gateway)";
                    } else if (isSelf) {
                        displayName = Build.MANUFACTURER + " " + Build.MODEL;
                    } else if (!hostname.equals(targetIp)) {
                        displayName = hostname;
                    } else {
                        displayName = "جهاز على الشبكة (" + targetIp + ")";
                    }

                    JSObject item = new JSObject();
                    item.put("id", "lan-" + targetIp.replace(".", "-"));
                    item.put("name", displayName);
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

        // Android 11+ (API 30+): Native OS Save & Connect Sheet (real persistent Internet Wi-Fi)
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

        // Android 10 (API 29): Add suggestion and open Wi-Fi Panel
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

        // Android 9 and below (< API 29): Direct WifiConfiguration connect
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
        if (bssid.startsWith("C4:E9:84") || bssid.startsWith("B0:BE:76") || bssid.startsWith("50:C7:BF")) return "TP-Link";
        if (bssid.startsWith("00:E0:FC") || bssid.startsWith("48:46:FB") || bssid.startsWith("E0:24:7F")) return "Huawei";
        if (bssid.startsWith("D8:47:32") || bssid.startsWith("04:D4:C4") || bssid.startsWith("AC:9E:17")) return "ASUS";
        if (bssid.startsWith("F8:32:E4") || bssid.startsWith("28:C6:8E")) return "Netgear";
        if (bssid.startsWith("74:DA:88") || bssid.startsWith("D4:60:E3")) return "ZTE";
        if (bssid.startsWith("E4:8D:8C")) return "MikroTik";
        if (bssid.startsWith("00:1A:2B") || bssid.startsWith("74:83:C2")) return "Ubiquiti";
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
                    String mac = cols[3].toUpperCase();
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
                                    map.put(ip, tokens[i + 1].toUpperCase());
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
