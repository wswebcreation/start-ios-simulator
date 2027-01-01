import { checkbox, confirm, input, select } from "@inquirer/prompts";
import { readFileSync } from "node:fs";
import { HELP, UsageError, hasStartOptions, parseOptions, type Options, type Window } from "./args.ts";
import { printAbout, printBanner } from "./banner.ts";
import { readConfig, writeConfig } from "./config.ts";
import { type Inspection, inspect } from "./ios/inspect.ts";
import { findRuntimes, formatSize, orphanedRuntimes, runtimeLabel, runtimesPhrase, simulatorsOf, unusedRuntimes } from "./ios/maintain.ts";
import { type RuntimeImage, compareVersions, deleteRuntime, keptDownload, listRuntimeImages, runtimeId } from "./ios/runtimes.ts";
import { askedTarget, defaultTarget, namedTarget, planIos } from "./ios/setup.ts";
import { type Simulator, bootSimulator, deleteSimulator, deleteUnavailableSimulators, eraseSimulator, findSimulator, hasDeviceHub, label, matchesIos, openSimulatorApp, shutdownSimulator, simulatorUsage, waitForBoot } from "./ios/simulators.ts";
import { blocking, runPlan, showPlan, type Step } from "./plan.ts";
import { askNewSimulators, type NewSimulator } from "./wizard.ts";
import { IS_MAC, type RunResult } from "./shell.ts";
import { bold, cyan, dim, fail, info, ok, settings, startSpinner, warn } from "./ui.ts";

/** Everything the flow reaches out to, so a test can replace the parts it does not want to run for real. */
export const realDeps = {
  printBanner,
  printAbout,
  inspect,
  planIos,
  runPlan,
  startSpinner,
  bootSimulator,
  shutdownSimulator,
  eraseSimulator,
  deleteSimulator,
  deleteUnavailableSimulators,
  listRuntimeImages,
  simulatorUsage,
  deleteRuntime,
  openSimulatorApp,
  waitForBoot,
  readConfig,
  writeConfig,
  select: select as (options: unknown) => Promise<string>,
  checkbox: checkbox as (options: unknown) => Promise<string[]>,
  confirm: confirm as (options: unknown) => Promise<boolean>,
  input: input as (options: unknown) => Promise<string>,
  interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  isMac: IS_MAC,
};
export type Deps = typeof realDeps;

export const EXIT = { ok: 0, failed: 1, usage: 2, cancelled: 130 } as const;

const packageVersion = (): string => {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "";
  }
};

/** The whole command. Returns the exit code, nothing in here exits the process. */
export async function main(argv: string[], overrides: Partial<Deps> = {}): Promise<number> {
  const deps: Deps = { ...realDeps, ...overrides };
  try {
    const opts = parseOptions(argv);
    if (opts.version) return print(packageVersion());
    if (opts.help) {
      deps.printBanner(packageVersion());
      return print(HELP);
    }
    if (!deps.isMac) {
      fail("start-ios-simulator only works on macOS, because the iOS Simulator is a part of Xcode.");
      return EXIT.failed;
    }

    settings.yes = opts.yes;
    settings.dryRun = opts.dryRun;
    return await run(opts, deps);
  } catch (e) {
    if (e instanceof UsageError) {
      fail(e.message);
      return EXIT.usage;
    }
    if ((e as Error).name === "ExitPromptError") {
      console.log("\nCancelled.");
      return EXIT.cancelled;
    }
    throw e;
  }
}

const print = (text: string) => {
  console.log(text.trimEnd());
  return EXIT.ok;
};

