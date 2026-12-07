package com.madar.wificontrol;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MadarWifiPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
