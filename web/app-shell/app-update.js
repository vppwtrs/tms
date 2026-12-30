/* ตัวอัปเดตของแอปที่ติดตั้งในเครื่อง (iOS / Android) เว็บปกติไม่มีไฟล์นี้
   ฝังลงหน้า index.html ตอน build โดย web/vite.appShell.ts

   แยกจากโค้ดของแอปทั้งหมดและทำงานก่อนเสมอ แอปพังจนเปิดไม่ขึ้นก็ยังเช็คและรับรุ่นแก้ได้
   จึงห้าม import อะไร ห้ามใช้ syntax ใหม่ และห้ามพึ่ง React

   - เช็ครุ่นใหม่ตอนเปิด ทุกครั้งที่กลับเข้าแอป และทุก 15 นาที (แอปมีปัญหาอยู่: ทุก 1 นาที)
   - โหลดเบื้องหลัง แล้วสลับรุ่นตอนเปิดครั้งถัดไปหรือตอนคนขับกดเอง ไม่สลับกลางงาน
   - แอปใช้ไม่ได้อยู่แล้ว สลับทันที
   - รุ่นใหม่เปิดไม่ขึ้นใน 15 วินาที ตัว native ถอยกลับรุ่นที่ใช้ได้ล่าสุดให้เอง
     (เพราะไม่มีใครเรียก notifyAppReady) */
