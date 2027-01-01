# start-ios-simulator

Start an iOS simulator from your terminal. No iOS runtime or simulator yet? It sets them up for you.

```
npm install -g start-ios-simulator
start-ios-simulator
```

Requires Node.js 24.15 or newer and a Mac with [Xcode](https://apps.apple.com/app/xcode/id497799835), the iOS Simulator is a part of it.

## What can it do?

| Command | What it does |
| --- | --- |
| `start-ios-simulator` | Pick a simulator from the list, and start it |
| `start-ios-simulator "iPhone 17 Pro"` | Start a simulator by name (or by UDID) |
| `start-ios-simulator --running` | See which simulators are running, and show them or shut them down, see [below](#the-simulators-that-are-running) |
| `start-ios-simulator --stop` | Shut down the running simulators, or one by name |
| `start-ios-simulator --check` | See what is set up and what is missing, and which simulators exist |
| `start-ios-simulator --setup` | Install what is missing |
| `start-ios-simulator --create` | Create a simulator, pick the iOS version, device and name from a list |
| `start-ios-simulator --delete` | Delete simulators, see [below](#deleting-simulators) |
| `start-ios-simulator --prune` | Remove iOS runtimes no simulator uses, see [below](#freeing-disk-space) |
| `start-ios-simulator --remove-runtime` | Remove an iOS runtime and the simulators on it, see [below](#removing-an-ios-version) |

It waits until the simulator has booted, remembers the one you used last, and leaves the simulator running when the command ends. A simulator that is running already is not restarted.

### Where you see the simulator

When you pick a simulator from the list, you are asked where you want to see it. Your answer is the default the next time, so it is one enter.

```
? Which simulator do you want to start? iPhone 18 Pro iOS 27.0
? Where do you want to see it?
❯ In a window of its own
  In Device Hub (one window, next to your other devices)
  Nowhere (headless: it runs without a window, enough for Appium)
? Erase all content and settings first? (y/N)
```

With a name you are not asked, then `--window` says where:

| Option | Where |
| --- | --- |
| `--window own` | In a window of its own, one per simulator. This is the default |
| `--window hub` | In the window of Device Hub, selected in the list next to your other simulators and devices |
| `--window none` or `--headless` | Nowhere, the simulator runs without a window |

Device Hub came with Xcode 27 and replaced the Simulator app. On an older Xcode every simulator has a window of its own, so Device Hub is not offered there. A simulator that runs without a window can be shown later with `--running`.

### The simulators that are running

```
start-ios-simulator --running
```

Lists the simulators that are running, with their UDID. In a terminal you are then asked what to do: show them in a window of their own, show them in Device Hub, shut them down, or nothing. When more than one is running you select which ones, all of them are selected.

To shut simulators down without questions, for example in a script:

```
start-ios-simulator --stop Test_1_iOS_27_0
start-ios-simulator --stop --yes
```

`--stop` with a name (or UDID) shuts down that simulator, repeat it for more. Without a name it is about every running simulator: in a terminal you select which ones when there is more than one, with `--yes` or without a terminal all of them are shut down. `--dry-run` only shows what would be shut down.

### Pick the version, device and name from a list

```
start-ios-simulator --create
```

Without a name you are asked which iOS version (the installed ones, and the one of your Xcode), which device (every iPhone and iPad this iOS can run) and what the simulator is called: the suggested name, like `iPhone_18_Pro_iOS_27_0`, or your own. Then you can add another one.

### Several simulators with your own names

```
start-ios-simulator --create "Test_1_iOS_{ios}" --create "Test_2_iOS_{ios}" --device "iPhone 17 Pro" --yes
```

Each `--create` makes one simulator, and `{ios}` becomes the iOS version (`Test_1_iOS_27_0`). Use `--ios 26.4` for another version than the one of your Xcode. Simulators that already exist are left alone.

### Deleting simulators

```
start-ios-simulator --delete
```

Without a name you get a list of your simulators and select the ones to delete (space to select, enter to continue). With a name or UDID it goes straight to the question:

```
start-ios-simulator --delete Test_1_iOS_27_0 --delete Test_2_iOS_27_0
```

You are asked to confirm first, `--yes` skips the question and `--dry-run` only shows what would be deleted. A simulator that is running is shut down first. `--delete` cannot be combined with `--create` or a simulator to start.

When you delete the last simulator of an iOS runtime, you are asked whether to remove that runtime too (about 8 GB). With `--yes` it is only mentioned and the runtime stays, so a script that deletes simulators and then creates new ones does not have to download the runtime again.

### Freeing disk space

```
start-ios-simulator --prune
```

Every iOS runtime is about 8 GB. `--prune` lists the runtimes that no simulator uses, the unusable ones, and the simulators that cannot run anymore because their iOS is gone. Everything is selected, deselect what you want to keep. A runtime can be downloaded again later with `--setup`. Use `--dry-run` to only see them, and `--yes` to remove everything without asking.

### Removing an iOS version

```
start-ios-simulator --remove-runtime
```

`--prune` only removes what nobody uses. To remove an iOS version you still have simulators for, use `--remove-runtime`. Without a version you get a list of every iOS runtime on your Mac, with its size and the simulators on it. Nothing is selected, you select what goes. With a version it goes straight to the question:

```
start-ios-simulator --remove-runtime 26.4
```

The question names every simulator that is deleted with the runtime. The simulators are deleted first (a running one is shut down), and the runtime is only removed when all of them are gone. `26` works too, as long as there is only one iOS 26.x on your Mac. Is there a second build of the same iOS? Then removing one build keeps the simulators, they go on with the other.

`--yes` skips the question, `--dry-run` only shows what would be removed. Removing the iOS of your Xcode is allowed: the next start offers to download it again.

### When something is missing

When the Xcode licence, the iOS runtime or a simulator are missing, you see a plan of what is needed and you choose to do everything, pick steps, or nothing. It can:

- accept the Xcode licence and install its extra components (asks for your Mac password)
- select Xcode for the terminal when it is installed but the terminal uses something else
- download the iOS simulator runtime that belongs to your Xcode (about 8 GB)
- create a simulator, by default the newest iPhone Pro (`iPhone_18_Pro_iOS_27_0`)

Xcode itself only comes from the App Store, so that one you install yourself.

## Options

```
Start options
  --erase            Delete all content and settings of the simulator before starting
  --window <where>   Where you see the simulator: own (a window of its own, the default), hub (in Device Hub,
                     next to your other devices) or none (no window at all)
  --headless         The same as --window none, the simulator runs without a window
  --no-wait          Start the simulator and return, without waiting for it to boot
  --ios <version>    Only the simulators of this iOS version, like 26 or 27.0

Running simulators
  --running          Show which simulators are running. In a terminal you can then show them or shut them down
  --stop [name]      Shut down the simulator with this name (or UDID), repeat it for more.
                     Without a name you pick from the running simulators, with --yes all of them are shut down

Setup
  --setup            Show the setup plan, also when nothing is missing
  --no-setup         Never offer to install anything, only report what is missing
  --create [name]    Create a simulator with this name, repeat it for more. {ios} becomes the iOS version,
                     like --create "Test_iOS_{ios}" for Test_iOS_27_0.
                     Without a name you pick the version, the device and the name from a list
  --delete [name]    Delete the simulator with this name (or UDID), repeat it for more.
                     Without a name you pick the simulators to delete from a list
  --prune            Remove the iOS runtimes no simulator uses, and the simulators that cannot run anymore
  --remove-runtime [version]
                     Remove the iOS runtime of this version, like 26.4, and the simulators on it.
                     Without a version you pick the runtimes to remove from a list
  --device <device>  The iPhone or iPad for the simulators to create (default: the newest iPhone Pro)
  --dry-run          Show what the setup would do, without changing anything

Other
  --check            Only show what is set up and what is missing, exits with 1 when something is missing
  -y, --yes          Answer yes to every question (also needed to set up without a terminal)
  -h, --help         Show this help
  -v, --version      Show the version
```

Your last simulator and where you saw it are saved in `~/.config/start-ios-simulator/config.json`.

## Use it from code

```ts
import { inspect, namedTarget, setupIos } from "start-ios-simulator";

const state = await inspect();
const target = namedTarget(state, state.sdkVersion, ["Test_1_iOS_{ios}", "Test_2_iOS_{ios}"]);
await setupIos(state, target);
```

`inspect()` is asynchronous, like in start-android-emulator: it asks Xcode and simctl at the same time without blocking.

To build the plan yourself, for example with your own simulator names and an extra step of your own, use `planIos` and `runPlan`. `configure` does what `--yes` and `--dry-run` do for the CLI.

```ts
import { configure, inspect, namedTarget, planIos, runPlan, type Step } from "start-ios-simulator";

configure({ yes: false, dryRun: false });
const state = await inspect();
const target = namedTarget(state, state.sdkVersion, ["Workshop_1_iPhone_17_Pro_iOS_{ios}", "Workshop_2_iPhone_17_Pro_iOS_{ios}"], "iPhone 17 Pro");
const myStep: Step = { id: "demo-app", title: "Install the demo app", description: "The app used in the workshop", done: false, apply: async () => true };
await runPlan("This is what we need for the workshop:", [...planIos(state, target), myStep]);
```

- The device is the last argument. Without it the newest iPhone Pro that your iOS can run is used, here it is pinned to the iPhone 17 Pro.
- `state.sdkVersion` is `null` when Xcode is not installed. The `{ios}` in the names is then not filled in and the runtime step cannot name a version, so check for `null` before you rely on the names. The plan itself still tells the user that Xcode is missing.
- A step of your own can have an `action`, like `"install the demo app"`. When it is the only step that is missing, the question names it: "Install the demo app now?".

To start simulators yourself, for example for a smoke test, use `bootSimulator`, `waitForBoot` and `shutdownSimulator`. `waitForBoot` waits for the home screen, which `simctl bootstatus` alone does not.

```ts
import { bootSimulator, listSimulators, shutdownSimulator, waitForBoot } from "start-ios-simulator";

const simulator = listSimulators()!.find((s) => s.name === "Workshop_1_iPhone_17_Pro_iOS_27_0")!;
bootSimulator(simulator.udid);
await waitForBoot(simulator.udid);
// ... run your tests
shutdownSimulator(simulator.udid);
```

`main(argv)` runs the whole CLI and returns the exit code, for example `await main(["--create", "Test_1_iOS_{ios}", "--yes"])`.

Importing the module has no side effects, and it can be installed on every system. On a system other than macOS the functions find no Xcode, no runtimes and no simulators.

## Upgrading from 1.x

The module is now written in TypeScript and needs Node.js 24. It lists every iOS version, so a simulator is no longer shown as `iPhone 17 Pro 26.4` but as `iPhone 17 Pro (iOS 26.4)`. A simulator that runs already is no longer restarted, use `--erase` to start from scratch.

## Development

```
npm install
npm run build:watch   # build on every change
npm test              # or npm run test:watch
npm run typecheck
```

## Releasing

Releases are made by GitHub Actions ([release.yml](.github/workflows/release.yml)) and published to npm with trusted publishing, so no npm token is needed.

1. Merge your changes into `main` and make sure the tests are green.
2. On GitHub, go to Actions, Release, Run workflow. Choose `main`, the release type (`patch`, `minor` or `major`) and the npm tag (`latest`, or `next` for a test version).
3. The workflow runs the tests, bumps the version, publishes to npm with provenance, pushes the version commit and the `vX.Y.Z` tag, and creates the GitHub release with generated release notes. Only the owner of the repository can run it.

Give every pull request one of the `PR: …` labels (Breaking Change, New Feature, Bug Fix, Polish, Docs, Internal) to get it under the right heading in the release notes, see [.github/release.yml](.github/release.yml). `skip-changelog` leaves a pull request out.

One-time setup on npmjs.com: package settings, Trusted Publisher, GitHub Actions, repository `wswebcreation/start-ios-simulator`, workflow `release.yml`, with "Allow npm publish" ticked.

## License

MIT