async function run(opts: Options, deps: Deps): Promise<number> {
  deps.printBanner(packageVersion());
  deps.printAbout();

  let state = await busy(deps, lookingText(opts), deps.inspect);
  if (opts.running) return running(opts, state, deps);
  if (opts.stop.length > 0) return stop(opts, state, deps);
  if (opts.delete.length > 0) return deleteSimulators(opts, state, deps);
  if (opts.prune) return prune(opts, state, deps);
  if (opts.removeRuntime.length > 0) return removeRuntimes(opts, state, deps);
  let asked: NewSimulator[] | null = null;
  if (opts.create[0] === "") ({ opts, asked } = await askForSimulators(opts, state, deps));

  const wantsPlan = opts.setup === true || opts.create.length > 0 || opts.dryRun;
  const canStart = state.simulators.length > 0;

  if (wantsPlan || opts.check || !canStart) {
    const version = chooseVersion(opts, state);
    const target = asked ? askedTarget(version, asked) : opts.create.length > 0 ? namedTarget(state, version, opts.create, opts.device) : defaultTarget(state, version, opts.device);
    const steps = deps.planIos(state, target);

    if (opts.check) return check(state, steps);

    if (wantsPlan || blocking(steps).length > 0) {
      const finished = await setup(opts, steps, deps, wantsPlan);
      if (finished !== null) return finished;
      state = await busy(deps, "Checking your setup again...", deps.inspect);
    }
  } else {
    ok(`Xcode ${dim(state.xcode?.version ?? "")}`.trimEnd());
    ok(`${state.simulators.length} simulator${state.simulators.length === 1 ? "" : "s"} found`);
  }

  return start(opts, state, deps);
}

/** The iOS version for the simulator we might create: --ios, or the one that belongs to the installed Xcode. Null when we cannot tell. */
function chooseVersion(opts: Options, state: Inspection): string | null {
  if (opts.ios?.includes(".")) return opts.ios;
  const versions = state.runtimes.map((r) => r.version);
  if (opts.ios) {
    // --ios 27: the newest 27.x that is installed, or 27.0
    return versions.filter((v) => matchesIos(v, opts.ios!)).sort(compareVersions).at(-1) ?? `${opts.ios}.0`;
  }
  return state.sdkVersion ?? versions[0] ?? null;
}

function check(state: Inspection, steps: Step[]): number {
  showPlan("This is what we found:", steps);
  if (state.simulators.length > 0) {
    console.log("\nSimulators:");
    for (const sim of state.simulators) info(`- ${label(sim)}${sim.booted ? " (running)" : ""}`);
  }
  const missing = blocking(steps);
  console.log(missing.length > 0 ? "\nSomething is missing. Run start-ios-simulator --setup to fix it." : "\nEverything is set up.");
  return missing.length > 0 ? EXIT.failed : EXIT.ok;
}

/** Offer (or, with --setup, run) the setup. Returns an exit code when we are done, null when we can go on to start a simulator. */
async function setup(opts: Options, steps: Step[], deps: Deps, forced: boolean): Promise<number | null> {
  const canAsk = opts.setup !== false && (deps.interactive || opts.yes);
  if (!canAsk) {
    showPlan("Something is missing before a simulator can be started:", steps);
    console.log(opts.setup === false ? "\nSetup is switched off (--no-setup)." : "\nThere is no terminal to ask in. Run start-ios-simulator --setup, or add --yes to set up without asking.");
    return EXIT.failed;
  }

  const result = await deps.runPlan(forced ? "This is what we need:" : "Something is missing before a simulator can be started:", steps);
  if (result.declined) return EXIT.ok;
  if (!result.ok) return EXIT.failed;
  if (opts.dryRun) return EXIT.ok;
  if (forced) {
    console.log(`\nStart a simulator with: ${bold("npx start-ios-simulator")}`);
    return EXIT.ok;
  }
  return null;
}

