/**
 * Drive world pf from the command line, through the debug browser's CDP port: launch it, join it as the
 * Gamemaster, evaluate code in it, take a screenshot, rebuild the packs under it.
 *
 * This is the driver where the Claude-in-Chrome extension cannot reach: a Claude Code cloud session
 * (Docs/agents/cloud.md), or any run with no window in focus. Start the browser first with
 * `npm run live -- --headless` (or `--devtools`), and Foundry with `pf-up` in the cloud.
 *
 *   node build/world.mjs status
 *   node build/world.mjs launch [world]        # setup -> world, by POST; waits until it is running
 *   node build/world.mjs join [user]           # the browser joins as that user (Gamemaster), waits for game.ready
 *   node build/world.mjs up [world]            # launch, then join
 *   node build/world.mjs eval "<code>"         # or code on stdin; `return` and `await` work
 *   node build/world.mjs confirm [seconds]     # wait for a cast's "Confirm targets" and answer it
 *   node build/world.mjs shot <file.png>
 *   node build/world.mjs shutdown              # world -> setup, which unlocks the packs
 *   node build/world.mjs rebuild [world]       # shutdown, npm run build, launch, join
 *   node build/world.mjs close                 # stop the debug browser (pf-down leaves it running)
 *
 * The world's Gamemaster has no password on the PC or in the cloud. Where it has one, put it in the file
 * PF_GM_PASSWORD_FILE names (default ~/.foundry-gm-password); it is read and never printed.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join as joinPath } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { Page } from "./lib/cdp.mjs";

const FOUNDRY = process.env.FOUNDRY_URL ?? "http://localhost:30000";
const CDP = process.env.PF_CDP ?? "http://127.0.0.1:9222";
const DEFAULT_WORLD = process.env.PF_WORLD ?? "pf";
const GM_PASSWORD_FILE = process.env.PF_GM_PASSWORD_FILE ?? joinPath(homedir(), ".foundry-gm-password");
const ANY_FOUNDRY_PAGE = /:30000\b|localhost|127\.0\.0\.1/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The world Foundry is running, "" at setup, or null when nothing answers. */
async function activeWorld() {
    try {
        const status = await (await fetch(`${FOUNDRY}/api/status`)).json();
        return status.world ?? "";
    } catch {
        return null;
    }
}

/** Poll `test` until it answers truthy or `seconds` pass; a throw counts as not yet. */
async function until(label, seconds, test) {
    for (let i = 0; i < seconds * 2; i++) {
        try {
            const value = await test();
            if (value) return value;
        } catch { /* navigating, or not up yet */ }
        await sleep(500);
    }
    throw new Error(`${label}: gave up after ${seconds} s`);
}

async function page(match = ANY_FOUNDRY_PAGE) {
    return Page.connect({ cdp: CDP, match });
}

