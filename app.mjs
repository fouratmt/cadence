import {
  buildTimeline, DEFAULT_SETTINGS, DEFAULT_TIMERS, elapsedTime, formatTime,
  pad, PHASE_NAMES, stopwatchFrame, stopwatchValue, validTimer, workoutFrame,
} from "./timer.mjs";
import { ScreenAwake, WorkoutCues } from "./cues.mjs";
import { isAppleMobile, setupPwa } from "./pwa.mjs";

const byId = (id) => document.getElementById(id);
const modes = ["rounds", "tabata", "stopwatch", "more"];
const modeNames = { rounds: "Rounds", tabata: "Tabata", stopwatch: "Stopwatch" };
const intervalModes = ["rounds", "tabata"];
const storageKey = "cadence:v1";
const sessionKey = "cadence:session:v1";
const fields = {
  rounds: ["prepare", "work", "rest", "rounds", "cooldown"],
  tabata: ["prepare", "work", "rest", "rounds", "cycles", "cycleRest", "cooldown"],
  stopwatch: ["prepare", "timeLap"],
};
const fieldLabels = { ...PHASE_NAMES, rounds: "Rounds", cycles: "Cycles", timeLap: "Time lap" };
const fieldDetails = {
  prepare: "Countdown before the timer starts.",
  cycles: "Repeat the full set of rounds.",
  cycleRest: "Recovery between sets of rounds.",
  timeLap: "Ring at each timed lap. Set to zero to turn it off.",
};
const countFields = ["rounds", "cycles"];
const durationWheelMax = 59;
const previousIntervalDefaults = {
  rounds: { prepare: 0, work: 60, rest: 10, rounds: 8, cooldown: 10 },
  tabata: { prepare: 5, work: 30, rest: 15, rounds: 8, cycles: 3, cycleRest: 30, cooldown: 30 },
};

function read(storageName, key, previousKey) {
  try {
    const storage = window[storageName];
    const saved = storage.getItem(key);
    if (saved !== null) return JSON.parse(saved) ?? {};

    const previous = previousKey ? storage.getItem(previousKey) : null;
    if (previous === null) return {};
    const data = JSON.parse(previous) ?? {};
    write(storageName, key, data);
    return data;
  } catch {
    return {};
  }
}

