// Herramientas del Team: registro de pesos, cronómetro / descanso con aviso push y calculadora de calorías
import { db, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, collection, query, orderBy, limit, serverTimestamp, Timestamp } from "../firebase.js";
import { $, $$, esc, icon, toast, setBusy, confirmDialog, lineChart, fmtDate, ymd, enhance } from "../ui.js";
import { EXERCISES, matchExercise } from "../exercises.js";
import { DAYS_ORDER } from "../docs.js";
import { enableNotifications, notifState } from "../reminders.js";
import { FOODS, GROUPS, searchFoods, portion, substitute, similarFoods, foodsInText, MACRO_NAME } from "../foods.js";

const back = (title) => `<div class="sub-head reveal"><a href="#/app" class="icon-btn" aria-label="Volver">${icon("back")}</a><h2>${esc(title)}</h2><span></span></div>`;
const r1 = (n) => Math.round(n * 10) / 10;
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
const mmss = (ms, tenths = false) => {
  const neg = ms < 0; ms = Math.abs(ms);
  const t = Math.floor(ms / 1000), m = Math.floor(t / 60), s = t % 60;
  return `${neg ? "-" : ""}${m}:${String(s).padStart(2, "0")}${tenths ? `<small>.${Math.floor((ms % 1000) / 100)}</small>` : ""}`;
};

/* =========================================================
   1) REGISTRO DE PESOS (máquinas / ejercicios)
   ========================================================= */
async function routineExercises(memberId) {
  try {
    const d = (await getDoc(doc(db, "members", memberId, "plan", "routine"))).data();
    const today = DAYS_ORDER[(new Date().getDay() + 6) % 7];
    const pick = (k) => (d?.days?.[k] || "").split("\n").map((l) => l.trim()).filter(Boolean);
    const lines = pick(today).length ? pick(today) : DAYS_ORDER.flatMap(pick);
    const names = lines.map((l) => matchExercise(l)?.name || l.replace(/^[\d\-.•*)\s]+/, "").split(/[:\-–(]|\d+\s*[x×]/)[0].trim()).filter((x) => x.length > 2);
    return [...new Set(names)].slice(0, 12);
  } catch { return []; }
}