;(function () {
  var BUILD = __BUILD__
  var FEED = '__FEED__'
  var KEY = 'tms-app-update'
  var MAX_TRIES = 2
  var CHECK_MS = 15 * 60000
  var SICK_CHECK_MS = 60000
  var HEALTHY_MS = 3000
  var STEADY_MS = 2 * 60000
  var RETRY_MS = 60 * 60000
  var BOOT_LIMIT_MS = 10000

  var cap = window.Capacitor
  var native = !!(cap && cap.nativePromise && cap.isNativePlatform && cap.isNativePlatform())

  /* ===== เริ่มโค้ดของแอป — vite.appShell.ts เปลี่ยน type ไว้ไม่ให้เบราว์เซอร์รันเอง ===== */
  var started = 0
  function startApp() {
    if (started) return
    started = Date.now()
    note(false)
    var held = document.querySelectorAll('script[type="tms-app"]')
    for (var i = 0; i < held.length; i++) {
      var s = document.createElement('script')
      s.type = 'module'
      s.crossOrigin = ''
      s.src = held[i].getAttribute('data-src')
      document.head.appendChild(s)
    }
  }
  function whenParsed(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn)
    else fn()
  }
  function note(on) {
    var el = document.getElementById('tms-update-note')
    if (!on && el) el.parentNode.removeChild(el)
    if (!on || el || !document.body) return
    el = document.createElement('div')
    el.id = 'tms-update-note'
    el.setAttribute('role', 'status')
    el.style.cssText = 'position:fixed;top:45%;left:0;right:0;text-align:center;font:18px sans-serif;color:#4a4658'
    el.textContent = 'กำลังตรวจหารุ่นใหม่...'
    document.body.appendChild(el)
  }

  if (!native) {
    whenParsed(startApp)
    return
  }

  /* ===== ความจำข้ามการเปิดแอป =====
     fails   รุ่นนี้ (failsOf) เปิดแล้วพังหรือค้างติดกันกี่ครั้ง นับไว้ก่อน
             แล้วล้างเมื่อใช้ได้ครบ 2 นาที หรือพับแอปได้ตามปกติ (จอที่ค้างล้างเองไม่ได้)
     good    รุ่นล่าสุดที่เคยเปิดใช้ได้จริง
     pending รุ่นที่โหลดไว้แล้วรอสลับ
     tries   สลับไปรุ่นไหนมาแล้วกี่ครั้ง กันวนกับรุ่นที่เสีย
     rest    รุ่นที่เพิ่งถูกถอยกลับ พักไว้ถึงเวลา until ก่อนลองซ้ำ */
  function load() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch (e) { return {} }
  }
  var mem = load()
  if (!mem.tries || typeof mem.tries !== 'object') mem.tries = {}
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(mem)) } catch (e) { /* เต็มหรือถูกปิด */ }
  }
  function call(method, opts) {
    /* native ไม่รับคำยืนยันที่ไม่บอกว่ามาจากหน้าไหน และตัวเติมเลขให้ของ plugin อาจยังไม่พร้อมตอนเราเรียก */
    if (method === 'notifyAppReady' && window.__CAPGO_READY_GEN !== undefined) opts = { loadGeneration: window.__CAPGO_READY_GEN }
    return cap.nativePromise('CapacitorUpdater', method, opts || {})
  }
  function within(promise, ms) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () { reject(new Error('timeout')) }, ms)
      promise.then(resolve, reject)
    })
  }

  if (mem.pending && !(mem.pending.version > BUILD)) mem.pending = null
  Object.keys(mem.tries).forEach(function (v) { if (Number(v) < BUILD) delete mem.tries[v] })
  /* native เพิ่งถอยรุ่นกลับมาและลบไฟล์รุ่นนั้นแล้ว ห้ามเด้งกลับไปทันที รู้ได้สองทาง:
     ครั้งก่อนเปิดรุ่นที่ใหม่กว่านี้ หรือสลับไปแล้วแต่รุ่นนั้นไม่ทันได้ทำงานเลย */
  var backFrom = mem.failsOf > BUILD ? mem.failsOf : mem.pending && mem.tries[mem.pending.version] ? mem.pending.version : 0
  if (backFrom) {
    mem.rest = { version: backFrom, until: Date.now() + RETRY_MS }
    if (mem.pending && mem.pending.version === backFrom) mem.pending = null
  }
  var failsBefore = mem.failsOf === BUILD ? mem.fails || 0 : 0
  mem.failsOf = BUILD
  mem.fails = failsBefore + 1
  save()
  /* native ลืมรุ่นสำรองทุกครั้งที่ถอยรุ่น ต้องยืนยันรุ่นที่เคยใช้ได้ก่อนสลับไปไหนต่อ
     ไม่งั้นถ้ารุ่นถัดไปเสียอีก จะตกไปถึงรุ่นแรกที่ติดมากับแอป */
  if (mem.good === BUILD) call('notifyAppReady').catch(function () {})

  var api = { build: BUILD, ready: mem.pending ? mem.pending.version : 0, check: check, apply: apply }
  window.__tmsAppUpdate = api
  function announce() {
    api.ready = mem.pending && mayTry(mem.pending.version) ? mem.pending.version : 0
    window.dispatchEvent(new Event('tms-app-update'))
  }

  function mayTry(version) {
    var r = mem.rest
    if (r && r.version === version && Date.now() < r.until && r.until - Date.now() <= RETRY_MS) return false
    return (mem.tries[version] || 0) < MAX_TRIES
  }

  /* ===== เช็คและโหลด ===== */
  function older(a, b) {
    var x = String(a).split('.'), y = String(b).split('.')
    for (var i = 0; i < 3; i++) {
      var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0)
      if (d) return d < 0
    }
    return false
  }
  function readFeed() {
    var url = FEED + '?v=' + BUILD + '&t=' + Date.now()
    return within(fetch(url, { cache: 'no-store' }), 10000).then(function (r) {
      if (!r.ok) throw new Error('feed ' + r.status)
      return r.json()
    })
  }

  var checking = null
  var lastCheck = 0
  /* คืน 'latest' | 'ready' | 'native' (ต้องลงแอปตัวใหม่) | 'bad' (รุ่นใหม่เคยเปิดไม่ขึ้น) และ reject เมื่อเช็คไม่ได้ */
  function check() {
    if (checking) return checking
    lastCheck = Date.now()
    checking = readFeed().then(function (f) {
      var v = f && f.version
      if (typeof v !== 'number' || !/^[\w.-]+\.zip$/.test(f.file) || !/^[0-9a-f]{64}$/.test(f.checksum)) throw new Error('bad feed')
      if (v <= BUILD) return 'latest'
      if (!mayTry(v)) return 'bad'
      if (mem.pending && mem.pending.version >= v) return 'ready'
      return call('current').then(function (c) {
        if (f.minNative && older(c.native, f.minNative)) return 'native'
        return call('download', { url: new URL(f.file, FEED).href, version: String(v), checksum: f.checksum }).then(function (b) {
          var old = mem.pending
          mem.pending = { id: b.id, version: v }
          save()
          if (old) call('delete', { id: old.id }).catch(function () {})
          return 'ready'
        })
      })
    })
    var done = function () { checking = null; announce(); if (sick()) apply().catch(function () {}) }
    checking.then(done, done)
    return checking
  }

  /* ===== สลับรุ่น — สำเร็จแล้วหน้านี้หายไป native โหลดรุ่นใหม่แทน ===== */
  var applying = false
  function apply() {
    var p = mem.pending
    if (applying) return Promise.resolve()
    if (!p || !mayTry(p.version)) return Promise.reject(new Error('nothing to apply'))
    applying = true
    var fails = mem.fails
    mem.tries[p.version] = (mem.tries[p.version] || 0) + 1
    mem.fails = 0
    save()
    return call('set', { id: p.id }).catch(function (e) {
      /* ไฟล์ที่โหลดไว้หายหรือเสีย ทิ้งแล้วโหลดใหม่รอบหน้า */
      applying = false
      mem.pending = null
      mem.fails = fails
      save()
      announce()
      throw e
    })
  }

  /* ===== แอปใช้ได้อยู่ไหม ===== */
  function up() {
    var root = document.getElementById('root')
    return !!(started && root && root.childElementCount && !document.querySelector('.fresh-fail'))
  }
  function sick() {
    return !!started && !up() && (Date.now() - started > BOOT_LIMIT_MS || !!document.querySelector('.fresh-fail'))
  }
  var upSince = 0
  var healthy = false
  function markHealthy() {
    healthy = true
    mem.good = BUILD
    save()
    call('notifyAppReady').catch(function () { healthy = false })
  }
  function clearFails() {
    if (!mem.fails) return
    mem.fails = 0
    save()
  }
  setInterval(function () {
    var now = Date.now()
    if (!up()) upSince = 0
    else if (!upSince) upSince = now
    else if (!healthy && now - upSince >= HEALTHY_MS) markHealthy()
    else if (healthy && now - upSince >= STEADY_MS) clearFails()

    var isSick = sick()
    if (isSick && mem.pending && mayTry(mem.pending.version)) apply().catch(function () {})
    if (document.visibilityState === 'visible' && now - lastCheck > (isSick ? SICK_CHECK_MS : CHECK_MS)) check().catch(function () {})
  }, 1000)

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') check().catch(function () {})
    /* พับแอปก่อนครบเวลา ตัวจับเวลาหยุดเดิน ถ้าหน้าขึ้นแล้วให้ถือว่าใช้ได้ ไม่งั้นถูกถอยรุ่นฟรี */
    else if (upSince) {
      if (!healthy) markHealthy()
      clearFails()
    }
  })

  /* ===== ลำดับตอนเปิด ===== */
  function firstCheck() {
    check().catch(function () {})
    if (!failsBefore) return whenParsed(startApp)

    /* ครั้งก่อนเปิดไม่ขึ้น อาจเป็นรุ่นที่ค้างทั้งจอ ซึ่งพอเริ่มแล้วตัวนี้จะไม่ได้ทำงานอีก
       จึงเช็คให้จบก่อนค่อยเริ่มแอป ยิ่งพลาดติดกันหลายครั้งยิ่งรอนาน
       รุ่นที่ยังไม่เคยใช้ได้รอได้แค่ 4 วินาที เพราะ native จับเวลา 15 วินาทีอยู่ */
    setTimeout(function () { if (!started) note(true) }, 700)
    var go = function () {
      if (mem.pending && mayTry(mem.pending.version)) apply().catch(function () { whenParsed(startApp) })
      else whenParsed(startApp)
    }
    var limit = 4000
    var wait = function (ms) { within(checking || Promise.resolve(), ms).then(go, go) }
    call('current').then(function (c) {
      var id = c && c.bundle && c.bundle.id
      if (mem.good === BUILD || id === 'builtin') limit = Math.min(8000 * failsBefore, 40000)
      wait(limit)
    }, function () { wait(limit) })
  }

  if (mem.pending && mayTry(mem.pending.version)) apply().catch(firstCheck)
  else firstCheck()
})()