async function start(opts: Options, state: Inspection, deps: Deps): Promise<number> {
  const config = deps.readConfig();
  const sim = await pickSimulator(opts, state.simulators, config.lastSimulator, deps);
  if (sim === null) return EXIT.failed;

  // Asking is for people who type no options and no name, anyone else knows what they want
  const ask = deps.interactive && !opts.yes && !opts.simulator && !hasStartOptions(opts);
  const hub = hasDeviceHub(state.xcode?.version);
  const chosen = ask ? await askOptions(deps, hub, config.window) : null;
  const erase = opts.erase || (chosen?.erase ?? false);
  let where: Window = opts.window ?? chosen?.window ?? "own";
  if (where === "hub" && !hub) {
    info("Device Hub comes with Xcode 27, on this Xcode the simulator opens in a window of its own.");
    where = "own";
  }

  // What was answered is the default answer the next time, an option on the command line is for this run only
  deps.writeConfig({ lastSimulator: sim.udid, ...(chosen ? { window: chosen.window } : {}) });

  const name = label(sim);
  if (sim.booted && !erase) {
    ok(`${name} is already running`);
    show(sim, where, deps);
    return EXIT.ok;
  }

  try {
    if (sim.booted) {
      info(`${name} is running, it is shut down first to erase it.`);
      assertOk(deps.shutdownSimulator(sim.udid), `Shutting down ${name} failed`);
    }
    if (erase) {
      assertOk(deps.eraseSimulator(sim.udid), `Erasing ${name} failed`);
      ok(`${name} is erased`);
    }

    console.log(cyan(`Booting ${name}...`));
    const boot = deps.bootSimulator(sim.udid);
    if (!boot.ok) throw new Error(`Booting ${name} failed: ${boot.output}`);
    // The window opens right away, so you see the simulator come up
    show(sim, where, deps);
    if (!opts.wait) {
      info("Started, it is still booting.");
      return EXIT.ok;
    }

    const stopSpinner = deps.startSpinner("Waiting for the simulator to boot...");
    try {
      await deps.waitForBoot(sim.udid);
    } finally {
      // The line of the spinner must be gone before anything else is printed
      stopSpinner();
    }
    ok(`${name} is ready ${dim(`(UDID: ${sim.udid})`)}`);
    return EXIT.ok;
  } catch (e) {
    fail((e as Error).message);
    return EXIT.failed;
  }
}

/** Open the app that shows the simulator, unless it runs without a window. Not being able to is no reason to stop, the simulator runs. */
function show(sim: Simulator, where: Window, deps: Deps): void {
  if (where === "none") return;
  if (!deps.openSimulatorApp(sim.udid, where)) warn("Could not open the Simulator app (or Device Hub). The simulator is running, open it yourself.");
}

function assertOk(result: { output: string; exitCode: number }, message: string): void {
  if (result.exitCode !== 0) throw new Error(`${message}: ${result.output}`);
}

/** The simulator to start: the one that was named, the only one there is, or a pick from the list. Null after an error is shown. */
async function pickSimulator(opts: Options, all: Simulator[], last: string | undefined, deps: Deps): Promise<Simulator | null> {
  if (opts.simulator) {
    const found = findSimulator(all, opts.simulator, opts.ios);
    if ("error" in found) {
      fail(found.error);
      return null;
    }
    return found.simulator;
  }

  const sims = opts.ios ? all.filter((s) => matchesIos(s.version, opts.ios!)) : all;
  if (sims.length === 0) {
    fail(all.length === 0 ? "No simulators found. Run start-ios-simulator --setup to create one." : `There are no simulators for iOS ${opts.ios}. The simulators on this machine: ${all.map(label).join(", ")}`);
    return null;
  }
  if (sims.length === 1) {
    info(`Using the only simulator: ${label(sims[0]!)}`);
    return sims[0]!;
  }
  if (!deps.interactive) {
    fail(`There is no terminal to pick a simulator in. Give its name: start-ios-simulator <simulator>\nThe simulators on this machine: ${sims.map(label).join(", ")}`);
    return null;
  }

  const udid = await deps.select({
    message: "Which simulator do you want to start?",
    choices: sims.map((s) => ({ value: s.udid, name: choiceName(s, s.udid === last) })),
    default: sims.some((s) => s.udid === last) ? last : sims[0]!.udid,
  });
  return sims.find((s) => s.udid === udid) ?? null;
}