export async function pesos(el, S) {
  const unit0 = localStorage.getItem("ts_lift_unit") || "kg";
  el.innerHTML = `${back("Mis pesos")}
    <form class="card form reveal" data-f novalidate>
      <h3 class="h3">Registrar</h3>
      <div class="chips" data-quick></div>
      <label class="field"><span>Ejercicio o máquina</span><input class="inp" name="ex" list="ts-ex-list" maxlength="60" placeholder="Ej. Prensa de pierna" required autocomplete="off"></label>
      <datalist id="ts-ex-list">${EXERCISES.map((e) => `<option value="${esc(e.name)}">`).join("")}</datalist>
      <div class="grid3">
        <label class="field"><span>Peso</span><input class="inp lg" name="w" type="number" inputmode="decimal" min="0" max="1000" step="0.5" placeholder="0" required></label>
        <label class="field"><span>Reps</span><input class="inp lg" name="reps" type="number" inputmode="numeric" min="1" max="100" placeholder="10"></label>
        <label class="field"><span>Series</span><input class="inp lg" name="sets" type="number" inputmode="numeric" min="1" max="20" placeholder="4"></label>
      </div>
      <div class="row between gap wrap">
        <div class="seg" data-unit>${["kg", "lb"].map((u) => `<button type="button" data-u="${u}" class="${u === unit0 ? "on" : ""}">${u}</button>`).join("")}</div>
        <input class="inp grow" name="note" maxlength="120" placeholder="Nota (opcional): asiento 4, agarre cerrado…">
      </div>
      <button class="btn btn-metal w100 lg" data-submit>${icon("plus")} Guardar</button>
    </form>
    <div class="row between mt reveal"><h3 class="h3" style="margin:0">Mi historial</h3><div class="input" style="max-width:200px">${icon("search")}<input data-q placeholder="Buscar…"></div></div>
    <div class="stack mt-s" data-list><div class="center pad"><span class="spinner"></span></div></div>`;
  const f = $("[data-f]", el);
  let unit = unit0;
  $$("[data-u]", f).forEach((b) => (b.onclick = () => { unit = b.dataset.u; localStorage.setItem("ts_lift_unit", unit); $$("[data-u]", f).forEach((x) => x.classList.toggle("on", x === b)); }));
  routineExercises(S.id).then((names) => {
    const box = $("[data-quick]", f); if (!box || !names.length) return;
    box.innerHTML = `<small class="muted block mb-s">De tu rutina:</small>` + names.map((n) => `<button type="button" class="chip-btn" data-n="${esc(n)}">${esc(n)}</button>`).join("");
    $$("[data-n]", box).forEach((b) => (b.onclick = () => { f.ex.value = b.dataset.n; fillLast(); f.w.focus(); }));
  });

  let all = [];
  const col = collection(db, "members", S.id, "lifts");
  const load = async () => {
    const snap = await getDocs(query(col, orderBy("at", "desc"), limit(600)));
    all = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    draw();
  };
  // Al escribir un ejercicio ya registrado, se sugiere el último peso
  const fillLast = () => {
    const last = all.find((x) => norm(x.exercise) === norm(f.ex.value));
    if (last && !f.w.value) { f.w.placeholder = `${last.weight} (último)`; f.reps.placeholder = last.reps || "10"; f.sets.placeholder = last.sets || "4"; }
  };
  f.ex.addEventListener("change", fillLast);
  let q = "";
  $("[data-q]", el).oninput = (e) => { q = norm(e.target.value); draw(); };
  const draw = () => {
    const L = $("[data-list]", el);
    const groups = new Map();
    for (const x of all) { const k = norm(x.exercise); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
    const list = [...groups.values()].filter((g) => !q || norm(g[0].exercise).includes(q));
    if (!list.length) { L.innerHTML = `<div class="card center muted">${all.length ? "Sin resultados" : "Aún no registras pesos. Anota el peso que usas en cada máquina y verás tu avance."}</div>`; return; }
    L.innerHTML = list.map((g, gi) => {
      const kg = (x) => (x.unit === "lb" ? x.weight * 0.4536 : x.weight);
      const best = g.reduce((a, b) => (kg(b) > kg(a) ? b : a));
      const last = g[0];
      const pts = g.slice(0, 12).reverse().map((x) => ({ label: fmtDate(x.date).slice(0, 6), v: +x.weight }));
      return `<details class="card lift reveal" ${gi === 0 ? "open" : ""}><summary>
          <div class="grow"><b>${esc(last.exercise)}</b><small class="muted block">Último: ${last.weight} ${last.unit}${last.reps ? ` × ${last.reps}` : ""}${last.sets ? ` · ${last.sets} series` : ""} · ${fmtDate(last.date)}</small></div>
          <span class="pr">${icon("flame")} ${best.weight} ${best.unit}</span></summary>
        ${pts.length > 1 ? lineChart(pts, { height: 120, unit: " " + last.unit }) : ""}
        <div class="list">${g.slice(0, 20).map((x) => `<div class="li"><div class="grow"><b class="mono">${x.weight} ${x.unit}</b>${x.reps ? ` × ${x.reps}` : ""}${x.sets ? ` · ${x.sets} series` : ""}<small class="block muted">${fmtDate(x.date)}${x.note ? " · " + esc(x.note) : ""}</small></div>
          <button type="button" class="icon-btn sm danger" data-del="${x.id}" aria-label="Borrar">${icon("trash")}</button></div>`).join("")}</div></details>`;
    }).join("");
    $$("[data-del]", L).forEach((b) => (b.onclick = async () => {
      if (!(await confirmDialog("¿Borrar este registro?", "Borrar"))) return;
      await deleteDoc(doc(col, b.dataset.del)); all = all.filter((x) => x.id !== b.dataset.del); draw();
    }));
    enhance(L);
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const exercise = f.ex.value.trim().slice(0, 60), weight = Number(f.w.value);
    if (exercise.length < 2) return toast("Escribe el ejercicio o máquina", "err");
    if (!(weight >= 0 && weight <= 1000) || f.w.value === "") return toast("Escribe el peso", "err");
    const data = { exercise, weight: r1(weight), unit, date: ymd(), at: serverTimestamp() };
    const reps = parseInt(f.reps.value), sets = parseInt(f.sets.value);
    if (reps > 0 && reps <= 100) data.reps = reps;
    if (sets > 0 && sets <= 20) data.sets = sets;
    if (f.note.value.trim()) data.note = f.note.value.trim().slice(0, 120);
    const btn = $("[data-submit]", f); setBusy(btn, true, "Guardando…");
    try {
      const prevBest = all.filter((x) => norm(x.exercise) === norm(exercise) && x.unit === unit).reduce((m, x) => Math.max(m, x.weight), 0);
      const ref = await addDoc(col, data);
      all.unshift({ id: ref.id, ...data });
      toast(prevBest && weight > prevBest ? `¡Nuevo récord en ${exercise}! 🔥` : "Peso guardado");
      f.w.value = ""; f.note.value = ""; draw();
    } catch (err) { console.error(err); toast("No se pudo guardar", "err"); }
    setBusy(btn, false);
  };
  load().catch((e) => { console.error(e); $("[data-list]", el).innerHTML = `<div class="card center muted">No se pudo cargar tu historial</div>`; });
}

/* =========================================================
   2) CRONÓMETRO Y DESCANSO
   El descanso se guarda con su hora de término (sigue aunque se cierre la app);
   el servidor manda la notificación al llegar a 0 aunque el teléfono esté bloqueado.
   ========================================================= */
const TKEY = "ts_rest", SKEY = "ts_stopwatch";
const rest = { endAt: 0, dur: 0, label: "", paused: 0, memberId: null, fired: false };
const subs = new Set();
let tickTimer = null, audioCtx = null;
try { Object.assign(rest, JSON.parse(localStorage.getItem(TKEY) || "{}")); } catch {}
const saveRest = () => localStorage.setItem(TKEY, JSON.stringify(rest));
export const restLeft = () => (rest.paused ? rest.paused : rest.endAt ? rest.endAt - Date.now() : 0);
export const restActive = () => !!(rest.endAt || rest.paused) && !rest.fired;
export function onRest(fn) { subs.add(fn); ensureTick(); return () => subs.delete(fn); }
function ensureTick() {
  if (tickTimer || !restActive()) return;
  tickTimer = setInterval(() => {
    if (!restActive()) { clearInterval(tickTimer); tickTimer = null; subs.forEach((f) => f()); return; }
    if (!rest.paused && rest.endAt - Date.now() <= 0) fire();
    subs.forEach((f) => f());
  }, 200);
}
const timerRef = (id) => doc(db, "timers", id);
function beep() {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.35, 0.7].forEach((t) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.4, audioCtx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + t + 0.28);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.3);
    });
  } catch {}
}
async function fire() {
  if (rest.fired) return;
  rest.fired = true; saveRest();
  if (Date.now() - rest.endAt > 60000) return; // terminó hace rato (la app estaba cerrada): ya le llegó el aviso del servidor
  const visible = document.visibilityState === "visible";
  if (visible) {
    beep(); navigator.vibrate?.([300, 120, 300, 120, 500]);
    toast(`⏱ ¡Tiempo! ${rest.label || "Terminó tu descanso"}`);
    // La app está a la vista: el servidor ya no necesita mandar el aviso
    if (rest.memberId) setDoc(timerRef(rest.memberId), { status: "visto", at: serverTimestamp() }, { merge: true }).catch(() => {});
  } else if ("Notification" in window && Notification.permission === "granted") {
    navigator.serviceWorker?.ready.then((r) => r.showNotification("⏱ ¡Tiempo!", { body: rest.label || "Terminó tu descanso. ¡A la siguiente serie!", tag: "ts-timer", renotify: true, vibrate: [300, 120, 300], icon: "assets/icon-192.png", data: { link: "./#/app/cronometro" } })).catch(() => {});
  }
}
export async function startRest(memberId, secs, label = "") {
  try { audioCtx ??= new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume?.(); } catch {} // se desbloquea el sonido con el toque
  Object.assign(rest, { endAt: Date.now() + secs * 1000, dur: secs * 1000, label, paused: 0, memberId, fired: false });
  saveRest(); ensureTick(); subs.forEach((f) => f());
  try {
    await setDoc(timerRef(memberId), { endAt: Timestamp.fromMillis(rest.endAt), secs, label: label.slice(0, 60), status: "activo", at: serverTimestamp() });
  } catch (e) { console.warn("timer", e); }
}
export async function stopRest() {
  const id = rest.memberId;
  Object.assign(rest, { endAt: 0, dur: 0, paused: 0, fired: false });
  saveRest(); subs.forEach((f) => f());
  if (id) setDoc(timerRef(id), { status: "cancelado", at: serverTimestamp() }, { merge: true }).catch(() => {});
}
async function pauseRest() {
  if (rest.paused) { // reanudar
    rest.endAt = Date.now() + rest.paused; rest.paused = 0; saveRest(); ensureTick();
    if (rest.memberId) setDoc(timerRef(rest.memberId), { endAt: Timestamp.fromMillis(rest.endAt), status: "activo", at: serverTimestamp() }, { merge: true }).catch(() => {});
  } else {
    rest.paused = Math.max(0, rest.endAt - Date.now()); saveRest();
    if (rest.memberId) setDoc(timerRef(rest.memberId), { status: "pausado", at: serverTimestamp() }, { merge: true }).catch(() => {});
  }
  subs.forEach((f) => f());
}