async function launch(world = DEFAULT_WORLD) {
    const active = await activeWorld();
    if (active === null) throw new Error(`Foundry does not answer at ${FOUNDRY}; in the cloud run pf-up`);
    if (active === world) return `"${world}" is already running`;
    if (active) throw new Error(`"${active}" is running; shut it down first (node build/world.mjs shutdown)`);
    // The key is `world`, not `id` (live-verification.md §3). Without an admin password, setup takes it bare.
    const response = await fetch(`${FOUNDRY}/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "launchWorld", world }),
    });
    if (!response.ok) {
        throw new Error(`POST /setup answered ${response.status}; if it is 403, setup has an admin password`);
    }
    await until(`launching "${world}"`, 300, async () => (await activeWorld()) === world);
    return `launched "${world}"`;
}

async function join(user = "Gamemaster") {
    // Foundry launches a world without a licence and even serves /join, but its socket never connects, so
    // the user list never arrives. The root still says where the server stands.
    const root = await fetch(`${FOUNDRY}/`, { redirect: "manual" }).catch(() => null);
    if (root?.headers.get("location")?.endsWith("/license")) {
        throw new Error("the licence is not active; in the cloud pf-up activates it from foundry_license");
    }
    const tab = await page();
    try {
        await tab.send("Page.navigate", { url: `${FOUNDRY}/join` });
        // Foundry launches a world without a licence, but sends every page to /license until one is active.
        const landed = await until("loading /join", 60, () => tab.eval(
            `document.readyState === "complete" && location.pathname`));
        if (landed === "/license") throw new Error("the licence is not active; in the cloud pf-up activates it from foundry_license");
        if (landed !== "/join") throw new Error(`/join sent the browser to ${landed}`);
        // The user list is rendered after load (foundry-traps.md, "Launch and join").
        const users = await until("the /join page", 120, () => tab.eval(`(() => {
            const options = [...document.querySelectorAll('select[name="userid"] option')].filter((o) => o.value);
            return options.length ? options.map((o) => ({ id: o.value, name: o.textContent.trim() })) : null;
        })()`));
        const chosen = users.find((u) => u.name === user) ?? users.find((u) => /gamemaster|^gm$/i.test(u.name));
        if (!chosen) throw new Error(`no user "${user}" on /join (users: ${users.map((u) => u.name).join(", ")})`);
        const password = existsSync(GM_PASSWORD_FILE) ? readFileSync(GM_PASSWORD_FILE, "utf8").trim() : "";
        const answer = await tab.eval(`fetch("/join", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "join", userid: ${JSON.stringify(chosen.id)}, password: ${JSON.stringify(password)} }) })
            .then((r) => r.text()).then((t) => { try { return JSON.parse(t).status ?? t; } catch { return t; } })`);
        if (answer !== "success") throw new Error(`the join was refused: ${answer}`);
        await tab.send("Page.navigate", { url: `${FOUNDRY}/game` });
        // A headless world load has taken 40 s on the VPS and over two minutes on the PC.
        await until("game.ready", 300, () => tab.eval("globalThis.game?.ready === true"));
        return await sanity(tab);
    } finally {
        tab.close();
    }
}

/** live-verification.md §4: pf2e:false means the window is too small. */
function sanity(tab) {
    return tab.eval(`({ world: game.world.id, user: game.user.name, system: game.system.version, ready: game.ready,
        automation: game.modules.get("isaacs-pf2e-automation")?.active ?? false,
        homebrew: game.modules.get("isaacs-hb-pf2e")?.active ?? false,
        pf2e: !!CONFIG.PF2E })`);
}

async function evaluate(code) {
    const tab = await page(/\/game\b/);
    try {
        // A body with `return` is a function body; anything else is an expression. Both may await.
        const expression = /(^|[;{}\s])return\b/.test(code) ? `(async () => { ${code} })()` : code;
        return await tab.eval(expression);
    } finally {
        tab.close();
    }
}

/**
 * Answer the area-targeting review a cast opens (live-verification.md §9). Headless renders at a few frames
 * a second, so the dialog can take several seconds to exist after the cast starts: a single look finds
 * nothing. Waits up to `seconds` for it, then returns what it listed before clicking "Target and cast".
 */
async function confirm(seconds = 30) {
    const tab = await page(/\/game\b/);
    try {
        const answer = await tab.eval(`(async () => {
            const find = () => [...foundry.applications.instances.values()]
                .find((a) => a.constructor.name === "DialogV2" && /Confirm targets/i.test(a.title ?? ""));
            let dialog = find();
            for (let i = 0; i < ${Number(seconds) * 4} && !dialog; i++) {
                await new Promise((r) => setTimeout(r, 250));
                dialog = find();
            }
            if (!dialog) return null;
            const listed = dialog.element.querySelector(".window-content")?.innerText ?? "";
            dialog.element.querySelector('button[data-action="confirm"]')?.click();
            return listed;
        })()`);
        if (answer === null) throw new Error(`no "Confirm targets" dialog within ${seconds} s; is a cast standing?`);
        return answer;
    } finally {
        tab.close();
    }
}

/** Close the debug browser over CDP. pf-down stops Foundry only, and tests want both down (cloud.md). */
async function closeBrowser() {
    let version;
    try {
        version = await (await fetch(`${CDP}/json/version`)).json();
    } catch {
        return "no debug browser answers";
    }
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true });
        socket.addEventListener("error", () => reject(new Error("could not attach to the browser")), { once: true });
    });
    socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    await until("closing the browser", 15, async () => {
        try {
            await fetch(`${CDP}/json/version`);
            return false;
        } catch {
            return true;
        }
    });
    return "the debug browser is closed";
}

async function shot(file) {
    const tab = await page();
    try {
        writeFileSync(file, await tab.screenshot());
        return file;
    } finally {
        tab.close();
    }
}

async function shutdown() {
    const active = await activeWorld();
    if (!active) return "no world is running";
    const tab = await page(/\/game\b/);
    try {
        // game.shutDown() returns to setup; a POST of {action:"shutdown"} to /game does not (§8).
        await tab.eval("game.shutDown(); true").catch(() => {});
    } finally {
        tab.close();
    }
    await until("shutting down", 120, async () => (await activeWorld()) === "");
    return `"${active}" shut down; the packs are unlocked`;
}

async function rebuild(world = DEFAULT_WORLD) {
    await shutdown();
    // The lock clears a second or two after the world closes (§8), so the build is retried.
    let built = false;
    for (let attempt = 0; attempt < 4 && !built; attempt++) {
        try {
            await promisify(execFile)("npm", ["run", "build"], { shell: true, maxBuffer: 1 << 26 });
            built = true;
        } catch (error) {
            if (attempt === 3) throw new Error(`npm run build failed: ${error.stderr || error.message}`);
            await sleep(2000);
        }
    }
    await launch(world);
    return join();
}

async function status() {
    const world = await activeWorld();
    let cdp = false;
    let pages = [];
    try {
        pages = (await (await fetch(`${CDP}/json/list`)).json()).filter((t) => t.type === "page").map((t) => t.url);
        cdp = true;
    } catch { /* no debug browser */ }
    let game = null;
    if (pages.some((url) => /\/game\b/.test(url))) {
        const tab = await page(/\/game\b/);
        try {
            game = await tab.eval("globalThis.game?.ready ? true : false") ? await sanity(tab) : { ready: false };
        } finally {
            tab.close();
        }
    }
    return { foundry: world === null ? "down" : "up", world: world || null, cdp, pages, game };
}

const readStdin = () => new Promise((resolve) => {
    let buffer = "";
    process.stdin.on("data", (chunk) => { buffer += chunk; });
    process.stdin.on("end", () => resolve(buffer.trim()));
});

const [command, arg] = process.argv.slice(2);
const commands = {
    status: () => status(),
    launch: () => launch(arg),
    join: () => join(arg),
    up: async () => { await launch(arg); return join(); },
    eval: async () => evaluate(arg ?? await readStdin()),
    shot: () => {
        if (!arg) throw new Error("say where: node build/world.mjs shot <file.png>");
        return shot(arg);
    },
    confirm: () => confirm(arg ? Number(arg) : undefined),
    shutdown: () => shutdown(),
    rebuild: () => rebuild(arg),
    close: () => closeBrowser(),
};

if (!commands[command]) {
    console.error(`usage: node build/world.mjs ${Object.keys(commands).join("|")} [arg]`);
    process.exitCode = 2;
} else {
    try {
        const out = await commands[command]();
        console.log(typeof out === "string" ? out : JSON.stringify(out, null, 2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