const choiceName = (sim: Simulator, last: boolean, state = true) => `${sim.name} ${dim(`iOS ${sim.version}`)}${state && sim.booted ? ` ${dim("(running)")}` : ""}${last ? ` ${dim("(last used)")}` : ""}`;

/** The places a simulator can be shown, as the choices of a question. Device Hub is only offered when this Xcode has it. */
const windowChoices = (hub: boolean): { value: Window; name: string }[] => [
  { value: "own", name: "In a window of its own" },
  ...(hub ? [{ value: "hub" as const, name: `In Device Hub ${dim("(one window, next to your other devices)")}` }] : []),
  { value: "none", name: `Nowhere ${dim("(headless: it runs without a window, enough for Appium)")}` },
];

/** Two questions where enter is the usual answer: where the simulator is shown (like the last time) and whether it starts empty. */
async function askOptions(deps: Deps, hub: boolean, last: Window | undefined): Promise<{ window: Window; erase: boolean }> {
  const choices = windowChoices(hub);
  const window = (await deps.select({
    message: "Where do you want to see it?",
    choices,
    default: choices.some((c) => c.value === last) ? last : "own",
  })) as Window;
  const erase = await deps.confirm({ message: "Erase all content and settings first?", default: false });
  return { window, erase };
}

/** --running: which simulators run. In a terminal you can then show them (again) or shut them down. */
async function running(opts: Options, state: Inspection, deps: Deps): Promise<number> {
  const sims = state.simulators.filter((s) => s.booted);
  if (sims.length === 0) {
    console.log("No simulator is running.");
    return EXIT.ok;
  }
  const many = sims.length > 1;
  ok(many ? `${sims.length} simulators are running` : "1 simulator is running");
  for (const sim of sims) info(`- ${label(sim)} (UDID: ${sim.udid})`);
  if (!deps.interactive || opts.yes || opts.check || opts.dryRun) return EXIT.ok;

  const hub = hasDeviceHub(state.xcode?.version);
  const action = await deps.select({
    message: many ? "What do you want to do with them?" : "What do you want to do with it?",
    choices: [
      { value: "own", name: many ? "Show them, each in a window of its own" : "Show it in a window of its own" },
      ...(hub ? [{ value: "hub", name: `Show ${many ? "them" : "it"} in Device Hub ${dim("(one window, next to your other devices)")}` }] : []),
      { value: "stop", name: many ? "Shut them down" : "Shut it down" },
      { value: "nothing", name: "Nothing" },
    ],
    default: "own",
  });
  if (action === "nothing") return EXIT.ok;

  let picked = sims;
  if (many) {
    const udids = await deps.checkbox({
      message: `Which simulators do you want to ${action === "stop" ? "shut down" : "show"}? (space to select, enter to continue)`,
      choices: sims.map((s) => ({ value: s.udid, name: choiceName(s, false, false), checked: true })),
    });
    picked = sims.filter((s) => udids.includes(s.udid));
    if (picked.length === 0) {
      console.log("Nothing done.");
      return EXIT.ok;
    }
  }

  if (action === "stop") return shutDown(picked, deps);
  let shown = true;
  for (const sim of picked) {
    if (deps.openSimulatorApp(sim.udid, action as "own" | "hub")) {
      ok(`${label(sim)} is shown ${action === "hub" ? "in Device Hub" : "in a window of its own"}`);
    } else {
      fail(`Could not open ${action === "hub" ? "Device Hub" : "the Simulator app (or Device Hub)"} for ${label(sim)}`);
      shown = false;
    }
  }
  return shown ? EXIT.ok : EXIT.failed;
}

