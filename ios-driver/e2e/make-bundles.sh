#!/usr/bin/env bash
# สร้างรุ่นจำลองสำหรับทดสอบตัวอัปเดต (ข้อมูลสาธิต ไม่แตะระบบจริง)
#   100 รุ่นที่ติดมากับแอป   200 ดี   300 เปิดแล้วจอขาว   400 เปิดแล้วค้างทั้งจอ
#   500 ใช้ได้แล้วค่อยค้าง     600 ดี   700 ดี แต่ checksum ผิด
set -euo pipefail
cd "$(dirname "$0")/../../web"
out="${1:?โฟลเดอร์ปลายทาง}"
mkdir -p "$out"
export VITE_APP_FEED=http://localhost:8123/latest.json VITE_BASE=/ VITE_DEMO_AUTOLOGIN=1 VITE_DEMO_TAB=me

for v in 100 200 300 400 500 600 700; do
  VITE_APP_BUILD=$v node ../node_modules/vite/bin/vite.js build --mode demo --outDir "$out/dist-$v" --emptyOutDir > "$out/build-$v.log" 2>&1 &
done
for job in $(jobs -p); do wait "$job" || { cat "$out"/build-*.log; exit 1; }; done

main () { echo "$out/dist-$1$(grep -oE 'data-src="[^"]+"' "$out/dist-$1/index.html" | cut -d'"' -f2)"; }
echo 'throw new Error("broken on purpose")' > "$(main 300)"
echo 'while (true) {}' > "$(main 400)"
echo ';setTimeout(function () { while (true) {} }, 9000)' >> "$(main 500)"

for v in 200 300 400 500 600 700; do
  node scripts/app-bundle.mjs "$out/dist-$v" "$out/feed-$v" "$v"
done
sed -i.bak -E 's/"checksum":"[0-9a-f]{64}"/"checksum":"'"$(printf '0%.0s' {1..64})"'"/' "$out/feed-700/latest.json"
