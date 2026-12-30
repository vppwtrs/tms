import UIKit
import WebKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?
    private let watchdog = FreezeWatchdog()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        watchdog.start { [weak self] in self?.window }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

/// หน้าเว็บที่ค้างสนิทโหลดหน้าใหม่ทับไม่ได้ แม้ตัวอัปเดตสั่งถอยรุ่นแล้ว
/// จึงถามหน้าเว็บทุก 2 วินาที เงียบครบ 20 วินาทีให้สร้างหน้าใหม่ทั้งชุด (ได้ process ใหม่)
/// ต้องนานกว่า appReadyTimeout (15 วินาที) เพื่อให้ถอยรุ่นเสร็จก่อน
final class FreezeWatchdog {
    private let limit = 10
    private var missed = 0
    private var answered = true
    private var round = 0

    func start(window: @escaping () -> UIWindow?) {
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.tick(window()) }
    }

    private func tick(_ window: UIWindow?) {
        // กล่องยืนยันของหน้าเว็บหรือกล้องหยุดหน้าเว็บไว้ตามปกติ ไม่ใช่ค้าง
        // ส่วนหน้าขอสิทธิ์ของ iOS (แอปเป็น inactive) ไม่ได้หยุดหน้าเว็บ จึงยังต้องเฝ้าต่อ
        guard UIApplication.shared.applicationState != .background,
              let window = window,
              let page = window.rootViewController as? CAPBridgeViewController,
              page.presentedViewController == nil,
              let webView = page.webView else {
            reset()
            return
        }
        missed = answered ? 0 : missed + 1
        if missed >= limit {
            reset()
            webView.stopLoading()
            window.rootViewController = UIStoryboard(name: "Main", bundle: nil).instantiateInitialViewController()
            return
        }
        if answered {
            answered = false
            let asked = round
            webView.evaluateJavaScript("1") { [weak self] _, _ in
                if self?.round == asked { self?.answered = true }
            }
        }
    }

    private func reset() {
        round += 1
        missed = 0
        answered = true
    }
}