// Cronómetro libre: tiempo en cada ejercicio y en cada descanso (vueltas)
const sw = { running: false, startAt: 0, acc: 0, phase: "ejercicio", phaseAt: 0, laps: [] };
try { Object.assign(sw, JSON.parse(localStorage.getItem(SKEY) || "{}")); } catch {}
const saveSw = () => localStorage.setItem(SKEY, JSON.stringify(sw));
const swTotal = () => sw.acc + (sw.running ? Date.now() - sw.startAt : 0);

export async function cronometro(el, S) {
  S.tmode ??= restActive() ? "descanso" : sessionStorage.getItem("ts_tmode") || "cronometro";
  const PRESETS = [30, 45, 60, 90, 120, 180, 300];
  let custom = Number(localStorage.getItem("ts_rest_secs")) || 90;
  el.innerHTML = `${back("Cronómetro")}
    <div class="seg reveal" data-modes><button data-m="cronometro">Cronómetro</button><button data-m="descanso">Descanso</button></div>
    <div data-pane class="mt"></div>`;
  const pane = $("[data-pane]", el);
  let unsub = null, raf = 0;
  const cleanup = () => { unsub?.(); unsub = null; cancelAnimationFrame(raf); };
  const setMode = (m) => {
    cleanup(); S.tmode = m; sessionStorage.setItem("ts_tmode", m);
    $$("[data-m]", el).forEach((b) => b.classList.toggle("on", b.dataset.m === m));
    m === "descanso" ? drawRest() : drawSw();
  };
  $$("[data-m]", el).forEach((b) => (b.onclick = () => setMode(b.dataset.m)));
  // Al salir de la sección se detiene la animación (el descanso sigue corriendo)
  const obs = new MutationObserver(() => { if (!pane.isConnected) { cleanup(); obs.disconnect(); } });
  obs.observe(document.body, { childList: true, subtree: true });

  function drawSw() {
    pane.innerHTML = `<div class="card timer-card reveal in">
        <div class="phase" data-phase></div>
        <div class="timer-big mono" data-t>0:00</div>
        <div class="timer-sub mono muted" data-seg></div>
        <div class="timer-btns">
          <button class="btn btn-ghost lg" data-reset>${icon("refresh")}</button>
          <button class="btn btn-metal lg grow" data-go></button>
          <button class="btn btn-ghost lg" data-lap></button>
        </div>
        <div class="kpis row gap wrap mt" data-tot></div>
      </div>
      <div class="card mt reveal in"><h3 class="h3">Vueltas</h3><div class="list laps" data-laps></div></div>`;
    const paint = () => {
      const t = swTotal(), seg = t - sw.phaseAt;
      $("[data-t]", pane).innerHTML = mmss(t, true);
      $("[data-seg]", pane).textContent = sw.running || t ? `${sw.phase === "ejercicio" ? "Ejercicio" : "Descanso"} actual: ${mmss(seg).replace(/<[^>]+>/g, "")}` : "Toca iniciar y cambia entre ejercicio y descanso";
    };
    const paintStatic = () => {
      $("[data-phase]", pane).innerHTML = `<span class="phase-dot ${sw.phase}"></span>${sw.phase === "ejercicio" ? "Ejercicio" : "Descanso"}`;
      $("[data-go]", pane).innerHTML = sw.running ? `${icon("pause")} Pausar` : `${icon("play")} ${swTotal() ? "Continuar" : "Iniciar"}`;
      $("[data-lap]", pane).innerHTML = sw.phase === "ejercicio" ? "Descanso" : "Ejercicio";
      $("[data-lap]", pane).disabled = !sw.running;
      const ex = sw.laps.filter((l) => l.type === "ejercicio"), re = sw.laps.filter((l) => l.type === "descanso");
      const sum = (a) => a.reduce((s, l) => s + l.ms, 0);
      $("[data-tot]", pane).innerHTML = sw.laps.length ? `<div><small>Series</small><b>${ex.length}</b></div><div><small>En ejercicio</small><b>${mmss(sum(ex))}</b></div><div><small>En descanso</small><b>${mmss(sum(re))}</b></div>` : "";
      $("[data-laps]", pane).innerHTML = sw.laps.length ? sw.laps.slice().reverse().map((l, i) => {
        const n = sw.laps.filter((x, k) => x.type === l.type && k <= sw.laps.length - 1 - i).length;
        return `<div class="li"><span class="phase-dot ${l.type}"></span><div class="grow">${l.type === "ejercicio" ? `Serie ${n}` : `Descanso ${n}`}</div><b class="mono">${mmss(l.ms)}</b></div>`;
      }).join("") : `<p class="muted small">Cada vez que cambies de ejercicio a descanso se guarda el tiempo de esa parte.</p>`;
    };
    const loop = () => { paint(); raf = requestAnimationFrame(loop); };
    $("[data-go]", pane).onclick = () => {
      if (sw.running) { sw.acc = swTotal(); sw.running = false; }
      else { if (!swTotal()) { sw.phaseAt = 0; sw.laps = []; } sw.startAt = Date.now(); sw.running = true; }
      saveSw(); paintStatic();
    };
    $("[data-lap]", pane).onclick = () => {
      const t = swTotal();
      sw.laps.push({ type: sw.phase, ms: t - sw.phaseAt });
      sw.phase = sw.phase === "ejercicio" ? "descanso" : "ejercicio"; sw.phaseAt = t;
      navigator.vibrate?.(40); saveSw(); paintStatic();
    };
    $("[data-reset]", pane).onclick = async () => {
      if (swTotal() && !(await confirmDialog("¿Reiniciar el cronómetro y borrar las vueltas?", "Reiniciar"))) return;
      Object.assign(sw, { running: false, startAt: 0, acc: 0, phase: "ejercicio", phaseAt: 0, laps: [] }); saveSw(); paintStatic(); paint();
    };
    paintStatic(); loop();
  }

  function drawRest() {
    pane.innerHTML = `<div class="card timer-card reveal in">
        <div class="ring" data-ring><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="ring-bg"/><circle cx="60" cy="60" r="54" class="ring-fg" data-arc/></svg>
          <div class="ring-in"><div class="timer-big mono" data-t>0:00</div><small class="muted" data-lbl></small></div></div>
        <div data-setup>
          <div class="presets-t">${PRESETS.map((s) => `<button type="button" class="chip-btn" data-s="${s}">${s < 60 ? s + " s" : mmss(s * 1000)}</button>`).join("")}</div>
          <div class="row gap center-row mt-s"><button class="icon-btn" data-dec aria-label="Menos">${icon("minus")}</button><b class="mono custom-t" data-custom></b><button class="icon-btn" data-inc aria-label="Más">${icon("plus")}</button></div>
          <input class="inp mt-s" data-label maxlength="60" placeholder="¿De qué es? (opcional) Ej. Sentadilla">
          <button class="btn btn-metal w100 lg mt" data-start>${icon("play")} Iniciar descanso</button>
        </div>
        <div class="timer-btns" data-run hidden>
          <button class="btn btn-ghost lg" data-cancel>${icon("x")} Cancelar</button>
          <button class="btn btn-metal lg grow" data-pause></button>
          <button class="btn btn-ghost lg" data-plus>+15 s</button>
        </div>
        <p class="small muted center mt" data-hint></p>
      </div>`;
    const arc = $("[data-arc]", pane), C = 2 * Math.PI * 54;
    arc.style.strokeDasharray = C;
    const paintCustom = () => { $("[data-custom]", pane).textContent = mmss(custom * 1000); $$("[data-s]", pane).forEach((b) => b.classList.toggle("on", +b.dataset.s === custom)); };
    const paint = () => {
      const active = restActive();
      $("[data-setup]", pane).hidden = active; $("[data-run]", pane).hidden = !active;
      const left = active ? restLeft() : custom * 1000;
      $("[data-t]", pane).innerHTML = mmss(Math.max(0, left + 999));
      $("[data-lbl]", pane).textContent = active ? (rest.paused ? "En pausa" : rest.label || "Descansando") : rest.fired && rest.endAt ? "¡Tiempo!" : "Descanso";
      arc.style.strokeDashoffset = active && rest.dur ? C * (1 - Math.max(0, left) / rest.dur) : 0;
      $("[data-ring]", pane).classList.toggle("done", !active && rest.fired);
      if (active) $("[data-pause]", pane).innerHTML = rest.paused ? `${icon("play")} Reanudar` : `${icon("pause")} Pausar`;
    };
    const hint = () => {
      const st = notifState();
      $("[data-hint]", pane).innerHTML = st === "granted"
        ? `${icon("bell")} Te avisamos al llegar a 0, aunque bloquees el teléfono o cierres la app.`
        : st === "unsupported" ? "Para recibir el aviso con el teléfono bloqueado, instala la app (en iPhone: Compartir → Agregar a inicio)."
        : `Para que te avise aunque bloquees el teléfono:<br><button class="btn btn-ghost sm mt-s" data-perm>${icon("bell")} Activar notificaciones</button>`;
      $("[data-perm]", pane)?.addEventListener("click", async () => { await enableNotifications(`member:${S.id}`); hint(); });
    };
    $$("[data-s]", pane).forEach((b) => (b.onclick = () => { custom = +b.dataset.s; localStorage.setItem("ts_rest_secs", custom); paintCustom(); paint(); }));
    $("[data-dec]", pane).onclick = () => { custom = Math.max(5, custom - 15); localStorage.setItem("ts_rest_secs", custom); paintCustom(); paint(); };
    $("[data-inc]", pane).onclick = () => { custom = Math.min(3600, custom + 15); localStorage.setItem("ts_rest_secs", custom); paintCustom(); paint(); };
    $("[data-start]", pane).onclick = async () => {
      if (notifState() === "default") enableNotifications(`member:${S.id}`).then(hint).catch(() => {});
      await startRest(S.id, custom, $("[data-label]", pane).value.trim());
    };
    $("[data-cancel]", pane).onclick = () => stopRest();
    $("[data-pause]", pane).onclick = () => pauseRest();
    $("[data-plus]", pane).onclick = () => {
      if (rest.paused) rest.paused += 15000; else { rest.endAt += 15000; }
      rest.dur += 15000; saveRest(); paint();
      if (rest.memberId && !rest.paused) setDoc(timerRef(rest.memberId), { endAt: Timestamp.fromMillis(rest.endAt), status: "activo", at: serverTimestamp() }, { merge: true }).catch(() => {});
    };
    paintCustom(); hint(); paint();
    unsub = onRest(paint);
  }
  setMode(S.tmode);
}