/** --stop: shut down the named simulators, or without a name the ones that run. Only in a terminal with more than one running there is something to ask. */
async function stop(opts: Options, state: Inspection, deps: Deps): Promise<number> {
  const booted = state.simulators.filter((s) => s.booted);
  let sims: Simulator[] = [];
  if (opts.stop[0] === "") {
    if (booted.length === 0) {
      console.log("No simulator is running.");
      return EXIT.ok;
    }
    sims = booted;
    if (booted.length > 1 && deps.interactive && !opts.yes && !opts.dryRun && !opts.check) {
      const udids = await deps.checkbox({
        message: "Which simulators do you want to shut down? (space to select, enter to continue)",
        choices: booted.map((s) => ({ value: s.udid, name: choiceName(s, false, false), checked: true })),
      });
      sims = booted.filter((s) => udids.includes(s.udid));
      if (sims.length === 0) {
        console.log("Nothing shut down.");
        return EXIT.ok;
      }
    }
  } else {
    const found = new Map<string, Simulator>();
    for (const name of opts.stop) {
      const lookup = findSimulator(state.simulators, name, opts.ios);
      if ("error" in lookup) {
        fail(lookup.error);
        return EXIT.failed;
      }
      found.set(lookup.simulator.udid, lookup.simulator);
    }
    for (const sim of found.values()) {
      if (sim.booted) sims.push(sim);
      else info(`${label(sim)} is not running`);
    }
  }

  if (opts.check || opts.dryRun) {
    for (const sim of sims) info(`would shut down ${label(sim)}`);
    return EXIT.ok;
  }
  return shutDown(sims, deps);
}

/** Shut these simulators down, and say how it went. */
function shutDown(sims: Simulator[], deps: Deps): number {
  let exit: number = EXIT.ok;
  for (const sim of sims) {
    const { output, exitCode } = deps.shutdownSimulator(sim.udid);
    if (exitCode === 0) {
      ok(`${label(sim)} is shut down`);
    } else {
      fail(`Shutting down ${label(sim)} failed`);
      info(output);
      exit = EXIT.failed;
    }
  }
  return exit;
}

/** Show a spinner with what we are doing while we wait for something, and take it away when it is done. */
async function busy<T>(deps: Deps, text: string, work: () => Promise<T>): Promise<T> {
  const stop = deps.startSpinner(text);
  try {
    return await work();
  } finally {
    stop();
  }
}

/** What we say while we look at the machine, depending on what was asked. */
const lookingText = (opts: Options) =>
  opts.delete.length > 0 || opts.running || opts.stop.length > 0 ? "Looking up your simulators..." : opts.prune || opts.removeRuntime.length > 0 ? "Checking your iOS runtimes..." : opts.check ? "Checking what is set up..." : "Checking your setup...";

/** A bare --create: ask for the version once and the device and name of each simulator, and go on as if the version was given on the command line. */
async function askForSimulators(opts: Options, state: Inspection, deps: Deps): Promise<{ opts: Options; asked: NewSimulator[] }> {
  if (!deps.interactive) throw new UsageError("--create without a name asks questions, and there is no terminal to ask in. Give a name: --create <name>");
  let answers;
  try {
    answers = await askNewSimulators(state.runtimes, state.sdkVersion, state.deviceTypes, state.simulators.map((s) => s.name), opts, deps);
  } catch (e) {
    if ((e as Error).name === "ExitPromptError") throw e;
    throw new UsageError((e as Error).message);
  }
  return { opts: { ...opts, ios: answers.version, create: answers.simulators.map((s) => s.name) }, asked: answers.simulators };
}

