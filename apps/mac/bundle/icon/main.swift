import AppKit

let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let pixels = points * scale
        guard let place = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8, samplesPerPixel: 4,
            hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
        ), let context = NSGraphicsContext(bitmapImageRep: place) else { fatalError("No room for \(pixels) pixels") }
        NSGraphicsContext.current = context
        let side = Double(pixels) * 824 / 1024 * 32 / 28
        let edge = (Double(pixels) - side) / 2
        BlueBox.draw(
            in: NSRect(x: edge, y: edge, width: side, height: side),
            box: NSColor(srgbRed: 0x1F / 255, green: 0x5F / 255, blue: 0xD6 / 255, alpha: 1),
            holes: .white
        )
        context.flushGraphics()
        let name = "icon_\(points)x\(points)\(scale == 2 ? "@2x" : "").png"
        try place.representation(using: .png, properties: [:])?.write(to: folder.appending(path: name))
    }
}