/* =========================================================
   3) CALORÍAS: qué tiene un alimento, conteo del día y sustituciones
   ========================================================= */
function foodPicker(box, { placeholder = "Busca un alimento…", onPick, value = null }) {
  box.innerHTML = `<div class="food-pick"><div class="input">${icon("search")}<input data-fq placeholder="${esc(placeholder)}" autocomplete="off" value="${esc(value?.name || "")}"></div><div class="food-res" data-fr hidden></div></div>`;
  const inp = $("[data-fq]", box), res = $("[data-fr]", box);
  const show = () => {
    const list = searchFoods(inp.value);
    res.hidden = !list.length || document.activeElement !== inp;
    res.innerHTML = list.map((x) => `<button type="button" data-id="${x.id}"><b>${esc(x.name)}</b><small>${x.kcal} kcal / 100 g · ${GROUPS[x.group]}</small></button>`).join("");
    $$("[data-id]", res).forEach((b) => b.addEventListener("pointerdown", (e) => { e.preventDefault(); const x = FOODS[+b.dataset.id]; inp.value = x.name; res.hidden = true; onPick(x); }));
  };
  inp.oninput = show; inp.onfocus = show; inp.onblur = () => setTimeout(() => (res.hidden = true), 150);
  return { set: (x) => { inp.value = x.name; onPick(x); } };
}
const macroBar = (n) => {
  const e = { p: n.p * 4, c: n.c * 4, f: n.f * 9 }, t = e.p + e.c + e.f || 1;
  return `<div class="macro-bar"><i class="mp" style="flex:${e.p / t}"></i><i class="mc" style="flex:${e.c / t}"></i><i class="mf" style="flex:${e.f / t}"></i></div>`;
};
const nutriHTML = (n) => `<div class="nutri"><div><small>Calorías</small><b>${Math.round(n.kcal)}</b></div><div><small><i class="dot mp"></i>Proteína</small><b>${r1(n.p)} g</b></div><div><small><i class="dot mc"></i>Carbos</small><b>${r1(n.c)} g</b></div><div><small><i class="dot mf"></i>Grasa</small><b>${r1(n.f)} g</b></div></div>${macroBar(n)}`;
const qtyHTML = (name) => `<div class="row gap-s qty"><input class="inp lg" type="number" inputmode="decimal" min="0" step="1" name="${name}" value="100"><div class="seg" data-qu="${name}"><button type="button" data-v="g" class="on">gramos</button><button type="button" data-v="pz">piezas</button></div></div>`;
function bindQty(root, name, getFood, onChange) {
  let mode = "g";
  const inp = $(`[name="${name}"]`, root);
  const segs = $$(`[data-qu="${name}"] button`, root);
  segs.forEach((b) => (b.onclick = () => {
    const f = getFood(); if (b.dataset.v === "pz" && !f?.piece) return toast("Este alimento se mide en gramos", "info");
    const g = grams(); mode = b.dataset.v; segs.forEach((x) => x.classList.toggle("on", x === b));
    inp.value = mode === "pz" ? Math.max(1, Math.round(g / f.piece)) : Math.round(g); onChange();
  }));
  const grams = () => { const v = Number(inp.value) || 0; const f = getFood(); return mode === "pz" && f?.piece ? v * f.piece : v; };
  inp.oninput = onChange;
  return { grams, reset: () => { if (mode === "pz" && !getFood()?.piece) { mode = "g"; segs.forEach((x) => x.classList.toggle("on", x.dataset.v === "g")); } } };
}

