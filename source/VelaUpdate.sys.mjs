// One check for all regular windows. No page, tab or profile data is sent.
import {setTimeout, clearTimeout} from "resource://gre/modules/Timer.sys.mjs";

const windows = new Set();
const root = Services.dirsvc.get("XREExeF", Ci.nsIFile).parent.parent;
const env = Cc["@mozilla.org/process/environment;1"].getService(Ci.nsIEnvironment);
let state = "idle", checking, timer;

function helper(folder) {
  const file = (folder || root).clone();
  file.append("VelaUpdate.exe");
  const process = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
  process.init(file);
  process.noShell = true;
  return process;
}
function execute(args) {
  return new Promise((resolve, reject) => {
    const process = helper();
    process.runAsync(args, args.length, (_, topic) => {
      // Gecko reports nonzero exit codes (including our "ready") as process-failed.
      if (topic === "process-finished" || (topic === "process-failed" && process.exitValue === 10))
        resolve(process.exitValue);
      else reject(new Error("Vela updater failed to start"));
    });
  });
}
function display(next) {
  state = next;
  for (const listener of windows) listener(next);
}
function schedule(delay) {
  clearTimeout(timer);
  if (windows.size) timer = setTimeout(() => {
    if (Services.prefs.getBoolPref("vela.updates.enabled", true)) check();
    else schedule(6 * 60 * 60 * 1000);
  }, delay);
}
export async function check() {
  if (!windows.size || state === "busy") return "busy";
  if (checking) return checking;
  clearTimeout(timer);
  checking = checkRelease();
  return checking;
}
async function checkRelease() {
  try {
    const result = await execute(["--check"]);
    if (state !== "busy" && result === 10) display("ready");
    if (state === "ready" && result === 0) display("idle");
    return result === 10 ? "ready" : "latest";
  } catch (error) {
    console.warn("Vela update check", error);
    return "error";
  } finally {
    checking = null;
    schedule(6 * 60 * 60 * 1000);
  }
}

export function listen(listener) {
  windows.add(listener);
  if (windows.size === 1) {
    if (env.get("VELA_UPDATED") === "1") {
      env.set("VELA_UPDATED", "");
      state = "done";
      setTimeout(() => { if (state === "done") display("idle"); }, 5000);
    }
    schedule(10000);
  }
  listener(state);
  return () => {
    windows.delete(listener);
    if (!windows.size) clearTimeout(timer);
  };
}

export async function install(win) {
  if (checking) await checking;
  if (state !== "ready") return;
  display("busy");
  const token = Services.uuid.generateUUID().toString().replace(/[{}-]/g, "").toLowerCase();
  const work = root.clone();
  work.append(".vela-update-" + token);
  let granted = false, prepared = false;
  try {
    const result = await execute(["--prepare", token]);
    if (result !== 0) throw new Error("Cannot prepare update");
    prepared = true;
    if (win.closed) return;
    const process = helper(work);
    const launch = () => {
      process.run(false, ["--apply", String(Services.appinfo.processID)], 2);
      granted = true;
    };
    // Only a confirmed, normal Gecko quit may hand control to the updater.
    Services.obs.addObserver(launch, "quit-application-granted");
    try { win.goQuitApplication({}); }
    finally { Services.obs.removeObserver(launch, "quit-application-granted"); }
  } catch (error) {
    console.error("Vela update", error);
    display("failed");
    setTimeout(() => { if (state === "failed") display("ready"); }, 4000);
  } finally {
    if (!granted) {
      if (prepared) {
        try {
          const copy = work.clone();
          copy.append("VelaUpdate.exe");
          copy.remove(false);
          work.remove(false);
        } catch {}
      }
      if (state === "busy") display("ready");
    }
  }
}