/** --delete: remove the named simulators. Asks first, unless --yes or there is no terminal to ask in. A simulator that runs is shut down first. */
async function deleteSimulators(opts: Options, state: Inspection, deps: Deps): Promise<number> {
  let names = opts.delete;
  if (names[0] === "") {
    if (!deps.interactive) throw new UsageError("--delete without a name asks which simulators, and there is no terminal to ask in. Give the names: --delete <name>");
    if (state.simulators.length === 0) {
      fail("There are no simulators to delete.");
      return EXIT.failed;
    }
    const picked = await deps.checkbox({
      message: "Which simulators do you want to delete? (space to select, enter to continue)",
      choices: state.simulators.map((s) => ({ value: s.udid, name: choiceName(s, false) })),
    });
    if (picked.length === 0) {
      console.log("Nothing deleted.");
      return EXIT.ok;
    }
    names = picked;
  }

  const found = new Map<string, Simulator>();
  for (const name of names) {
    const lookup = findSimulator(state.simulators, name, opts.ios);
    if ("error" in lookup) {
      fail(lookup.error);
      return EXIT.failed;
    }
    found.set(lookup.simulator.udid, lookup.simulator);
  }
  const sims = [...found.values()];
  const list = sims.map(label).join(", ");

  if (opts.check || opts.dryRun) {
    for (const sim of sims) info(`${opts.check ? "Would delete" : "would delete"} ${label(sim)}`);
    return EXIT.ok;
  }
  if (deps.interactive && !opts.yes) {
    const running = sims.filter((s) => s.booted).length;
    const sure = await deps.confirm({ message: `Delete ${list}? This removes the simulator and all its data.${running ? " A simulator that runs is shut down first." : ""}`, default: false });
    if (!sure) {
      console.log("Nothing deleted.");
      return EXIT.ok;
    }
  }

  const failed = deleteAll(sims, deps);
  const deleted = sims.filter((s) => !failed.includes(s));
  const orphaned = deleted.length > 0 && state.xcode ? orphanedRuntimes(deps.listRuntimeImages() ?? [], deleted, state.simulators) : [];
  const removed = orphaned.length > 0 ? await offerRuntimes(orphaned, opts, deps) : true;
  return failed.length === 0 && removed ? EXIT.ok : EXIT.failed;
}

/** Shut down and delete these simulators, and say how it went. Returns the ones that could not be deleted. */
function deleteAll(sims: Simulator[], deps: Deps): Simulator[] {
  const failed: Simulator[] = [];
  for (const sim of sims) {
    if (sim.booted) deps.shutdownSimulator(sim.udid);
    const { output, exitCode } = deps.deleteSimulator(sim.udid);
    if (exitCode === 0) {
      ok(`Deleted ${label(sim)}`);
    } else {
      fail(`Deleting ${label(sim)} failed`);
      info(output);
      failed.push(sim);
    }
  }
  // The last simulator is gone: then it is no longer the one to pick by default
  const last = deps.readConfig().lastSimulator;
  if (last && sims.some((s) => s.udid === last && !failed.includes(s))) deps.writeConfig({ lastSimulator: undefined });
  return failed;
}

/**
 * After --delete: runtimes that lost their last simulator are about 8 GB each, so we offer to remove them too.
 * Not with --yes: a script that deletes simulators often creates new ones on the same runtime next, that should not cost a download.
 */
