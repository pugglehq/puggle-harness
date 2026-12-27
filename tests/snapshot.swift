// Renders a page in WebKit without a screen: swift tests/snapshot.swift <url> <script.js> <out.png> [width height] [dark]
import AppKit
import WebKit

let args = CommandLine.arguments
let size = NSSize(width: args.count > 5 ? Double(args[4])! : 1280, height: args.count > 5 ? Double(args[5])! : 820)
final class Runner: NSObject, WKScriptMessageHandler {
	func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
		if m.name == "log" { FileHandle.standardError.write("page: \(m.body)\n".data(using: .utf8)!); return }
		web.takeSnapshot(with: nil) { image, error in
			guard let image, let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { print("no image", error as Any); exit(1) }
			try! png.write(to: URL(fileURLWithPath: args[3]))
			print(m.body)
			exit(0)
		}
	}
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
if args.contains("dark") { app.appearance = NSAppearance(named: .darkAqua) }
let runner = Runner()
let config = WKWebViewConfiguration()
// Never on a screen, WebKit would slow its timers down.
config.preferences.inactiveSchedulingPolicy = .none
let log = "for (const k of ['error','warn']) { const o = console[k]; console[k] = (...a) => { webkit.messageHandlers.log.postMessage(k + ' ' + a.map(x => x?.stack ? x + ' ' + x.stack : String(x)).join(' ')); o(...a) } }; addEventListener('error', e => console.error(e.message, e.filename, e.lineno)); addEventListener('unhandledrejection', e => console.error('rejection', e.reason, e.reason?.stack));"
for source in [log, try! String(contentsOfFile: args[2], encoding: .utf8)] {
	config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}
config.userContentController.add(runner, name: "log")
config.userContentController.add(runner, name: "done")
let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
let web = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
window.contentView = web
web.load(URLRequest(url: URL(string: args[1])!))
DispatchQueue.main.asyncAfter(deadline: .now() + 15) { print("timed out"); exit(2) }
app.run()
