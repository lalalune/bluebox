// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Bluebox",
    platforms: [.macOS("14.4")],
    targets: [
        .target(name: "BlueboxKit"),
        .executableTarget(name: "Bluebox", dependencies: ["BlueboxKit"]),
        .testTarget(name: "BlueboxKitTests", dependencies: ["BlueboxKit"], resources: [.copy("Fixtures")]),
    ]
)
