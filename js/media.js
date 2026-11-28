import { initShared } from "./main.js";

initShared();

const captions = [
  "Verdant Ledger analyzes sales data directly in your browser.",
  "Upload a CSV file or load the synthetic demo dataset to begin.",
  "The tool cleans values, maps columns, and computes key performance indicators.",
  "Charts show revenue trends, category performance, and Pareto concentration.",
  "Filters update the table, KPIs, and charts together for focused analysis.",
  "Automatic findings summarize growth, margin risks, and anomalies with numbers."
];

const steps = ["step-1","step-2","step-3","step-4","step-5"];
const captionText = document.getElementById("caption-text");
const replayBtn = document.getElementById("replay-explainer");
const frame = document.getElementById("explainer-frame");
const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let timers = [];

function setStepVisibility(activeCount) {
  steps.forEach((id, i) => {
    const g = document.getElementById(id);
    if (!g) return;
    const visible = i < activeCount;
    g.style.opacity = visible ? "1" : "0.18";
  });
}

function clearTimers() { timers.forEach(clearTimeout); timers = []; }

function playExplainer() {
  clearTimers();
  frame?.classList.remove("playing");
  if (prefersReduced) {
    setStepVisibility(steps.length);
    captionText.innerHTML = "<strong>Caption:</strong> Explainer summary: load CSV data, clean and map columns, review KPIs, explore charts, and read automatic findings. Motion is reduced because your system prefers reduced motion.";
    return;
  }
  // Reading offsetWidth restarts the CSS drawing animation on replay.
  void frame?.offsetWidth;
  frame?.classList.add("playing");
  setStepVisibility(1);
  captionText.innerHTML = `<strong>Caption:</strong> ${captions[0]}`;
  // Each caption stays on screen for roughly five seconds, matching the VTT file.
  [4500, 9000, 14000, 19000, 24000, 29000].forEach((ms, i) => {
    timers.push(setTimeout(() => {
      setStepVisibility([1, 2, 3, 4, 5, 5][i] || steps.length);
      captionText.innerHTML = `<strong>Caption:</strong> ${captions[i]}`;
    }, ms));
  });
}

replayBtn?.addEventListener("click", playExplainer);
// The visual story starts on load; no audio starts without a user gesture.
playExplainer();

// Background music
const audio = document.getElementById("bg-audio");
const toggle = document.getElementById("audio-toggle");
const muteBtn = document.getElementById("audio-mute");
const volume = document.getElementById("audio-volume");
const volumeLabel = document.getElementById("audio-volume-label");
const status = document.getElementById("audio-status");
const KEY = "vl_media_audio";

function loadAudioState() {
  try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function saveAudioState() {
  try { sessionStorage.setItem(KEY, JSON.stringify({ playing: !audio.paused, volume: audio.volume, muted: audio.muted })); } catch {}
}
function updateAudioUI() {
  toggle.textContent = audio.paused ? "Play" : "Pause";
  muteBtn.textContent = audio.muted ? "Unmute" : "Mute";
  volume.value = String(Math.round(audio.volume * 100));
  volumeLabel.textContent = `${Math.round(audio.volume * 100)}%`;
  status.textContent = audio.paused ? "Audio is paused." : (audio.muted ? "Audio is playing muted." : "Audio is playing.");
}

const saved = loadAudioState();
audio.volume = typeof saved.volume === "number" ? saved.volume : 0.4;
audio.muted = !!saved.muted;
volume.value = String(Math.round(audio.volume * 100));
volumeLabel.textContent = `${Math.round(audio.volume * 100)}%`;
updateAudioUI();
// Never autoplay: restore playing state only if user previously played in this session AND we can resume on gesture? Browsers block autoplay; we'll keep paused and show status.
if (saved.playing) { status.textContent = "Audio was playing in this session. Press Play to resume."; }

toggle?.addEventListener("click", async () => {
  if (audio.paused) {
    try { await audio.play(); } catch { status.textContent = "Audio could not start. Please press Play again."; }
  } else {
    audio.pause();
  }
  updateAudioUI(); saveAudioState();
});
muteBtn?.addEventListener("click", () => { audio.muted = !audio.muted; updateAudioUI(); saveAudioState(); });
volume?.addEventListener("input", () => { audio.volume = Number(volume.value) / 100; if (audio.volume > 0) audio.muted = false; updateAudioUI(); saveAudioState(); });
audio.addEventListener("play", () => { updateAudioUI(); saveAudioState(); });
audio.addEventListener("pause", () => { updateAudioUI(); saveAudioState(); });
