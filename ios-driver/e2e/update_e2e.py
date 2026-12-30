"""ทดสอบตัวอัปเดตในแอปจริงบน iOS Simulator หรือ Android emulator

ทุกครั้งที่แอปเช็ครุ่นใหม่จะขอ latest.json?v=<รุ่นที่เปิดอยู่> server ตัวนี้จดไว้
ลำดับของ v จึงเป็นหลักฐานว่าในเครื่องกำลังรันรุ่นไหน โดยไม่ต้องอ่านจากหน้าจอ

  python3 update_e2e.py ios <udid> <bundles>
  python3 update_e2e.py android <serial> <bundles>
"""
import http.server
import os
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, urlparse

APP = "com.transplus.tms.driver"
platform, device, bundles = sys.argv[1:4]
feed = None
log = []  # ("v", 200) = แอปรุ่น 200 มาถาม, ("zip", 300) = โหลดไฟล์รุ่น 300 ครบ
start = time.time()


class Feed(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        name = os.path.basename(url.path)
        path = os.path.join(bundles, f"feed-{feed}", name)
        ok = feed is not None and os.path.isfile(path)
        body = open(path, "rb").read() if ok else b""
        if name == "latest.json":
            add("v", int(parse_qs(url.query).get("v", ["0"])[0]))
        self.send_response(200 if ok else 404)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        if ok and name.endswith(".zip"):
            add("zip", feed)

    def log_message(self, *args):
        pass


def add(kind, value):
    log.append((kind, value))
    print(f"  {time.time() - start:6.1f}s {kind}={value}", flush=True)


def run(*cmd, check=True):
    subprocess.run(cmd, check=check, stdout=subprocess.DEVNULL, timeout=90)


def stop():
    # คนขับปิดแอปโดยพับก่อนเสมอ แอปที่ยังทำงานจึงได้รู้ตัว ส่วนแอปที่ค้างไม่รู้
    if platform == "ios":
        run("xcrun", "simctl", "launch", device, "com.apple.Preferences", check=False)
    else:
        run("adb", "-s", device, "shell", "input", "keyevent", "HOME")
    time.sleep(2)
    if platform == "ios":
        run("xcrun", "simctl", "terminate", device, APP, check=False)
    else:
        run("adb", "-s", device, "shell", "am", "force-stop", APP)
    time.sleep(1)


def launch():
    """เปิดแอปใหม่ คืนตำแหน่งใน log ที่เริ่มนับของการเปิดครั้งนี้"""
    stop()
    mark = len(log)
    if platform == "ios":
        run("xcrun", "simctl", "launch", device, APP)
    else:
        run("adb", "-s", device, "shell", "am", "start", "-n", f"{APP}/.MainActivity")
    return mark


def shot(name):
    os.makedirs("shots", exist_ok=True)
    if platform == "ios":
        run("xcrun", "simctl", "io", device, "screenshot", f"shots/{name}.png", check=False)
    else:
        with open(f"shots/{name}.png", "wb") as f:
            subprocess.run(["adb", "-s", device, "exec-out", "screencap", "-p"], stdout=f, timeout=60)


def expect(entry, mark, timeout, why):
    end = time.time() + timeout
    while time.time() < end:
        for i in range(mark, len(log)):
            if log[i] == entry:
                return i + 1
        time.sleep(0.3)
    shot("FAILED")
    sys.exit(f"FAIL {why}: ไม่พบ {entry} ใน {timeout}s หลังลำดับ {mark}: {log[mark:]}")


def fetched(version, mark):
    expect(("zip", version), mark, 60, f"โหลดรุ่น {version}")
    time.sleep(8)  # แตกไฟล์และบันทึกให้เสร็จ


def passed(text):
    print(f"PASS {text}", flush=True)


server = http.server.ThreadingHTTPServer(("127.0.0.1", 8123), Feed)
threading.Thread(target=server.serve_forever, daemon=True).start()
if platform == "android":
    run("adb", "-s", device, "reverse", "tcp:8123", "tcp:8123")

mark = launch()
expect(("v", 100), mark, 90, "รุ่นที่ติดมากับแอป")
time.sleep(8)
shot("1-builtin-100")
passed("เปิดรุ่นที่ติดมากับแอปได้ แม้ยังไม่มีรุ่นใหม่ให้โหลด")

feed = 200
fetched(200, launch())
expect(("v", 200), launch(), 40, "ใช้รุ่น 200")
time.sleep(8)
shot("2-updated-200")
passed("โหลดเบื้องหลังแล้วใช้รุ่นใหม่ตอนเปิดครั้งถัดไป")

for bad, what in ((300, "จอขาว"), (400, "ค้างทั้งจอ")):
    feed = bad
    fetched(bad, launch())
    mark = launch()
    after = expect(("v", bad), mark, 40, f"ลองรุ่น {bad}")
    try_live = time.time() + 45
    while time.time() < try_live and ("v", 200) not in log[after:]:
        time.sleep(0.5)
    if ("v", 200) in log[after:]:
        passed(f"รุ่นที่{what} ถอยกลับรุ่น 200 เองโดยไม่ต้องปิดแอป")
    else:
        shot(f"3-stuck-{bad}")
        feed = None
        expect(("v", 200), launch(), 40, f"ถอยจากรุ่น {bad} หลังเปิดแอปใหม่")
        passed(f"รุ่นที่{what} ถอยกลับรุ่น 200 หลังปิดเปิดแอปหนึ่งครั้ง")
    time.sleep(6)
    shot(f"3-rollback-from-{bad}")

feed = 500
fetched(500, launch())
expect(("v", 500), launch(), 40, "ใช้รุ่น 500")
time.sleep(14)  # ผ่านด่านว่าใช้ได้แล้ว จากนั้นค้างที่ราววินาทีที่ 9
passed("รุ่น 500 ใช้ได้ก่อน แล้วค้างทั้งจอภายหลัง")
stop()
expect(("v", 500), launch(), 40, "เปิดรุ่น 500 ซ้ำ")
time.sleep(1)

feed = 600
for attempt in range(3):
    mark = launch()
    time.sleep(20)
    if ("v", 600) in log[mark:]:
        break
expect(("v", 600), mark, 5, "รับรุ่นแก้ 600 ทั้งที่รุ่นเดิมค้าง")
time.sleep(6)
shot("4-fixed-600")
passed(f"แอปที่ค้างรับรุ่นแก้ได้ (เปิดครั้งที่ {attempt + 1})")

feed = 700
fetched(700, launch())
mark = launch()
expect(("v", 600), mark, 40, "ไม่ใช้ไฟล์ที่ checksum ผิด")
time.sleep(12)
if ("v", 700) in log[mark:]:
    sys.exit("FAIL ใช้ไฟล์ที่ checksum ผิด")
passed("ไฟล์ที่โหลดมาไม่ครบหรือถูกแก้ ไม่ถูกนำมาใช้")

server.shutdown()
mark = launch()
time.sleep(12)
shot("5-offline-600")
print("ALL PASS")
