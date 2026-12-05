import { type RuntimeImage, runtimeId } from "./runtimes.ts";
import { type Simulator, matchesIos } from "./simulators.ts";

/** The iOS runtimes nobody needs: one that is unusable, or without a simulator that runs on it. */
export function unusedRuntimes(images: RuntimeImage[], usedRuntimes: Set<string>): RuntimeImage[] {
  return images.filter((image) => !image.usable || !usedRuntimes.has(image.identifier));
}

export function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

export const runtimeLabel = (image: RuntimeImage) => `iOS ${image.version} runtime, ${formatSize(image.sizeBytes)}${image.usable ? "" : ", unusable"}`;

const phraseList = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** "the iOS 26.4 runtime" or "the iOS 26.4 and 26.2 runtimes", every version once. */
export function runtimesPhrase(images: RuntimeImage[]): string {
  const versions = [...new Set(images.map((i) => i.version))];
  return `the iOS ${phraseList(versions)} runtime${versions.length === 1 ? "" : "s"}`;
}

export type RuntimeLookup = { images: RuntimeImage[] } | { error: string };

/**
 * The runtime images the user means with a version: 26.4 is every image of 26.4 (there can be more than one build),
 * 26 is fine as long as only one 26.x is on disk. More than one would be a guess, and this removes 8 GB.
 */
export function findRuntimes(images: RuntimeImage[], version: string): RuntimeLookup {
  const matches = images.filter((i) => matchesIos(i.version, version));
  const versions = [...new Set(matches.map((i) => i.version))];
  if (versions.length === 1) return { images: matches };
  if (versions.length > 1) {
    return { error: `There is more than one iOS ${version} runtime: ${versions.join(", ")}. Use the full version, like --remove-runtime ${versions[0]}, or --remove-runtime without a version to pick from a list.` };
  }
  const known = [...new Set(images.map((i) => `iOS ${i.version}`))].join(", ") || "none";
  return { error: `There is no iOS ${version} runtime. The runtimes on this machine: ${known}` };
}

/** The simulators that cannot run anymore when these images are removed: the ones on a runtime that has no usable image left. */
export function simulatorsOf(removed: RuntimeImage[], images: RuntimeImage[], simulators: Simulator[]): Simulator[] {
  const gone = new Set(removed.map((i) => i.id));
  const kept = new Set(images.filter((i) => i.usable && !gone.has(i.id)).map((i) => i.identifier));
  const affected = new Set(removed.map((i) => i.identifier));
  return simulators.filter((s) => affected.has(runtimeId(s.version)) && !kept.has(runtimeId(s.version)));
}

/** The runtime images that have no simulator anymore once these simulators are deleted. */
export function orphanedRuntimes(images: RuntimeImage[], deleted: Simulator[], simulators: Simulator[]): RuntimeImage[] {
  const gone = new Set(deleted.map((s) => s.udid));
  const stillUsed = new Set(simulators.filter((s) => !gone.has(s.udid)).map((s) => runtimeId(s.version)));
  const touched = new Set(deleted.map((s) => runtimeId(s.version)));
  return images.filter((i) => touched.has(i.identifier) && !stillUsed.has(i.identifier));
}