async function offerRuntimes(images: RuntimeImage[], opts: Options, deps: Deps): Promise<boolean> {
  const bytes = images.reduce((total, i) => total + i.sizeBytes, 0);
  const what = runtimesPhrase(images);
  const has = images.length === 1 ? "has" : "have";
  if (!deps.interactive || opts.yes) {
    info(`${capitalize(what)} (${formatSize(bytes)}) ${has} no simulators anymore. Remove ${images.length === 1 ? "it" : "them"} with start-ios-simulator --prune.`);
    return true;
  }
  const sure = await deps.confirm({ message: `${capitalize(what)} (${formatSize(bytes)}) ${has} no simulators anymore. Remove ${images.length === 1 ? "it" : "them"} too? A runtime can be downloaded again later.`, default: false });
  if (!sure) return true;

  const results = [];
  for (const image of images) results.push(reportRemoval(runtimeLabel(image), await busy(deps, `Removing ${runtimeLabel(image)}...`, () => deps.deleteRuntime(image.id))));
  if (results.includes("restart")) restartHint();
  return !results.includes("failed");
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Say how removing a runtime (or something else) went: removed, removed once the Mac restarts, or failed. */
function reportRemoval(name: string, result: RunResult): "removed" | "restart" | "failed" {
  if (result.exitCode === 0) {
    ok(`Removed ${name}`);
    return "removed";
  }
  if (keptDownload(result.output)) {
    ok(`Removed ${name}, macOS frees the disk space after a restart`);
    return "restart";
  }
  fail(`Removing ${name} failed`);
  info(result.output);
  return "failed";
}

const restartHint = () => info("Restart your Mac to finish. Is a runtime back after the restart? Then run start-ios-simulator --prune once more.");

/** --prune: remove the iOS runtimes that no simulator runs on (about 8 GB each), and the simulators that lost their runtime. */
async function prune(opts: Options, state: Inspection, deps: Deps): Promise<number> {
  const images = state.xcode ? deps.listRuntimeImages() : null;
  const usage = state.xcode ? deps.simulatorUsage() : null;
  if (!images || !usage) {
    fail("Could not read the iOS runtimes. Is Xcode installed? Run start-ios-simulator --check.");
    return EXIT.failed;
  }

  const runtimes = unusedRuntimes(images, usage.usedRuntimes);
  const items = [
    ...runtimes.map((r) => ({ value: `runtime:${r.id}`, name: runtimeLabel(r), bytes: r.sizeBytes })),
    ...(usage.unavailable > 0 ? [{ value: "unavailable", name: `${usage.unavailable} simulator${usage.unavailable === 1 ? "" : "s"} that cannot run anymore, their iOS is gone`, bytes: 0 }] : []),
  ];
  if (items.length === 0) {
    ok("Nothing to remove, every iOS runtime has a simulator");
    return EXIT.ok;
  }

  // Everything nobody needs is selected, you deselect what you want to keep
  let chosen = items.map((i) => i.value);
  if (!opts.yes && !opts.dryRun) {
    if (!deps.interactive) throw new UsageError("--prune asks what to remove, and there is no terminal to ask in. Add --yes to remove everything that is unused, or --dry-run to see it.");
    chosen = await deps.checkbox({
      message: "Nobody uses these. Which do you want to remove? (space to select, enter to continue)",
      choices: items.map((i) => ({ value: i.value, name: i.name, checked: true })),
    });
  }
  const picked = items.filter((i) => chosen.includes(i.value));
  if (picked.length === 0) {
    console.log("Nothing removed.");
    return EXIT.ok;
  }

  if (opts.dryRun || opts.check) {
    for (const item of picked) info(`would remove ${item.name}`);
    return EXIT.ok;
  }
  const freed = picked.reduce((total, i) => total + i.bytes, 0);
  if (deps.interactive && !opts.yes) {
    const sure = await deps.confirm({ message: `Remove ${picked.length} item${picked.length === 1 ? "" : "s"}${freed ? ` (${formatSize(freed)})` : ""}? A runtime can be downloaded again later.`, default: false });
    if (!sure) {
      console.log("Nothing removed.");
      return EXIT.ok;
    }
  }

  const results = [];
  for (const item of picked) {
    const result = await busy(deps, `Removing ${item.name}...`, () => (item.value === "unavailable" ? deps.deleteUnavailableSimulators() : deps.deleteRuntime(item.value.slice("runtime:".length))));
    results.push(reportRemoval(item.name, result));
  }
  if (results.includes("restart")) restartHint();
  return results.includes("failed") ? EXIT.failed : EXIT.ok;
}

/**
 * --remove-runtime: remove iOS runtimes, also the ones in use, and the simulators that cannot run without them.
 * The simulators go first: a runtime is only removed when all its simulators are deleted, so nothing is left half done.
 */
async function removeRuntimes(opts: Options, state: Inspection, deps: Deps): Promise<number> {
  const images = state.xcode ? deps.listRuntimeImages() : null;
  if (!images) {
    fail("Could not read the iOS runtimes. Is Xcode installed? Run start-ios-simulator --check.");
    return EXIT.failed;
  }
  if (images.length === 0) {
    fail("There are no iOS runtimes to remove.");
    return EXIT.failed;
  }

  const picked = new Map<string, RuntimeImage>();
  if (opts.removeRuntime[0] === "") {
    if (!deps.interactive) throw new UsageError("--remove-runtime without a version asks which runtimes, and there is no terminal to ask in. Give the version: --remove-runtime <version>");
    // Nothing is selected: everything in this list is in use or could be, you pick what goes
    const ids = await deps.checkbox({
      message: "Which iOS runtimes do you want to remove? Their simulators are deleted too. (space to select, enter to continue)",
      choices: images.map((image) => ({ value: image.id, name: runtimeChoice(image, images, state) })),
    });
    for (const image of images.filter((i) => ids.includes(i.id))) picked.set(image.id, image);
    if (picked.size === 0) {
      console.log("Nothing removed.");
      return EXIT.ok;
    }
  } else {
    for (const version of opts.removeRuntime) {
      const found = findRuntimes(images, version);
      if ("error" in found) {
        fail(found.error);
        return EXIT.failed;
      }
      for (const image of found.images) picked.set(image.id, image);
    }
  }

  const runtimes = [...picked.values()];
  const sims = simulatorsOf(runtimes, images, state.simulators);
  const sdk = state.sdkVersion;
  const xcodeOwnGone = sdk !== null && runtimes.some((r) => r.version === sdk) && !images.some((i) => i.usable && i.version === sdk && !picked.has(i.id));

  if (opts.check || opts.dryRun) {
    for (const r of runtimes) info(`would remove ${runtimeLabel(r)}`);
    for (const sim of sims) info(`would delete ${label(sim)}`);
    return EXIT.ok;
  }
  if (deps.interactive && !opts.yes) {
    const bytes = runtimes.reduce((total, r) => total + r.sizeBytes, 0);
    const running = sims.some((s) => s.booted);
    const message = [
      `Remove ${runtimesPhrase(runtimes)} (${formatSize(bytes)})${sims.length ? ` and ${sims.length === 1 ? "the simulator" : `the ${sims.length} simulators`} on ${runtimes.length === 1 ? "it" : "them"}: ${sims.map(label).join(", ")}` : ""}?`,
      sims.length ? "This removes the simulators and all their data." : "",
      running ? "A simulator that runs is shut down first." : "",
      xcodeOwnGone ? `iOS ${sdk} is the iOS of your Xcode, the next start offers to download it again.` : "A runtime can be downloaded again later with --setup.",
    ];
    const sure = await deps.confirm({ message: message.filter(Boolean).join(" "), default: false });
    if (!sure) {
      console.log("Nothing removed.");
      return EXIT.ok;
    }
  }

  const failedSims = deleteAll(sims, deps);
  const blocked = new Set(failedSims.map((s) => runtimeId(s.version)));
  const results = [];
  for (const r of runtimes) {
    if (blocked.has(r.identifier)) {
      fail(`Kept the ${runtimeLabel(r)}, not all its simulators could be deleted`);
      results.push("failed");
      continue;
    }
    results.push(reportRemoval(runtimeLabel(r), await busy(deps, `Removing ${runtimeLabel(r)}...`, () => deps.deleteRuntime(r.id))));
  }
  if (results.includes("restart")) restartHint();
  return failedSims.length === 0 && !results.includes("failed") ? EXIT.ok : EXIT.failed;
}

/** A runtime in the --remove-runtime list: its version and size, the build when there is more than one of the version, and what goes with it. */
function runtimeChoice(image: RuntimeImage, images: RuntimeImage[], state: Inspection): string {
  const sims = simulatorsOf([image], images, state.simulators);
  const twin = images.some((i) => i.id !== image.id && i.version === image.version);
  const notes = [
    twin ? `build ${image.build}` : "",
    image.version === state.sdkVersion ? "the iOS of your Xcode" : "",
    sims.length === 0 ? "no simulators" : `${sims.length} simulator${sims.length === 1 ? "" : "s"}: ${sims.map((s) => s.name).join(", ")}`,
  ].filter(Boolean);
  return `${runtimeLabel(image)} ${dim(`(${notes.join(", ")})`)}`;
}
