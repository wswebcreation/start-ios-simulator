import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const result = (output = "", exitCode = 0) => ({ output, exitCode });
const runFile = mock.fn((_file: string, _args?: string[], _options?: unknown) => result());
const runFileAsync = mock.fn(async (_file: string, _args?: string[]) => result());
mock.module("../src/shell.ts", { namedExports: { IS_MAC: true, run: () => null, runFile, runFileAsync } });
const runtimes = await import("../src/ios/runtimes.ts");

const runtime = (version: string, extra = {}) => ({
  platform: "iOS",
  version,
  identifier: `com.apple.CoreSimulator.SimRuntime.iOS-${version.replace(".", "-")}`,
  isAvailable: true,
  supportedDeviceTypes: [{ name: "iPhone 17 Pro", identifier: "id-17-pro", productFamily: "iPhone" }],
  ...extra,
});

beforeEach(() => {
  runFile.mock.resetCalls();
  runFile.mock.mockImplementation(() => result());
});

test("only available iOS runtimes are listed, the newest first, with the devices they can run", () => {
  const list = runtimes.parseRuntimes({ runtimes: [runtime("9.5"), runtime("27.0"), runtime("26.4"), { ...runtime("26.0"), isAvailable: false }, { ...runtime("12.0"), platform: "tvOS" }] });
  assert.deepEqual(list.map((r) => r.version), ["27.0", "26.4", "9.5"]);
  assert.deepEqual(list[0]!.deviceTypes, [{ name: "iPhone 17 Pro", identifier: "id-17-pro", family: "iPhone" }]);
  assert.deepEqual(runtimes.parseRuntimes(null), []);
});

test("the identifier of a runtime is built from its version", () => {
  assert.equal(runtimes.runtimeId("27.0"), "com.apple.CoreSimulator.SimRuntime.iOS-27-0");
  assert.equal(runtimes.runtimeId("18.6.1"), "com.apple.CoreSimulator.SimRuntime.iOS-18-6-1");
});

test("listRuntimes is null when simctl does not work, and hasRuntime then says no", () => {
  runFile.mock.mockImplementation(() => result(JSON.stringify({ runtimes: [runtime("27.0")] })));
  assert.equal(runtimes.listRuntimes()!.length, 1);
  assert.equal(runtimes.hasRuntime("27.0"), true);
  assert.equal(runtimes.hasRuntime("26.0"), false);
  runFile.mock.mockImplementation(() => result("not json"));
  assert.equal(runtimes.listRuntimes(), null);
  assert.equal(runtimes.hasRuntime("27.0"), false);
});

test("the download asks for the matching architecture, and for a version only when one is wanted", () => {
  assert.equal(runtimes.downloadRuntime(null), true);
  const [file, args, options] = runFile.mock.calls[0]!.arguments;
  assert.equal(file, "xcodebuild");
  assert.deepEqual(args!.slice(0, 2), ["-downloadPlatform", "iOS"]);
  assert.ok(args!.includes("-architectureVariant"));
  assert.ok(!args!.includes("-buildVersion"));
  assert.deepEqual(options, { inherit: true });

  runtimes.downloadRuntime("26.4");
  assert.deepEqual(runFile.mock.calls[1]!.arguments[1]!.slice(-2), ["-buildVersion", "26.4"]);
  runFile.mock.mockImplementation(() => result("", 1));
  assert.equal(runtimes.downloadRuntime(null), false);
});

test("waiting for a runtime that was just downloaded stops as soon as simctl can use it", async () => {
  let asked = 0;
  runFile.mock.mockImplementation(() => result(JSON.stringify({ runtimes: ++asked >= 3 ? [runtime("27.0")] : [] })));
  assert.equal(await runtimes.waitForRuntime("27.0", { timeoutMs: 1_000, intervalMs: 1 }), true);
  assert.equal(asked, 3);
});

test("waiting for a runtime gives up when simctl never sees it", async () => {
  runFile.mock.mockImplementation(() => result(JSON.stringify({ runtimes: [] })));
  assert.equal(await runtimes.waitForRuntime("27.0", { timeoutMs: 20, intervalMs: 5 }), false);
});

const image = (version: string, extra = {}) => ({
  platformIdentifier: "com.apple.platform.iphonesimulator",
  runtimeIdentifier: runtimes.runtimeId(version),
  version,
  build: "24A1",
  state: "Ready",
  sizeBytes: 8_000_000_000,
  ...extra,
});

test("the runtimes on disk are the iOS ones, with their size, and an unusable one says so", () => {
  const list = runtimes.parseRuntimeImages({
    A: image("26.5"),
    B: image("27.0"),
    C: image("27.0", { state: "Unusable" }),
    D: { ...image("12.0"), platformIdentifier: "com.apple.platform.appletvsimulator" },
  });
  assert.deepEqual(list.map((i) => [i.id, i.version, i.usable]), [["B", "27.0", true], ["C", "27.0", false], ["A", "26.5", true]]);
  assert.equal(list[0]!.build, "24A1");
  assert.equal(list[0]!.sizeBytes, 8_000_000_000);
  assert.deepEqual(runtimes.parseRuntimeImages(null), []);
});

test("listRuntimeImages asks simctl, and is null when simctl does not work", () => {
  runFile.mock.mockImplementation(() => result(JSON.stringify({ A: image("26.5") })));
  assert.equal(runtimes.listRuntimeImages()!.length, 1);
  assert.deepEqual(runFile.mock.calls[0]!.arguments[1], ["simctl", "runtime", "list", "-j"]);
  runFile.mock.mockImplementation(() => result("error", 1));
  assert.equal(runtimes.listRuntimeImages(), null);
});

test("the images of one version are found, the unusable ones too", () => {
  runFile.mock.mockImplementation(() => result(JSON.stringify({ A: image("26.5"), B: image("27.2"), C: image("27.2", { state: "Unusable" }) })));
  assert.deepEqual(runtimes.runtimeImagesOf("27.2").map((i) => i.id), ["B", "C"]);
  assert.deepEqual(runtimes.runtimeImagesOf("18.0"), []);
  runFile.mock.mockImplementation(() => result("error", 1));
  assert.deepEqual(runtimes.runtimeImagesOf("27.2"), [], "nothing when simctl does not work");
});

test("a delete that kept the download of the runtime is recognised", () => {
  assert.equal(runtimes.keptDownload("Removed the runtime, but did not reclaim its MobileAsset: /System/Library/AssetsV2/x"), true);
  assert.equal(runtimes.keptDownload("Cannot stage disk image or bundle for delete"), false);
});

test("a runtime is deleted by its id", async () => {
  await runtimes.deleteRuntime("A");
  assert.deepEqual(runFileAsync.mock.calls[0]!.arguments, ["xcrun", ["simctl", "runtime", "delete", "A"]]);
});
