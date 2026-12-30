package com.transplus.tms.driver;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.BridgeActivity;

/**
 * หน้าเว็บที่ค้างสนิทโหลดหน้าใหม่ทับไม่ได้ แม้ตัวอัปเดตสั่งถอยรุ่นแล้ว
 * จึงถามหน้าเว็บทุก 2 วินาที เงียบครบ 20 วินาทีให้เปิดแอปใหม่ทั้ง process
 * ต้องนานกว่า appReadyTimeout (15 วินาที) เพื่อให้ถอยรุ่นเสร็จก่อน
 */
public class MainActivity extends BridgeActivity {

    private static final int LIMIT = 10;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private int missed = 0;
    private boolean answered = true;
    private int round = 0;

    @Override
    public void onResume() {
        super.onResume();
        reset();
        handler.removeCallbacks(tick);
        handler.postDelayed(tick, 2000);
    }

    @Override
    public void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }

    private void tick() {
        handler.postDelayed(tick, 2000);
        // กล่องยืนยันของหน้าเว็บหยุดหน้าเว็บไว้ตามปกติ ไม่ใช่ค้าง
        if (!hasWindowFocus() || getBridge() == null || getBridge().getWebView() == null) {
            reset();
            return;
        }
        missed = answered ? 0 : missed + 1;
        if (missed >= LIMIT) {
            restart();
            return;
        }
        if (answered) {
            answered = false;
            final int asked = round;
            getBridge().getWebView().evaluateJavascript("1", (value) -> {
                if (round == asked) answered = true;
            });
        }
    }

    private void reset() {
        round++;
        missed = 0;
        answered = true;
    }

    private void restart() {
        handler.removeCallbacks(tick);
        startActivity(Intent.makeRestartActivityTask(getComponentName()));
        Runtime.getRuntime().exit(0);
    }
}
