// 3. TEAM — inicio de sesión con ID y creación de contraseña
import {
  auth, db, doc, getDoc, updateDoc, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, deleteUser,
  memberEmail, serverTimestamp,
} from "../firebase.js";
import { browserLocalPersistence, browserSessionPersistence, setPersistence } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { CONFIG, $, esc, icon, toast, setBusy, effectiveStatus, notify, IS_NATIVE } from "../ui.js";
import { installButton, bindInstallCTA } from "../install.js";

const normId = (s) => String(s || "").trim().toUpperCase().replace(/\s+/g, "");

// Aviso opcional en la web: invita a descargar la app (se activa en Configuración → App móvil)
function webGate(root, rerender) {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent), android = /android/i.test(navigator.userAgent);
  const badge = (url, store, sub) => url
    ? `<a class="store-badge" href="${esc(url)}" target="_blank" rel="noopener">${storeIcon(store)}<span><small>${sub}</small><b>${store === "apple" ? "App Store" : "Google Play"}</b></span></a>`
    : `<div class="store-badge off">${storeIcon(store)}<span><small>Muy pronto en</small><b>${store === "apple" ? "App Store" : "Google Play"}</b></span></div>`;
  const apple = badge(CONFIG.appStoreUrl, "apple", "Descárgala en"), google = badge(CONFIG.playStoreUrl, "google", "Disponible en");
  root.innerHTML = `
  <section class="page narrow auth-page app-gate">
    <header class="page-head reveal"><a href="#/" class="icon-btn" aria-label="Volver">${icon("back")}</a><span></span><span></span></header>
    <div class="auth-logo reveal" data-tilt="14"><img src="${esc(CONFIG.logo)}" alt=""></div>
    <h1 class="title reveal">El Team vive en la app</h1>
    <p class="subtitle reveal">Tu rutina con ejercicios en 3D, tu dieta, tu progreso y el chat con tu coach, siempre en tu celular.</p>
    <div class="store-badges reveal">${android ? google + apple : ios ? apple + google : apple + google}</div>
    <ul class="gate-list card reveal">
      <li>${icon("dumbbell")}<span>Rutina del día con la técnica de cada ejercicio</span></li>
      <li>${icon("chart")}<span>Peso, medidas y fotos de progreso</span></li>
      <li>${icon("bell")}<span>Recordatorios de tus citas</span></li>
    </ul>
    <p class="muted small center reveal">¿Solo quieres reservar una clase? <a class="link" href="#/reserva">Reserva aquí</a>, sin app.</p>
    ${CONFIG.teamWeb !== false ? `<button class="btn btn-text w100 reveal" data-web>Continuar en el navegador</button>` : ""}
  </section>`;
  $("[data-web]", root)?.addEventListener("click", () => { sessionStorage.setItem("ts_team_web", "1"); rerender(); });
}
const storeIcon = (s) => s === "apple"
  ? `<svg class="ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3-.1 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.5.9-1.4 1.3-2.8 1.3-2.9-.1 0-2.6-1-2.6-4zM13.9 4.9c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/></svg>`
  : `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4 2.6c-.3.3-.5.8-.5 1.4v16c0 .6.2 1.1.5 1.4l9-9.4-9-9.4zm10.3 10.8 2.6 2.7-11.4 6.5 8.8-9.2zm0-2.8L5.5 1.4l11.4 6.5-2.6 2.7zm3.8-1.9 3 1.7c.9.5.9 1.3 0 1.8l-3 1.7-2.9-2.6 2.9-2.6z"/></svg>`;

