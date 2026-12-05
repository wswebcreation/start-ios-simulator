import assert from "node:assert/strict";
import { test } from "node:test";
import { findRuntimes, formatSize, orphanedRuntimes, runtimeLabel, runtimesPhrase, simulatorsOf, unusedRuntimes } from "../src/ios/maintain.ts";
import type { RuntimeImage } from "../src/ios/runtimes.ts";
import type { Simulator } from "../src/ios/simulators.ts";

const image = (version: string, extra: Partial<RuntimeImage> = {}): RuntimeImage => ({
  id: `ID-${version}`,
  identifier: `com.apple.CoreSimulator.SimRuntime.iOS-${version.replaceAll(".", "-")}`,
  version,
  build: "24A1",
  usable: true,
  sizeBytes: 8_000_000_000,
  ...extra,
});

test("a runtime without a simulator is unused, and one that is unusable always is", () => {
  const images = [image("27.0"), image("26.5"), image("27.0", { id: "ID-stuck", usable: false })];
  const used = new Set([image("27.0").identifier]);
  assert.deepEqual(unusedRuntimes(images, used).map((i) => i.id), ["ID-26.5", "ID-stuck"]);
  assert.deepEqual(unusedRuntimes(images, new Set(images.map((i) => i.identifier))).map((i) => i.id), ["ID-stuck"]);
  assert.deepEqual(unusedRuntimes([], used), []);
});

test("sizes are in GB for a runtime, and in MB for something small", () => {
  assert.equal(formatSize(8_494_282_293), "8.5 GB");
  assert.equal(formatSize(250_000_000), "250 MB");
  assert.equal(formatSize(0), "1 MB");
});

test("a runtime is shown by its iOS version and size, and says when it is unusable", () => {
  assert.equal(runtimeLabel(image("26.5")), "iOS 26.5 runtime, 8.0 GB");
  assert.equal(runtimeLabel(image("27.0", { usable: false })), "iOS 27.0 runtime, 8.0 GB, unusable");
});

const sim = (name: string, version: string): Simulator => ({ udid: `UDID-${name}-${version}`, name, version, booted: false });

test("runtimes are named by version, every version once", () => {
  assert.equal(runtimesPhrase([image("26.4")]), "the iOS 26.4 runtime");
  assert.equal(runtimesPhrase([image("26.4"), image("26.4", { id: "other" })]), "the iOS 26.4 runtime");
  assert.equal(runtimesPhrase([image("27.0"), image("26.4"), image("26.2")]), "the iOS 27.0, 26.4 and 26.2 runtimes");
});

test("a version finds every image of it, a short version only when it is not a guess", () => {
  const images = [image("27.0"), image("26.4"), image("26.4", { id: "ID-26.4-b" }), image("26.2")];
  assert.deepEqual((findRuntimes(images, "26.4") as { images: RuntimeImage[] }).images.map((i) => i.id), ["ID-26.4", "ID-26.4-b"]);
  assert.deepEqual((findRuntimes(images, "27") as { images: RuntimeImage[] }).images.map((i) => i.id), ["ID-27.0"]);
  assert.match((findRuntimes(images, "26") as { error: string }).error, /more than one iOS 26 runtime: 26\.4, 26\.2\. Use the full version, like --remove-runtime 26\.4/);
  assert.match((findRuntimes(images, "25.0") as { error: string }).error, /no iOS 25\.0 runtime\. The runtimes on this machine: iOS 27\.0, iOS 26\.4, iOS 26\.2$/);
  assert.match((findRuntimes([], "25") as { error: string }).error, /on this machine: none/);
});

test("removing a runtime takes its simulators, unless another usable build of that iOS stays", () => {
  const sims = [sim("A", "27.0"), sim("B", "26.4"), sim("C", "26.4")];
  const single = [image("27.0"), image("26.4")];
  assert.deepEqual(simulatorsOf([single[1]!], single, sims).map((s) => s.name), ["B", "C"]);
  assert.deepEqual(simulatorsOf(single, single, sims).map((s) => s.name), ["A", "B", "C"]);

  const twins = [...single, image("26.4", { id: "ID-26.4-b" })];
  assert.deepEqual(simulatorsOf([twins[1]!], twins, sims), [], "the other build keeps them running");
  assert.deepEqual(simulatorsOf([twins[1]!, twins[2]!], twins, sims).map((s) => s.name), ["B", "C"]);
  const broken = [...single, image("26.4", { id: "ID-26.4-b", usable: false })];
  assert.deepEqual(simulatorsOf([broken[1]!], broken, sims).map((s) => s.name), ["B", "C"], "an unusable build runs nothing");
});

test("a runtime is orphaned when its last simulator is deleted", () => {
  const sims = [sim("A", "27.0"), sim("B", "26.4"), sim("C", "26.4")];
  const images = [image("27.0"), image("26.4")];
  assert.deepEqual(orphanedRuntimes(images, [sims[1]!], sims), [], "C still uses 26.4");
  assert.deepEqual(orphanedRuntimes(images, [sims[1]!, sims[2]!], sims).map((i) => i.id), ["ID-26.4"]);
  assert.deepEqual(orphanedRuntimes(images, [sim("D", "25.0")], [...sims, sim("D", "25.0")]), [], "no runtime on disk, nothing to offer");
});
