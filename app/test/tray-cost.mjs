// What each Windows call behind the tray menu costs, measured on a real Windows runner (not gating).
//
// Until 0.4.410 the app built the tray's menu every 5 s and on every state sent to the island: it asked Windows for the
// microphone's permission, read the screens, and when anything had changed built the menu and gave it to the tray. This
// times each of those calls on its own, the whole step together, and for comparison the cursor read the pill does 13
// times a second. Run: electron test/tray-cost.mjs
import { app, Menu, nativeImage, screen, systemPreferences, Tray } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const here = dirname(fileURLToPath(import.meta.url));
const ROUNDS = 300;

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const fmt = (ms) => ms.toFixed(3);
  return `median ${fmt(at(0.5))} ms, p95 ${fmt(at(0.95))} ms, max ${fmt(sorted[sorted.length - 1])} ms, total ${fmt(sorted.reduce((a, b) => a + b, 0))} ms over ${sorted.length}`;
}

function time(step) {
  const samples = [];
  for (let i = 0; i < ROUNDS; i++) {
    const began = performance.now();
    step(i);
    samples.push(performance.now() - began);
  }
  return samples;
}

/** A menu the size of the app's: its lines, the microphone list, Island, the screens, updates, quit. */
function template(i) {
  const mics = Array.from({ length: 4 }, (_, n) => ({ label: `Microphone ${n + 1}`, type: "radio", checked: n === i % 4, click: () => {} }));
  return [
    { label: `Vocify 0.4.${i} · app.getvocify.com`, enabled: false },
    { type: "separator" },
    { label: "Open Vocify", click: () => {} },
    { label: i % 2 ? "Stop recording" : "Record", click: () => {} },
    { label: "Microphone", submenu: mics },
    { label: "Microphone access: allowed", enabled: false },
    { type: "separator" },
    { label: "Island", submenu: [{ label: "At the top (notch)", type: "radio", checked: true }, { label: "Pill (drag it anywhere)", type: "radio", checked: false }] },
    { type: "separator" },
    { label: "Check for updates", click: () => {} },
    { label: "Quit Vocify", click: () => {} },
  ];
}

app.whenReady().then(() => {
  const image = nativeImage.createFromPath(join(here, "../main/assets/tray.png"));
  const tray = new Tray(image);
  // Warm-up: the first call to each pays for loading what it needs.
  systemPreferences.getMediaAccessStatus("microphone");
  screen.getAllDisplays();
  tray.setContextMenu(Menu.buildFromTemplate(template(0)));

  const lines = [];
  lines.push(`tray-cost: ${process.platform} ${process.getSystemVersion()}, ${ROUNDS} rounds each`);
  lines.push(`  microphone permission (getMediaAccessStatus): ${stats(time(() => systemPreferences.getMediaAccessStatus("microphone")))}`);
  lines.push(`  screens (getAllDisplays + getPrimaryDisplay): ${stats(time(() => { screen.getAllDisplays(); screen.getPrimaryDisplay(); }))}`);
  const menus = [];
  lines.push(`  build the menu (Menu.buildFromTemplate): ${stats(time((i) => { menus[i] = Menu.buildFromTemplate(template(i)); }))}`);
  lines.push(`  give it to the tray (setContextMenu): ${stats(time((i) => tray.setContextMenu(menus[i])))}`);
  lines.push(`  the whole step as it was (all of the above): ${stats(time((i) => {
    systemPreferences.getMediaAccessStatus("microphone");
    screen.getAllDisplays();
    screen.getPrimaryDisplay();
    tray.setContextMenu(Menu.buildFromTemplate(template(i)));
  }))}`);
  lines.push(`  the whole step without a change (permission + screens only): ${stats(time(() => {
    systemPreferences.getMediaAccessStatus("microphone");
    screen.getAllDisplays();
    screen.getPrimaryDisplay();
  }))}`);
  lines.push(`  for comparison, the pill's cursor read (getCursorScreenPoint): ${stats(time(() => screen.getCursorScreenPoint()))}`);
  for (const line of lines) console.log(line);
  tray.destroy();
  app.quit();
});