export async function render(root, r) {
  // El aviso «El Team vive en la app» solo aparece si el coach lo activa en Configuración (cuando la app ya esté en las tiendas)
  if (!IS_NATIVE && CONFIG.teamAppGate === true && !sessionStorage.getItem("ts_team_web")) return webGate(root, () => render(root, r));
  const crear = r.mode === "crear";
  const coachWa = CONFIG.whatsapp ? `https://wa.me/${CONFIG.whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent("Hola coach, olvidé mi contraseña del Team. Mi ID es: ")}` : "#";
  root.innerHTML = `
  <section class="page narrow auth-page">
    <header class="page-head reveal">${IS_NATIVE && !crear ? "<span></span>" : `<a href="${crear ? "#/team" : "#/"}" class="icon-btn" aria-label="Volver">${icon("back")}</a>`}<span></span><span></span></header>
    <div class="auth-logo reveal" data-tilt="14"><img data-logo src="${esc(CONFIG.logo)}" alt=""></div>
    <h1 class="title reveal">${crear ? "Crear contraseña" : "Iniciar sesión"}</h1>
    <p class="subtitle reveal">${crear ? "Usa el ID que tu coach te envió por WhatsApp" : "Bienvenido de vuelta al Team"}</p>
    <form class="card card-3d form reveal" novalidate>
      <label class="field"><span>ID de usuario</span>
        <div class="input">${icon("id")}<input name="id" autocomplete="username" autocapitalize="characters" placeholder="Tu ID (ej. TS1001)" required></div></label>
      ${crear ? `<label class="field"><span>Código de activación</span>
        <div class="input">${icon("shield")}<input name="act" autocomplete="one-time-code" autocapitalize="characters" placeholder="Viene en el WhatsApp de tu coach (ej. ABCD-1234)" required></div></label>` : ""}
      <label class="field"><span>${crear ? "Nueva contraseña" : "Contraseña"}</span>
        <div class="input">${icon("lock")}<input name="pw" type="password" autocomplete="${crear ? "new-password" : "current-password"}" placeholder="${crear ? "Mínimo 6 caracteres" : "Tu contraseña"}" required>
        <button type="button" class="eye" aria-label="Mostrar">${icon("eye")}</button></div></label>
      ${crear ? `<label class="field"><span>Confirma tu contraseña</span>
        <div class="input">${icon("lock")}<input name="pw2" type="password" autocomplete="new-password" placeholder="Repite la contraseña" required></div></label>` : `
      <div class="row between small"><label class="check"><input type="checkbox" name="remember" checked><span></span>Recordar sesión</label>
        <a href="${coachWa}" target="_blank" rel="noopener" class="link">¿Olvidaste tu contraseña?</a></div>`}
      <button class="btn btn-metal w100 lg" type="submit">${crear ? "Crear y entrar" : "Entrar"} ${icon("chevron")}</button>
    </form>
    ${crear ? "" : `<div class="card first-time reveal"><p class="muted">¿Es tu primera vez?</p>
      <a href="#/team/crear" class="btn btn-ghost w100">Crear contraseña</a></div>`}
    <div class="center reveal">${installButton("team")}</div>
  </section>`;
  bindInstallCTA(root);

  const form = $("form", root);
  $(".eye", form).onclick = () => { const i = form.pw; i.type = i.type === "password" ? "text" : "password"; if (form.pw2) form.pw2.type = i.type; };

  form.onsubmit = async (e) => {
    e.preventDefault();
    const id = normId(form.id.value), pw = form.pw.value;
    if (!id) return toast("Escribe tu ID", "err");
    if (pw.length < 6) return toast("La contraseña debe tener al menos 6 caracteres", "err");
    if (crear && pw !== form.pw2.value) return toast("Las contraseñas no coinciden", "err");
    const act = crear ? String(form.act.value || "").toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
    if (crear && act.length !== 8) return toast("Escribe el código de activación de 8 caracteres que te envió tu coach", "err");
    const btn = $("button[type=submit]", form);
    setBusy(btn, true, crear ? "Creando…" : "Entrando…");
    window.__authBusy = true;
    try {
      const lg = await getDoc(doc(db, "logins", id));
      if (!lg.exists()) throw msg("Ese ID no existe. Verifica con tu coach.");
      const L = lg.data();
      if (L.status && L.status !== "activo") throw msg(blockedMsg(L.status));
      const email = memberEmail(id, L.v || 1);

      if (crear) {
        if (L.claimed) throw msg("Este ID ya tiene contraseña. Inicia sesión.");
        await setPersistence(auth, browserLocalPersistence);
        let created = false;
        try { await createUserWithEmailAndPassword(auth, email, pw); created = true; }
        catch (err) { if (err.code === "auth/email-already-in-use") await signInWithEmailAndPassword(auth, email, pw); else throw err; }
        try { await updateDoc(doc(db, "members", id), { uid: auth.currentUser.uid, activatedAt: serverTimestamp(), act }); }
        catch (err) {
          // Reintento de un registro que se quedó a medias: el ID ya está ligado a esta misma cuenta
          if (err.code !== "permission-denied") throw err;
          const own = await getDoc(doc(db, "members", id)).catch(() => null);
          if (own?.data()?.uid !== auth.currentUser.uid) {
            // Si la cuenta de acceso se acaba de crear con un código equivocado, se borra para poder reintentar
            if (created) await deleteUser(auth.currentUser).catch(() => {});
            throw msg("Código de activación incorrecto. Revisa el WhatsApp de tu coach o pídele uno nuevo.");
          }
        }
        await updateDoc(doc(db, "logins", id), { claimed: true });
        const m = (await getDoc(doc(db, "members", id))).data();
        notify("admin", "Cuenta activada", `${m?.name || id} creó su contraseña del Team`, "team");
        toast("¡Bienvenido al Team!");
      } else {
        if (!L.claimed) throw msg("Aún no creas tu contraseña. Toca «Crear contraseña».");
        await setPersistence(auth, form.remember.checked ? browserLocalPersistence : browserSessionPersistence);
        await signInWithEmailAndPassword(auth, email, pw);
        const snap = await getDoc(doc(db, "members", id));
        const st = effectiveStatus(snap.data());
        if (!snap.exists() || st !== "activo") { await signOut(auth); throw msg(blockedMsg(st)); }
      }
      localStorage.setItem("ts_member", id);
      window.__authBusy = false;
      location.hash = "#/app";
    } catch (err) {
      window.__authBusy = false;
      if (auth.currentUser) await signOut(auth).catch(() => {});
      setBusy(btn, false);
      const code = err.code || "";
      toast(err.userMsg || (code.includes("invalid-credential") || code.includes("wrong-password") ? "Contraseña incorrecta"
        : code.includes("too-many-requests") ? "Demasiados intentos, espera un momento" : code.includes("network") ? "Sin conexión" : "No se pudo continuar"), "err");
      console.warn(err);
    }
  };
}

function msg(t) { const e = new Error(t); e.userMsg = t; return e; }
function blockedMsg(st) {
  return st === "bloqueado" ? "Tu cuenta está bloqueada por inactividad. Contacta a tu coach para reactivarla."
    : "Tu cuenta está inactiva. Contacta a tu coach.";
}
