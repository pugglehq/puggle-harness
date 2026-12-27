// Draws an SVG in WebKit, 1024 pixels wide: svg <in.svg> <out.png>
import AppKit
import WebKit

let arguments = CommandLine.arguments
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1024, height: 1024))
web.setValue(false, forKey: "drawsBackground")
final class Done: NSObject, WKNavigationDelegate {
	func webView(_ web: WKWebView, didFinish _: WKNavigation!) {
		web.takeSnapshot(with: nil) { image, _ in
			let out = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
			NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: out)
			NSGraphicsContext.current!.imageInterpolation = .high
			image!.draw(in: NSRect(x: 0, y: 0, width: 1024, height: 1024))
			try! out.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: arguments[2]))
			exit(0)
		}
	}
}
let done = Done()
web.navigationDelegate = done
web.loadHTMLString("<body style='margin:0'>\(try! String(contentsOfFile: arguments[1], encoding: .utf8))", baseURL: nil)
app.run()