export async function calorias(el, S) {
  const dayKey = `ts_food_${S.id}_${ymd()}`;
  let today = []; try { today = JSON.parse(localStorage.getItem(dayKey) || "[]"); } catch {}
  const diet = (await getDoc(doc(db, "members", S.id, "plan", "diet")).catch(() => null))?.data();
  const goal = parseInt(String(diet?.calories || "").replace(/\D/g, "")) || 0;
  const dietFoods = foodsInText((diet?.meals || []).map((m) => m.text).join("\n"));
  el.innerHTML = `${back("Calorías")}
    <div class="seg reveal" data-ct><button data-k="sust">Sustituir</button><button data-k="info">¿Qué tiene?</button><button data-k="dia">Mi día</button></div>
    <div data-pane class="mt"></div>
    <p class="muted small center mt">Valores aproximados por porción. Es una guía: si tienes dudas, pregúntale a tu coach.</p>`;
  const pane = $("[data-pane]", el);
  const set = (k) => { S.calTab = k; $$("[data-k]", el).forEach((b) => b.classList.toggle("on", b.dataset.k === k)); ({ sust, info, dia })[k](); enhance(pane); };
  $$("[data-k]", el).forEach((b) => (b.onclick = () => set(b.dataset.k)));

  function info() {
    let food = null;
    pane.innerHTML = `<div class="card form reveal"><h3 class="h3">¿Qué tiene este alimento?</h3><div data-p></div>${qtyHTML("q")}<div data-r class="mt-s"><p class="muted small">Elige un alimento para ver sus calorías y macros.</p></div>
      <button class="btn btn-ghost w100 mt-s" data-add hidden>${icon("plus")} Agregar a mi día</button></div>`;
    const draw = () => { if (!food) return; const n = portion(food, q.grams()); $("[data-r]", pane).innerHTML = `<b>${esc(food.name)}</b> · ${Math.round(n.g)} g${nutriHTML(n)}`; $("[data-add]", pane).hidden = false; };
    foodPicker($("[data-p]", pane), { onPick: (x) => { food = x; q.reset(); draw(); } });
    const q = bindQty(pane, "q", () => food, draw);
    $("[data-add]", pane).onclick = () => { const n = portion(food, q.grams()); today.push({ name: food.name, ...n }); localStorage.setItem(dayKey, JSON.stringify(today)); toast(`${food.name} agregado a tu día`); };
  }

  function sust() {
    let from = null, to = null;
    pane.innerHTML = `<div class="card form reveal">
        <h3 class="h3">1. Lo que te puso tu coach</h3>
        ${dietFoods.length ? `<div class="chips"><small class="muted block mb-s">De tu dieta:</small>${dietFoods.map((x) => `<button type="button" class="chip-btn" data-df="${x.id}">${esc(x.name.split(" (")[0])}</button>`).join("")}</div>` : ""}
        <div data-pf></div>${qtyHTML("qf")}
        <h3 class="h3 mt">2. Lo que quieres comer</h3>
        <div data-pt></div>
        <div data-r class="mt"></div></div>`;
    const draw = () => {
      const R = $("[data-r]", pane);
      if (!from) { R.innerHTML = `<p class="muted small">Elige el alimento de tu dieta y la cantidad.</p>`; return; }
      const g = qf.grams();
      if (!to) {
        const sim = similarFoods(from);
        R.innerHTML = `<div class="card flat"><b>${esc(from.name)}</b> · ${Math.round(g)} g${nutriHTML(portion(from, g))}</div>
          <p class="small muted mt-s">Buenos sustitutos:</p><div class="chips">${sim.map((x) => `<button type="button" class="chip-btn" data-sim="${x.id}">${esc(x.name.split(" (")[0])}</button>`).join("")}</div>`;
      } else {
        const s = substitute(from, g, to);
        const pz = to.piece ? ` (≈ ${r1(s.grams / to.piece)} ${s.grams / to.piece === 1 ? "pieza" : "piezas"})` : "";
        const row = (l, a, b, u = " g") => `<tr><td>${l}</td><td class="r">${r1(a)}${u}</td><td class="r">${r1(b)}${u}</td><td class="r ${Math.abs(b - a) > Math.max(3, a * 0.25) ? (b > a ? "plus" : "neg") : "muted"}">${b - a > 0 ? "+" : ""}${r1(b - a)}</td></tr>`;
        const sim = similarFoods(from).filter((x) => x.id !== to.id);
        R.innerHTML = `<div class="sub-result ${s.level}">
            <small>Para igualar las calorías come</small>
            <b class="sub-g">${Math.round(s.grams)} g<span>${pz}</span></b>
            <span>de ${esc(to.name)}</span></div>
          <div class="alert ${s.level === "ok" ? "alert-ok" : s.level === "warn" ? "alert-warn" : "alert-err"} mt-s">${s.level === "ok" ? "✓" : s.level === "warn" ? "⚠" : "✕"} ${esc(s.msg)}</div>
          <div class="table-wrap mt-s"><table class="table compact"><thead><tr><th></th><th class="r">Coach</th><th class="r">Cambio</th><th class="r">Dif.</th></tr></thead><tbody>
            ${row("Calorías", s.target.kcal, s.alt.kcal, "")}${row("Proteína", s.target.p, s.alt.p)}${row("Carbos", s.target.c, s.alt.c)}${row("Grasa", s.target.f, s.alt.f)}</tbody></table></div>
          ${s.level !== "ok" && sim.length ? `<p class="small muted mt-s">Mejores opciones en lugar de ${esc(from.name.split(" (")[0])}:</p><div class="chips">${sim.map((x) => `<button type="button" class="chip-btn" data-sim="${x.id}">${esc(x.name.split(" (")[0])}</button>`).join("")}</div>` : ""}`;
      }
      $$("[data-sim]", R).forEach((b) => (b.onclick = () => pt.set(FOODS[+b.dataset.sim])));
    };
    const pf = foodPicker($("[data-pf]", pane), { placeholder: "Ej. pechuga de pollo", onPick: (x) => { from = x; qf.reset(); draw(); } });
    const pt = foodPicker($("[data-pt]", pane), { placeholder: "Ej. atún, huevo, tortilla…", onPick: (x) => { to = x; draw(); } });
    const qf = bindQty(pane, "qf", () => from, draw);
    $$("[data-df]", pane).forEach((b) => (b.onclick = () => pf.set(FOODS[+b.dataset.df])));
    draw();
  }

  function dia() {
    const tot = today.reduce((a, x) => ({ kcal: a.kcal + x.kcal, p: a.p + x.p, c: a.c + x.c, f: a.f + x.f }), { kcal: 0, p: 0, c: 0, f: 0 });
    const pct = goal ? Math.min(100, (tot.kcal / goal) * 100) : 0;
    let food = null;
    pane.innerHTML = `<div class="card reveal"><div class="row between"><h3 class="h3" style="margin:0">Hoy</h3>${goal ? `<small class="muted">Meta de tu dieta: ${goal} kcal</small>` : ""}</div>
        <div class="day-total"><b>${Math.round(tot.kcal)}</b><span>kcal${goal ? ` · ${goal - Math.round(tot.kcal) >= 0 ? `te quedan ${goal - Math.round(tot.kcal)}` : `${Math.round(tot.kcal) - goal} de más`}` : ""}</span></div>
        ${goal ? `<div class="progress"><i style="width:${pct}%"></i></div>` : ""}
        ${nutriHTML(tot)}</div>
      <div class="card form mt reveal"><h3 class="h3">Agregar lo que comí</h3><div data-p></div>${qtyHTML("qd")}<button class="btn btn-metal w100" data-add>${icon("plus")} Agregar</button></div>
      <div class="card mt reveal"><div class="list">${today.length ? today.map((x, i) => `<div class="li"><div class="grow"><b>${esc(x.name)}</b><small class="block muted">${Math.round(x.g)} g · P ${r1(x.p)} · C ${r1(x.c)} · G ${r1(x.f)}</small></div><b class="mono">${Math.round(x.kcal)}</b><button class="icon-btn sm danger" data-rm="${i}" aria-label="Quitar">${icon("x")}</button></div>`).join("") : `<p class="muted small">Agrega lo que vas comiendo para llevar tu conteo del día. Se guarda solo en este teléfono.</p>`}</div></div>`;
    foodPicker($("[data-p]", pane), { onPick: (x) => { food = x; q.reset(); } });
    const q = bindQty(pane, "qd", () => food, () => {});
    $("[data-add]", pane).onclick = () => {
      if (!food) return toast("Elige un alimento", "err");
      const g = q.grams(); if (!(g > 0)) return toast("Escribe la cantidad", "err");
      today.push({ name: food.name, ...portion(food, g) }); localStorage.setItem(dayKey, JSON.stringify(today)); dia(); enhance(pane);
    };
    $$("[data-rm]", pane).forEach((b) => (b.onclick = () => { today.splice(+b.dataset.rm, 1); localStorage.setItem(dayKey, JSON.stringify(today)); dia(); enhance(pane); }));
  }
  set(S.calTab || "sust");
}