function write(storageName, key, data) {
  try {
    window[storageName].setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

const stored = read("localStorage", storageKey, "sports-timer:v1");
const settings = { ...DEFAULT_SETTINGS, ...stored.settings };
const baseTimers = Object.fromEntries(Object.entries(DEFAULT_TIMERS).map(([key, config]) => {
  const saved = stored.baseTimers?.[key];
  if (!validTimer(saved, key)) return [key, config];
  const previous = previousIntervalDefaults[key];
  // Earlier versions stored factory timings alongside explicitly edited timers.
  const inherited = !stored.intervalDefaultsUpdated && previous &&
    Object.keys(saved).length === Object.keys(previous).length &&
    Object.entries(previous).every(([field, value]) => saved[field] === value);
  return [key, inherited ? config : saved];
}));
let presets = Array.isArray(stored.presets) ? stored.presets.filter((preset) =>
  typeof preset?.name === "string" && typeof preset.id === "string" &&
  Object.hasOwn(modeNames, preset.mode) && validTimer(preset.config, preset.mode)
) : [];
const selected = { ...stored.selected };
let recentPresets = Array.isArray(stored.recentPresets) ? stored.recentPresets.filter((id) => typeof id === "string") : [];

function persist() {
  if (!write("localStorage", storageKey, { settings, baseTimers, presets, selected, recentPresets, intervalDefaultsUpdated: true })) {
    announce("Device storage is unavailable. Changes will last until this page closes.");
  }
}

const savedSession = read("sessionStorage", sessionKey, "sports-timer:session:v1");
const savedInterval = savedSession.interval;
let interval = intervalModes.includes(savedInterval?.mode) && validTimer(savedInterval.config)
  ? { ...savedInterval, timeline: buildTimeline(savedInterval.config) }
  : null;
let stopwatch = { elapsed: 0, startedAt: null, laps: [], ...savedSession.stopwatch };
if (!validTimer(stopwatch.config, "stopwatch")) {
  // Sessions saved before stopwatch settings measured elapsed time from zero.
  stopwatch.config = stopwatch.startedAt !== null || stopwatch.elapsed > 0 || stopwatch.laps.length
    ? { prepare: 0, timeLap: 0 } : undefined;
}
let mode = readMode();
let view = intervalModes.includes(mode) ? "interval" : mode;
let editor;
let editorReturn;
let settingsReturn;
let deleteId;
let pendingConfirmation;
let intervalTimeout;
let finishPreviewTimeout;
let stopwatchAnimation;
let stopwatchTimeout;
let lastStopwatchCue = stopwatch.config ? stopwatchFrame(stopwatch.config, elapsedTime(stopwatch)).cueAt : undefined;
const savedFrame = interval && workoutFrame(interval.timeline, elapsedTime(interval));
let lastIndex = savedFrame?.index ?? -1;
let lastCountdownSecond = Math.ceil((savedFrame?.remaining ?? 0) / 1000);
let lastRoundTrack = "";
const appleMobile = isAppleMobile();
const cues = new WorkoutCues({ useMedia: appleMobile });
const stopwatchCues = new WorkoutCues({ useMedia: appleMobile });
const screenAwake = new ScreenAwake(drawWakeStatus);
const finishTimeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

function saveSession() {
  const { timeline, ...intervalSnapshot } = interval ?? {};
  write("sessionStorage", sessionKey, { interval: interval ? intervalSnapshot : null, stopwatch });
}

function readMode() {
  const hash = location.hash.slice(1);
  return modes.includes(hash) ? hash : "rounds";
}

function announce(message) {
  byId("announcement").textContent = message;
}

function text(id, value) {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
}

function drawTimerTitle(id, name, mode) {
  text(id, name);
  byId(id).classList.toggle("visually-hidden", name === modeNames[mode]);
}

function time(seconds) {
  return formatTime(seconds, settings.timeFormat);
}

function selectedPreset(forMode) {
  return presets.find((preset) => preset.id === selected[forMode] && preset.mode === forMode);
}

function activeInterval() {
  return interval !== null && elapsedTime(interval) < interval.timeline.total;
}

function intervalRunning() {
  return interval?.startedAt != null && activeInterval();
}

if (intervalRunning() && stopwatch.startedAt !== null) {
  // Preserve both sessions from earlier versions, with the interval in control of cues.
  stopwatch.elapsed = elapsedTime(stopwatch);
  stopwatch.startedAt = null;
  saveSession();
}

function setMainButton(id, state) {
  const button = byId(id);
  const icon = state === "Pause" ? "pause" : "play";
  const href = `#i-${icon}`;
  if (button.querySelector("use").getAttribute("href") !== href) {
    button.querySelector("use").setAttribute("href", href);
  }
  if (button.lastElementChild.textContent !== state) button.lastElementChild.textContent = state;
}

function setClockSize(element, value) {
  element.classList.toggle("long-time", value.length > 5);
  element.classList.toggle("extra-long-time", value.length > 7);
}

function navigate(nextMode, afterNavigate) {
  leaveEditor(() => {
    if (readMode() !== nextMode) history.pushState(null, "", `#${nextMode}`);
    setMode(nextMode);
    afterNavigate?.();
  });
}

function setMode(nextMode, focus = true) {
  mode = nextMode;
  swapView(intervalModes.includes(mode) ? "interval" : mode, focus);
}

function swapView(next, focus = true) {
  const changed = view !== next;
  clearTimeout(finishPreviewTimeout);
  view = next;
  for (const name of ["interval", "stopwatch", "laps", "more", "editor", "settings"]) {
    byId(`${name}-view`).hidden = name !== next;
  }
  for (const link of document.querySelectorAll(".tab-bar a")) {
    if (link.dataset.mode === mode) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }

  syncInterval(true);
  syncStopwatch();
  if (view === "more") drawPresets();
  if (view === "laps") drawLaps();
  if (view === "editor") alignDurationWheels();
  syncEditorUnload();
  if (focus) {
    const title = view === "interval" && !byId("completion-panel").hidden ? "completion-title" : `${view}-title`;
    byId(title).focus({ preventScroll: true });
    if (changed) byId("main").scrollTop = 0;
  }
}

function drawRoundTrack(round, total) {
  const key = `${round}-${total}`;
  if (key === lastRoundTrack) return;
  lastRoundTrack = key;
  const whole = Math.min(16, total);
  const current = Math.ceil(round * whole / total);
  byId("round-track").replaceChildren(...Array.from({ length: whole }, (_, index) => {
    const mark = document.createElement("span");
    if (index + 1 < current) mark.className = "done";
    else if (index + 1 === current) mark.className = "current";
    return mark;
  }));
}

let preview;
function intervalPreview() {
  const preset = selectedPreset(mode);
  const config = preset?.config ?? baseTimers[mode];
  if (preview?.config !== config) preview = { config, timeline: buildTimeline(config) };
  return { timeline: preview.timeline, name: preset?.name ?? modeNames[mode] };
}

function drawFinishTime(id, now, remaining, previewing = false) {
  clearTimeout(finishPreviewTimeout);
  byId(id).hidden = !remaining;
  if (!remaining) return;

  const finish = new Date(now + remaining);
  const clock = byId(`${id}-time`);
  const dateTime = finish.toISOString();
  if (clock.dateTime !== dateTime) clock.dateTime = dateTime;
  text(clock.id, finishTimeFormat.format(finish));
  if (previewing && !document.hidden) {
    const untilNextMinute = 60_000 - finish.getTime() % 60_000;
    finishPreviewTimeout = setTimeout(() => drawFinishTime(id, Date.now(), remaining, true), untilNextMinute);
  }
}

function drawCompletion(workout) {
  const { timeline, skippedTime, skippedRounds } = workout;
  const recorded = Number.isFinite(skippedTime) && Number.isInteger(skippedRounds);
  const rounds = timeline.rounds * timeline.cycles;
  text("completion-name", workout.name);
  text("completion-time-label", recorded ? "Elapsed time" : "Planned duration");
  text("completion-time", time(Math.floor((timeline.total - (recorded ? skippedTime : 0)) / 1000)));
  text("completion-rounds-label", recorded ? "Rounds completed" : "Rounds scheduled");
  text("completion-rounds", String(rounds - (recorded ? skippedRounds : 0)));
  byId("completion-skips").hidden = !recorded;
  text("completion-skipped", String(skippedRounds ?? 0));
  byId("repeat-workout").disabled = stopwatch.startedAt !== null;
}

function drawInterval(now) {
  if (view !== "interval") return;
  const workout = interval?.mode === mode ? interval : null;
  const otherActive = !workout && activeInterval();
  const { timeline, name } = workout ?? intervalPreview();
  const frame = workoutFrame(timeline, workout ? elapsedTime(workout, now) : 0);
  const running = workout && workout.startedAt !== null;
  const ready = !workout && !otherActive;
  const finished = frame.kind === "finished";
  const timerConsole = byId("interval-console");
  const focusCompletion = finished && timerConsole.contains(document.activeElement);
  byId("completion-panel").hidden = !finished;
  timerConsole.hidden = finished;
  byId("interval-view").setAttribute("aria-labelledby", finished ? "completion-title" : "interval-title");
  if (finished) {
    clearTimeout(finishPreviewTimeout);
    drawCompletion(workout);
    if (focusCompletion) byId("completion-title").focus({ preventScroll: true });
    return;
  }
  const phasePanel = byId("phase-panel");
  const phaseTime = byId("phase-time");
  const upcoming = frame.next;

  drawTimerTitle("interval-title", name, mode);
  text("workout-total", time(Math.ceil(frame.totalRemaining / 1000)));
  text("workout-total-label", workout ? "Workout left" : "Workout total");
  drawFinishTime("workout-finish", now, running || ready ? frame.totalRemaining : 0, ready);
  byId("active-workout").hidden = !otherActive;
  byId("interval-detail").hidden = otherActive;
  byId("edit-timer").hidden = Boolean(workout);
  byId("interval-presets").hidden = !ready || !presets.some((preset) => preset.mode === mode);
  phasePanel.dataset.phase = frame.kind;
  text("phase-name", PHASE_NAMES[frame.kind]);
  text("phase-status", running ? "Running" : workout ? "Paused" : "Ready");
  const remaining = time(Math.ceil(frame.remaining / 1000));
  text("phase-time", remaining);
  setClockSize(phaseTime, remaining);
  byId("phase-fill").style.width = `${frame.progress * 100}%`;

  byId("next-panel").dataset.phase = upcoming?.kind ?? "finished";
  text("next-name", upcoming ? PHASE_NAMES[upcoming.kind] : "Finish");
  text("next-time", upcoming ? time((upcoming.end - upcoming.start) / 1000) : "");
  text("round-current", pad(frame.round || 1));
  text("round-total", pad(timeline.rounds));
  byId("cycle-summary").hidden = timeline.cycles === 1;
  text("cycle-progress", `${frame.cycle} / ${timeline.cycles}`);
  drawRoundTrack(frame.round, timeline.rounds);

  setMainButton("interval-main", running ? "Pause" : workout ? "Resume" : "Start");
  byId("interval-main").hidden = otherActive;
  byId("interval-main").disabled = stopwatch.startedAt !== null;
  byId("interval-skip").hidden = otherActive;
  byId("interval-reset").hidden = otherActive;
  byId("interval-skip").disabled = !workout;
  byId("interval-reset").disabled = !workout;
}

function phaseCue(kind) {
  cues.play(kind, settings);
  if (settings.flash && !document.hidden && view === "interval" && interval?.mode === mode) {
    const panel = byId("phase-panel");
    panel.classList.remove("flash");
    void panel.offsetWidth;
    panel.classList.add("flash");
  }
}

function syncInterval(allowCue = false) {
  clearTimeout(intervalTimeout);
  const now = Date.now();

  if (interval && interval.startedAt !== null) {
    const elapsed = elapsedTime(interval, now);
    const frame = workoutFrame(interval.timeline, elapsed);
    if (frame.index !== lastIndex) {
      const start = interval.timeline.phases[frame.index]?.start ?? interval.timeline.total;
      if (allowCue && elapsed - start < 1500) phaseCue(frame.kind);
      lastIndex = frame.index;
      lastCountdownSecond = 0;
    }
    if (frame.kind === "finished") {
      interval.elapsed = interval.timeline.total;
      interval.startedAt = null;
      saveSession();
      drawStopwatch();
    } else {
      const seconds = Math.ceil(frame.remaining / 1000);
      const toNextSecond = frame.remaining - (seconds - 1) * 1000;
      // Skip stale bips when the browser wakes up partway through a second.
      if (allowCue && seconds <= 3 && seconds !== lastCountdownSecond && toNextSecond >= 700) {
        cues.countdown(settings);
      }
      lastCountdownSecond = seconds;
      const delay = (document.hidden || view !== "interval") && seconds > 3
        ? frame.remaining - 3000 : toNextSecond;
      intervalTimeout = setTimeout(() => syncInterval(true), Math.max(12, delay));
    }
  }

  drawInterval(now);
  if (view === "editor") drawFinishTime("editor-finish", now, editor.total, true);
  syncWake();
}

function toggleInterval() {
  if (stopwatch.startedAt !== null || (activeInterval() && interval.mode !== mode)) return;
  const now = Date.now();

  if (interval?.mode === mode && interval.startedAt !== null) {
    interval.elapsed = Math.min(interval.timeline.total, elapsedTime(interval, now));
    interval.startedAt = null;
    cues.stop();
  } else if (interval?.mode === mode && activeInterval()) {
    cues.prepare(settings);
    interval.startedAt = now;
  } else {
    const preset = selectedPreset(mode);
    startWorkout(preset?.config ?? baseTimers[mode], preset?.name ?? modeNames[mode], now);
    return;
  }

  saveSession();
  syncInterval(true);
  syncWake(true);
}

function startWorkout(config, name, now = Date.now()) {
  if (stopwatch.startedAt !== null) return;
  interval = {
    mode, config, timeline: buildTimeline(config), name,
    elapsed: 0, startedAt: now, skippedTime: 0, skippedRounds: 0,
  };
  cues.prepare(settings);
  lastIndex = -1;
  lastCountdownSecond = 0;
  saveSession();
  syncInterval(true);
  syncWake(true);
}

function skipInterval() {
  if (!activeInterval() || interval.mode !== mode) return;
  const now = Date.now();
  const frame = workoutFrame(interval.timeline, elapsedTime(interval, now));
  if (frame.kind === "finished") {
    syncInterval(true);
    return;
  }
  const running = interval.startedAt !== null;
  if (Number.isFinite(interval.skippedTime)) {
    interval.skippedTime += frame.remaining;
    if (frame.kind === "work") interval.skippedRounds += 1;
  }
  interval.elapsed = frame.phaseEnd;
  interval.startedAt = running ? now : null;
  if (!running) {
    lastIndex = frame.index + 1;
    lastCountdownSecond = 0;
  }
  saveSession();
  syncInterval(running);
}

function resetInterval() {
  interval = null;
  lastIndex = -1;
  cues.stop();
  saveSession();
  syncInterval();
}

function drawStopwatch() {
  cancelAnimationFrame(stopwatchAnimation);
  if (view !== "stopwatch") return;
  const preset = selectedPreset("stopwatch");
  const config = stopwatch.config ?? preset?.config ?? baseTimers.stopwatch;
  const frame = stopwatchFrame(config, elapsedTime(stopwatch));
  const preparing = Boolean(frame.remaining);
  const value = preparing ? { time: time(Math.ceil(frame.remaining / 1000)), fraction: "" }
    : stopwatchValue(frame.elapsed, settings.timeFormat);
  drawTimerTitle("stopwatch-title", stopwatch.name ?? preset?.name ?? modeNames.stopwatch, "stopwatch");
  text("stopwatch-detail", config.timeLap ? `Lap cue every ${time(config.timeLap)}` : "");
  byId("stopwatch-detail").hidden = !config.timeLap;
  text("stopwatch-phase", preparing ? "Prepare" : "Elapsed");
  const panel = byId("stopwatch-panel");
  const phase = preparing ? "prepare" : "stopwatch";
  if (panel.dataset.phase !== phase) panel.dataset.phase = phase;
  text("stopwatch-time", value.time);
  text("stopwatch-fraction", value.fraction);
  setClockSize(byId("stopwatch-time").parentElement, value.time);
  const running = stopwatch.startedAt !== null;
  const hasStarted = Boolean(stopwatch.config);

  text("stopwatch-status", running ? "Running" : hasStarted ? "Paused" : "Ready");
  setMainButton("stopwatch-main", running ? "Pause" : hasStarted ? "Resume" : "Start");
  byId("stopwatch-main").disabled = !running && intervalRunning();
  byId("stopwatch-lap").disabled = !running || preparing;
  byId("stopwatch-reset").disabled = !hasStarted;
  byId("edit-stopwatch").hidden = hasStarted;
  byId("stopwatch-presets").hidden = hasStarted || !presets.some((preset) => preset.mode === "stopwatch");
  if (running && !document.hidden) stopwatchAnimation = requestAnimationFrame(drawStopwatch);
}

function stopwatchAudioSettings() {
  return { ...settings, voice: false };
}

function syncStopwatch() {
  clearTimeout(stopwatchTimeout);
  drawStopwatch();
  if (stopwatch.startedAt === null) return;
  const elapsed = elapsedTime(stopwatch);
  const { cue, cueAt, nextCue } = stopwatchFrame(stopwatch.config, elapsed);
  if (cue && cueAt !== lastStopwatchCue && elapsed - cueAt <= 300) {
    const audio = stopwatchAudioSettings();
    if (cue === "countdown") stopwatchCues.countdown(audio);
    else stopwatchCues.play(cue, audio);
  }
  lastStopwatchCue = cueAt;
  if (nextCue !== undefined) stopwatchTimeout = setTimeout(syncStopwatch, Math.max(12, nextCue - elapsed));
}

function drawLaps() {
  const oneTime = (lap) => {
    const { time: whole, fraction } = stopwatchValue(lap, settings.timeFormat);
    return whole + fraction;
  };
  const { laps } = stopwatch;
  const count = laps.length;
  byId("laps-empty").hidden = count > 0;
  byId("latest-lap").hidden = count === 0;
  byId("show-laps").hidden = count === 0;
  text("latest-lap-title", count ? `Lap ${pad(count)}` : "Laps");
  if (count) {
    text("latest-split", oneTime(laps.at(-1) - (laps.at(-2) ?? 0)));
    text("latest-total", oneTime(laps.at(-1)));
  }
  if (view !== "laps") return;

  const rows = laps.map((lap, index) => {
    const row = document.createElement("tr");
    [pad(index + 1), oneTime(lap - (laps[index - 1] ?? 0)), oneTime(lap)].forEach((value) => {
      row.insertCell().textContent = value;
    });
    return row;
  });
  byId("laps").replaceChildren(...rows.reverse());
}

function toggleStopwatch() {
  if (stopwatch.startedAt === null) {
    if (intervalRunning()) return;
    if (!stopwatch.config) {
      const preset = selectedPreset("stopwatch");
      stopwatch.config = preset?.config ?? baseTimers.stopwatch;
      stopwatch.name = preset?.name;
      lastStopwatchCue = undefined;
    }
    stopwatchCues.prepare(stopwatchAudioSettings());
    stopwatch.startedAt = Date.now();
  } else {
    stopwatch.elapsed = elapsedTime(stopwatch);
    stopwatch.startedAt = null;
    stopwatchCues.stop();
  }
  saveSession();
  syncStopwatch();
  syncWake(true);
}

function addLap() {
  if (stopwatch.startedAt === null) return;
  const frame = stopwatchFrame(stopwatch.config, elapsedTime(stopwatch));
  if (frame.remaining) return;
  stopwatch.laps.push(frame.elapsed);
  saveSession();
  drawLaps();
  announce(`Lap ${stopwatch.laps.length} recorded.`);
}

function resetStopwatch() {
  stopwatch = { elapsed: 0, startedAt: null, laps: [] };
  stopwatchCues.stop();
  syncStopwatch();
  saveSession();
  drawLaps();
  syncWake();
}

function timerRunning() {
  return intervalRunning() || stopwatch.startedAt !== null;
}

function drawActiveTimer() {
  const button = byId("return-workout");
  const showingWorkout = view === "interval" && mode === interval?.mode;
  const showingStopwatch = view === "stopwatch" || view === "laps";
  const workoutRunning = intervalRunning();
  let target;
  if (workoutRunning) target = interval.mode;
  else if (stopwatch.startedAt !== null) target = "stopwatch";
  else if (!showingWorkout && activeInterval()) target = interval.mode;
  else if (!showingStopwatch && stopwatch.config) target = "stopwatch";

  const isStopwatch = target === "stopwatch";
  button.hidden = !target || (isStopwatch ? showingStopwatch : showingWorkout);
  if (button.hidden) return;
  button.dataset.mode = target;
  button.setAttribute("aria-label", isStopwatch ? "Return to stopwatch" : `Return to workout · ${modeNames[target]}`);
  byId("return-timer-icon").setAttribute("href", `#i-${target}`);
  text("return-timer-label", modeNames[target]);
  text("return-timer-state", (isStopwatch ? stopwatch.startedAt !== null : workoutRunning) ? "Running" : "Paused");
}

function syncWake(retry = false) {
  drawActiveTimer();
  screenAwake.update(settings.wake && timerRunning(), retry);
  pwa.refresh();
}

function followVisualViewport() {
  const shell = document.querySelector(".app-shell");
  const appleHomeScreen = appleMobile && (navigator.standalone || matchMedia("(display-mode: standalone)").matches);
  if (appleHomeScreen) shell.classList.add("apple-home-screen");
  const viewport = window.visualViewport;
  if (!viewport) return;
  let resizeQueued = false;

  function resizeShell() {
    resizeQueued = false;
    // The Home Screen window can report a short visual viewport even with no keyboard.
    const editing = document.activeElement?.matches('input[type="text"], input[type="number"]');
    // On rotation, a visual viewport event can still report the old orientation's dimensions.
    const matchesLayout = Math.abs(viewport.width - document.documentElement.clientWidth) <= 1;
    if (!matchesLayout || viewport.scale !== 1 || !viewport.height || (appleHomeScreen && !editing)) {
      shell.style.removeProperty("--viewport-height");
      shell.style.removeProperty("--viewport-top");
      return;
    }
    shell.style.setProperty("--viewport-height", `${viewport.height}px`);
    shell.style.setProperty("--viewport-top", `${Math.max(0, viewport.offsetTop)}px`);
  }

  function scheduleResize() {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(resizeShell);
  }

  viewport.addEventListener("resize", scheduleResize);
  viewport.addEventListener("scroll", scheduleResize);
  window.addEventListener("resize", scheduleResize);
  window.addEventListener("pageshow", scheduleResize);
  if (appleHomeScreen) {
    shell.addEventListener("focusin", scheduleResize);
    shell.addEventListener("focusout", scheduleResize);
  }
  resizeShell();
}

function drawWakeStatus(status) {
  const element = byId("wake-status");
  element.hidden = status !== "unavailable";
  element.lastElementChild.textContent = status === "unavailable"
    ? "Screen lock can interrupt audio cues."
    : "";
}

const durationList = byId("duration-list");

function durationWheel(field, unit, label, value) {
  const options = Array.from({ length: durationWheelMax + 1 }, (_, index) =>
    `<span aria-hidden="true" data-wheel-value="${index}"${index === value ? ' class="selected"' : ""}>${pad(index)}</span>`
  ).join("");
  return `<div class="duration-unit"><span aria-hidden="true">${label}</span>
    <div class="duration-wheel-frame">
      <div class="duration-wheel" data-timer-field="${field}" role="spinbutton" tabindex="0"
        aria-label="${fieldLabels[field]} ${unit}" aria-valuemin="0" aria-valuemax="${durationWheelMax}" aria-valuenow="${value}">${options}</div>
    </div></div>`;
}

function renderEditorFields(config) {
  durationList.innerHTML = fields[editor.mode].map((field) => {
    const name = fieldLabels[field];
    const count = countFields.includes(field);
    const value = config[field] ?? (count ? 1 : 0);
    const detail = fieldDetails[field];
    const inputs = count
      ? `<label>Count<input data-timer-field="${field}" type="number" inputmode="numeric" min="1" max="99" value="${value}" required></label>`
      : durationWheel(field, "minutes", "Min", Math.floor(value / 60)) + durationWheel(field, "seconds", "Sec", value % 60);
    return `<div class="duration-row" role="group" aria-labelledby="field-${field}"${detail ? ` aria-describedby="detail-${field}"` : ""}>
      <div><span class="duration-title" id="field-${field}"><span class="phase-dot" data-phase="${field}"></span>${name}</span>
      ${detail ? `<small class="duration-detail" id="detail-${field}">${detail}</small>` : ""}</div>
      <div class="duration-inputs">${inputs}</div>
    </div>`;
  }).join("");
}

function wheelValue(wheel) {
  return Number(wheel.getAttribute("aria-valuenow"));
}

function alignDurationWheels() {
  for (const wheel of durationList.querySelectorAll(".duration-wheel")) {
    moveDurationWheel(wheel, wheelValue(wheel));
  }
}

function updateWheelValue(wheel, value) {
  const previous = wheelValue(wheel);
  if (value === previous) return;
  wheel.children[previous].classList.remove("selected");
  wheel.children[value].classList.add("selected");
  wheel.setAttribute("aria-valuenow", value);
  refreshEditor();
}

function moveDurationWheel(wheel, value) {
  wheel.scrollTop = value * wheel.firstElementChild.getBoundingClientRect().height;
  updateWheelValue(wheel, value);
}

function editorConfig() {
  const config = {};
  for (const field of fields[editor.mode]) {
    const [first, second] = durationList.querySelectorAll(`[data-timer-field="${field}"]`);
    if (countFields.includes(field)) {
      if (!first.validity.valid) return null;
      config[field] = first.valueAsNumber;
    } else {
      config[field] = wheelValue(first) * 60 + wheelValue(second);
    }
  }
  return config;
}

function editorSnapshot() {
  return JSON.stringify([editor.kind, editor.mode, byId("preset-name").value, editorConfig()]);
}

function hasUnsavedEditor() {
  const editorOpen = view === "editor" || (view === "settings" && settingsReturn === "editor");
  return editorOpen && editor.initial !== editorSnapshot();
}

function preventEditorUnload(event) {
  event.preventDefault();
  event.returnValue = "";
}

function syncEditorUnload() {
  if (hasUnsavedEditor()) window.addEventListener("beforeunload", preventEditorUnload);
  else window.removeEventListener("beforeunload", preventEditorUnload);
}

function askConfirmation({ title, description, label, action, cancel, destructive = true }) {
  const dialog = byId("confirm-dialog");
  if (dialog.open) return;
  pendingConfirmation = { action, cancel };
  text("confirm-title", title);
  text("confirm-description", description);
  text("confirm-action", label);
  byId("confirm-action").className = `button ${destructive ? "button-danger" : "button-primary"}`;
  dialog.showModal();
}

function finishConfirmation(event) {
  event.preventDefault();
  const confirmation = pendingConfirmation;
  pendingConfirmation = undefined;
  event.currentTarget.close();
  if (event.submitter?.value === "confirm") confirmation.action();
  else confirmation.cancel?.();
}

function leaveEditor(action, cancel) {
  if (!hasUnsavedEditor()) {
    action();
    return;
  }
  askConfirmation({
    title: "Discard timer changes?",
    description: "Your changes to this timer will be lost.",
    label: "Discard changes", action, cancel,
  });
}

function refreshEditor() {
  const named = editor.kind !== "base";
  const creating = editor.kind === "new" || editor.kind === "copy";
  text("editor-title", creating ? "New timer" : modeNames[editor.mode]);
  byId("preset-fields").hidden = !named;
  byId("preset-name").required = named;
  byId("preset-mode").disabled = editor.kind !== "new";
  document.querySelector('[data-action="save-as"]').hidden = creating;
  byId("editor-note").hidden = true;
  const isStopwatch = editor.mode === "stopwatch";
  byId("editor-total-wrap").hidden = isStopwatch;
  const config = editorConfig();
  editor.total = !isStopwatch && validTimer(config, editor.mode) ? buildTimeline(config).total : 0;
  text("editor-total", editor.total ? time(editor.total / 1000) : "—");
  if (view === "editor") drawFinishTime("editor-finish", Date.now(), editor.total, true);
  syncEditorUnload();
}

function openEditor(kind, preset) {
  editorReturn = view;
  const editorMode = preset?.mode ?? (Object.hasOwn(modeNames, mode) ? mode : "rounds");
  editor = { kind, mode: editorMode, id: preset?.id };
  byId("preset-name").value = preset?.name ?? "";
  byId("preset-mode").value = editorMode;
  const config = kind === "new" ? DEFAULT_TIMERS[editorMode] : baseTimers[editorMode];
  renderEditorFields(preset?.config ?? config);
  editor.initial = editorSnapshot();
  refreshEditor();
  swapView("editor");
}

function showEditorNote(message) {
  text("editor-note", message);
  byId("editor-note").hidden = false;
}

function readEditorConfig() {
  if (!byId("timer-form").reportValidity()) return null;
  const config = editorConfig();
  if (!validTimer(config, editor.mode)) {
    showEditorNote("Set Work to at least one second.");
    byId("duration-list").querySelector('[data-timer-field="work"]').focus();
    return null;
  }
  return config;
}

function saveAs() {
  if (!readEditorConfig()) return;
  const dirty = hasUnsavedEditor();
  const input = byId("preset-name");
  input.value = editor.kind === "preset" ? `${input.value.slice(0, 43)} copy` : "";
  editor.kind = "copy";
  delete editor.id;
  if (!dirty) editor.initial = editorSnapshot();
  refreshEditor();
  input.focus();
  input.select();
}

function closeEditor() {
  leaveEditor(() => swapView(editorReturn));
}

function saveTimer(event) {
  event.preventDefault();
  const config = readEditorConfig();
  if (!config) return;
  const { kind, mode: editorMode, id } = editor;

  if (kind === "base") {
    baseTimers[editorMode] = config;
    if (interval?.mode === editorMode && !activeInterval()) resetInterval();
  } else {
    const name = byId("preset-name").value.trim();
    if (!name) {
      showEditorNote("Enter a name for this timer.");
      byId("preset-name").focus();
      return;
    }
    const key = id ?? (crypto.randomUUID?.() ?? `timer-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const preset = { id: key, name, mode: editorMode, config };
    if (id) presets = presets.map((item) => item.id === id ? preset : item);
    else presets.push(preset);
    if (editorReturn === "interval" || editorReturn === "stopwatch") {
      selectPreset(editorMode, key);
      if (interval?.mode === editorMode && !activeInterval()) resetInterval();
    }
  }

  announce("Timer saved.");
  persist();
  swapView(editorReturn);
}

function selectPreset(timerMode, id) {
  if (!id) {
    delete selected[timerMode];
    return;
  }
  selected[timerMode] = id;
  recentPresets = [id, ...recentPresets.filter((recentId) => recentId !== id)];
}

function choosePreset(trigger) {
  const choices = new Map(presets.filter((preset) => preset.mode === mode).map((preset) => [preset.id, preset]));
  const ids = new Set([selected[mode], ...recentPresets, ...choices.keys()]);
  const defaultChoice = { mode, name: `Default ${modeNames[mode]}`, config: baseTimers[mode] };
  const current = selectedPreset(mode)?.id;
  const list = [defaultChoice, ...Array.from(ids, (id) => choices.get(id)).filter(Boolean)];
  byId("preset-choices").replaceChildren(...list.map((preset) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "preset-open";
    button.textContent = preset.name;
    if (preset.id === current) button.setAttribute("aria-current", "true");
    if (preset.id) {
      row.dataset.preset = preset.id;
      button.dataset.action = "open-preset";
    } else {
      button.dataset.action = "load-default";
      button.dataset.defaultMode = mode;
    }
    row.append(button);
    return row;
  }));
  trigger.focus({ preventScroll: true });
  byId("preset-picker").showModal();
}

function makePresetRow(preset) {
  const item = document.createElement("li");
  item.innerHTML = `<button type="button" class="preset-open" data-action="open-preset">
    <span><strong></strong><small></small></span><svg class="icon" aria-hidden="true"><use href="#i-next"/></svg></button>
    <button type="button" class="button button-quiet button-icon" data-action="edit-preset"><svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg></button>
    <button type="button" class="button button-quiet button-icon" data-action="delete-preset"><svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg></button>`;
  item.dataset.preset = preset.id;
  item.querySelector("strong").textContent = preset.name;
  const detail = preset.mode === "stopwatch"
    ? (preset.config.timeLap ? `lap cue every ${time(preset.config.timeLap)}` : "manual laps")
    : time(buildTimeline(preset.config).total / 1000);
  item.querySelector("small").textContent = `${modeNames[preset.mode]} · ${detail}`;
  item.querySelector('[data-action="edit-preset"]').setAttribute("aria-label", `Edit ${preset.name}`);
  item.querySelector('[data-action="delete-preset"]').setAttribute("aria-label", `Delete ${preset.name}`);
  return item;
}

function drawPresets() {
  const rows = presets.map(makePresetRow);
  for (const timerMode of Object.keys(modeNames)) {
    if (!selectedPreset(timerMode)) continue;
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-quiet";
    button.dataset.action = "load-default";
    button.dataset.defaultMode = timerMode;
    button.textContent = `Use default ${modeNames[timerMode]}`;
    item.append(button);
    rows.push(item);
  }
  byId("presets").replaceChildren(...rows);
  byId("presets-empty").hidden = presets.length > 0;
}

function loadPreset(preset) {
  const isStopwatch = preset.mode === "stopwatch";
  if (isStopwatch ? stopwatch.config : activeInterval()) {
    const target = isStopwatch ? "stopwatch" : interval.mode;
    const label = isStopwatch ? "stopwatch" : "workout";
    askConfirmation({
      title: isStopwatch ? "Stopwatch in progress" : "Workout in progress",
      description: isStopwatch ? "Reset the current stopwatch before loading another timer."
        : "Finish or reset the current workout before loading another timer.",
      label: `Return to ${label}`, action: () => navigate(target), destructive: false,
    });
    return;
  }
  if (byId("preset-picker").open) byId("preset-picker").close();
  selectPreset(preset.mode, preset.id);
  if (!isStopwatch) resetInterval();
  persist();
  navigate(preset.mode);
}

function confirmDeletion(preset) {
  deleteId = preset.id;
  const dialog = byId("delete-dialog");
  dialog.returnValue = "";
  text("delete-description", `“${preset.name}” will be removed from your saved timers.`);
  dialog.showModal();
}

function deletePreset() {
  presets = presets.filter((preset) => preset.id !== deleteId);
  recentPresets = recentPresets.filter((id) => id !== deleteId);
  for (const key of Object.keys(modeNames)) {
    if (selected[key] === deleteId) delete selected[key];
  }
  announce("Timer deleted.");
  persist();
  drawPresets();
  byId("more-title").focus();
}

const settingsForm = byId("settings-form");

function drawSettings() {
  for (const [key, value] of Object.entries(settings)) {
    const control = settingsForm.elements.namedItem(key);
    if (!control) continue;
    if (control.type === "checkbox") control.checked = value;
    else control.value = value;
  }
  text("volume-value", `${settings.volume}%`);
  document.body.classList.toggle("pale", settings.pale);
}

function changeSetting(event) {
  const { name, value, type, checked } = event.target;
  if (!Object.hasOwn(DEFAULT_SETTINGS, name)) return;
  settings[name] = type === "checkbox" ? checked : type === "range" ? Number(value) : value;
  if (["voice", "sound", "soundStyle", "volume"].includes(name)) {
    cues.stop();
    cues.prepare(settings, false);
    if (stopwatch.startedAt !== null) {
      stopwatchCues.stop();
      stopwatchCues.prepare(stopwatchAudioSettings(), false);
    }
  }
  drawSettings();
  drawLaps();
  syncWake(true);
  persist();
}

const actions = {
  settings: () => {
    if (view === "settings") return;
    settingsReturn = view;
    swapView("settings");
  },
  "close-settings": () => swapView(settingsReturn),
  "edit-timer": () => {
    const preset = selectedPreset(mode);
    openEditor(preset ? "preset" : "base", preset);
  },
  "return-workout": (button) => navigate(button.dataset.mode),
  "choose-preset": choosePreset,
  "interval-main": toggleInterval,
  "interval-reset": () => askConfirmation({
    title: "Reset workout?", description: "Your current workout progress will be cleared.",
    label: "Reset workout", action: () => {
      resetInterval();
      byId("interval-main").focus({ preventScroll: true });
    },
  }),
  "interval-skip": skipInterval,
  "repeat-workout": () => {
    startWorkout(interval.config, interval.name);
    byId("interval-main").focus({ preventScroll: true });
  },
  "done-workout": () => {
    resetInterval();
    byId("interval-title").focus({ preventScroll: true });
  },
  "stopwatch-main": toggleStopwatch,
  "stopwatch-lap": addLap,
  "stopwatch-reset": () => askConfirmation({
    title: "Reset stopwatch?", description: "Elapsed time and recorded laps will be cleared.",
    label: "Reset stopwatch", action: () => {
      resetStopwatch();
      byId("stopwatch-main").focus({ preventScroll: true });
    },
  }),
  "show-laps": () => swapView("laps"),
  "close-laps": () => {
    swapView("stopwatch");
    byId("show-laps").focus({ preventScroll: true });
  },
  "new-timer": () => openEditor("new"),
  "close-editor": closeEditor,
  "save-as": saveAs,
  install: () => pwa.install(),
  "dismiss-install": () => pwa.dismissInstall(),
  update: () => pwa.applyUpdate(),
  "dismiss-update": () => pwa.dismissUpdate(),
  "preview-cues": () => { cues.prepare(settings); cues.play("work", settings); },
  "load-default": (button) => loadPreset({ mode: button.dataset.defaultMode }),
  "open-preset": loadPreset,
  "edit-preset": (preset) => openEditor("preset", preset),
  "delete-preset": confirmDeletion,
};

document.addEventListener("click", (event) => {
  if (event.isTrusted) {
    if (interval?.startedAt != null) cues.prepare(settings);
    if (stopwatch.startedAt !== null) stopwatchCues.prepare(stopwatchAudioSettings());
    syncWake(true);
  }
  const button = event.target.closest("[data-action]");
  if (button) {
    const row = button.closest("[data-preset]");
    const preset = row && presets.find((item) => item.id === row.dataset.preset);
    actions[button.dataset.action]?.(preset ?? button);
    return;
  }

  const link = event.target.closest(".tab-bar a, .brand");
  if (link && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    navigate(link.dataset.mode ?? "rounds");
  }
});

byId("delete-dialog").addEventListener("close", (event) => {
  if (event.target.returnValue === "delete") deletePreset();
});
const confirmDialog = byId("confirm-dialog");
confirmDialog.addEventListener("submit", finishConfirmation);
confirmDialog.addEventListener("cancel", finishConfirmation);
byId("timer-form").addEventListener("submit", saveTimer);
byId("preset-name").addEventListener("input", syncEditorUnload);
durationList.addEventListener("input", refreshEditor);
durationList.addEventListener("scroll", ({ target }) => {
  if (!target.matches(".duration-wheel")) return;
  const step = target.firstElementChild.getBoundingClientRect().height;
  if (!step) return;
  const value = Math.max(0, Math.min(durationWheelMax, Math.round(target.scrollTop / step)));
  updateWheelValue(target, value);
}, true);
durationList.addEventListener("click", ({ target }) => {
  if (!target.matches("[data-wheel-value]")) return;
  const wheel = target.parentElement;
  wheel.focus({ preventScroll: true });
  moveDurationWheel(wheel, Number(target.dataset.wheelValue));
});
durationList.addEventListener("keydown", (event) => {
  const wheel = event.target;
  if (!wheel.matches(".duration-wheel")) return;
  const current = wheelValue(wheel);
  const values = {
    ArrowUp: current + 1, ArrowDown: current - 1, PageUp: current + 10, PageDown: current - 10,
    Home: 0, End: durationWheelMax,
  };
  if (!Object.hasOwn(values, event.key)) return;
  event.preventDefault();
  moveDurationWheel(wheel, Math.max(0, Math.min(durationWheelMax, values[event.key])));
});
byId("preset-mode").addEventListener("change", (event) => {
  editor.mode = event.target.value;
  renderEditorFields(DEFAULT_TIMERS[editor.mode]);
  alignDurationWheels();
  refreshEditor();
});
settingsForm.addEventListener("input", changeSetting);
settingsForm.addEventListener("submit", (event) => event.preventDefault());

window.addEventListener("hashchange", (event) => {
  leaveEditor(() => setMode(readMode()), () => history.pushState(null, "", event.oldURL));
});
const syncVisibility = () => {
  if (document.hidden) {
    cues.interrupt();
    stopwatchCues.interrupt();
  }
  syncInterval(true);
  syncStopwatch();
  syncWake(true);
};
document.addEventListener("visibilitychange", syncVisibility);
window.addEventListener("pageshow", syncVisibility);
followVisualViewport();

const pwa = setupPwa({
  canReload: () => !timerRunning() && view !== "editor" && !(view === "settings" && settingsReturn === "editor"),
  openInstallGuide: () => navigate("more", () => {
    byId("install-title").focus({ preventScroll: true });
    byId("install-guide").scrollIntoView({ block: "nearest" });
  }),
  announce,
});

drawSettings();
drawLaps();
setMode(mode, false);
