// 1. INDEX — portada con animación 3D: imagen (vertical en teléfono / horizontal en computadora), RESERVA y redes.
// El acceso del coach (#/admin) y del Team (#/team) se comparten por enlace; no aparecen aquí.
import { CONFIG, icon, esc } from "../ui.js";
import { installCTA, bindInstallCTA } from "../install.js";
import { auth, isAdminUser, isStaffUser, memberIdFromEmail } from "../firebase.js";

// Si hay sesión, el dispositivo se registra a nombre del socio/admin (no como "device"), para no perder sus avisos
const ownerNow = () => { const u = auth.currentUser; return !u || isStaffUser(u) ? "device" : isAdminUser(u) ? "admin" : `member:${memberIdFromEmail(u.email)}`; };
import { needsConfirmation, confirmBannerHTML, bindConfirmBanners, notifState, enableNotifications, maybePromptNotifications } from "../reminders.js";

const WIDE_MQ = "(min-width: 900px) and (min-aspect-ratio: 5/4)";

export async function render(root) {
  const L = CONFIG.links;
  const wa = CONFIG.whatsapp ? `https://wa.me/${CONFIG.whatsapp.replace(/\D/g, "")}` : "";
  // Se ocultan las redes sin configurar (vacías o solo "tiktok.com", "youtube.com"…, sin perfil)
  const placeholder = (u) => /^https?:\/\/(www\.)?(instagram|tiktok|youtube|facebook)\.com\/?$/i.test(u || "");
  const socials = [["instagram", L.instagram], ["tiktok", L.tiktok], ["youtube", L.youtube], ["facebook", L.facebook], ["whatsapp", wa]].filter(([, u]) => u && !placeholder(u));
  const loc = CONFIG.location || "";
  const mapUrl = CONFIG.mapsUrl || (loc ? `https://www.google.com/maps/search/${encodeURIComponent(`${CONFIG.gymName} ${loc}`)}` : "");
  let passes = [];
  try { passes = JSON.parse(localStorage.getItem("ts_passes") || "[]"); } catch {}
  const pending = passes.filter((r) => needsConfirmation(r));
  const cover = esc(CONFIG.cover || "assets/fondo.jpg");
  // En computadora se usa la portada horizontal (solo si el coach no subió una portada propia)
  const wide = !CONFIG.cover || CONFIG.cover === "assets/fondo.jpg";

  root.innerHTML = `
  <section class="cover-page ${wide ? "has-wide" : ""}">
    <div class="cover-backdrop" style="background-image:url('${cover}')" aria-hidden="true"></div>
    <div class="cover-col">
      <div class="cover-media" aria-hidden="true"><div class="cover-stage" data-stage>
        <div class="cover-tilt"><picture>${wide ? `<source media="${WIDE_MQ}" srcset="assets/fondo-horizontal.jpg">` : ""}<img src="${cover}" alt="" fetchpriority="high"></picture><i class="cover-sheen"></i></div>
      </div></div>
      <button class="cover-bell" data-bell aria-label="Notificaciones">${icon("bell")}<i></i></button>
      ${installCTA()}
      ${pending.length ? `<div class="cover-alerts">${pending.map(confirmBannerHTML).join("")}</div>` : ""}
      <div class="cover-content">
        <p class="eyebrow cover-eyebrow"><i></i>Entrenamiento personalizado<i></i></p>
        <a href="#/reserva" class="pill pill-main">
          <span class="pill-label">Reservar sesión</span><span class="pill-arrow">${arrow()}</span>
        </a>
        ${passes.length ? `<a href="#/pases" class="pill pill-ghost"><span class="pill-label">Mis pases · ${passes.length}</span></a>` : ""}
        <footer class="cover-foot">
          <i class="foot-line"></i>
          <nav class="foot-items" aria-label="Redes sociales">
            ${socials.map(([n, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="${n}">${icon(n)}</a>`).join("")}
            ${loc ? `<a class="foot-loc" href="${esc(mapUrl)}" target="_blank" rel="noopener">${pin()}<span>${esc(loc)}</span></a>` : ""}
          </nav>
          <i class="foot-line"></i>
        </footer>
      </div>
    </div>
  </section>`;

  // Campana: muestra el estado y activa las notificaciones
  const bell = root.querySelector("[data-bell]");
  const paint = () => { const s = notifState(); bell.classList.toggle("on", s === "granted"); bell.classList.toggle("ask", s === "default"); };
  paint();
  bell.onclick = async () => {
    if (notifState() === "granted") { enableNotifications(ownerNow()); return; } // re-registra el dispositivo por si cambió
    await enableNotifications(ownerNow()); paint();
  };
  const onChange = () => paint();
  document.addEventListener("ts-notif-change", onChange);
  bindConfirmBanners(root);
  bindInstallCTA(root);
  maybePromptNotifications(ownerNow());
  const stop3d = cover3D(root);
  return { destroy: () => { document.removeEventListener("ts-notif-change", onChange); stop3d(); } };
}

// Profundidad 3D: la portada se inclina con el mouse (computadora) o con el giroscopio (teléfono)
function cover3D(root) {
  const stage = root.querySelector("[data-stage]");
  if (!stage || matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  let tx = 0, ty = 0, x = 0, y = 0, raf = 0, alive = true, base = null;
  const tick = () => {
    raf = 0; if (!alive) return;
    x += (tx - x) * 0.08; y += (ty - y) * 0.08;
    stage.style.setProperty("--mx", x.toFixed(4)); stage.style.setProperty("--my", y.toFixed(4));
    if (Math.abs(tx - x) > 0.001 || Math.abs(ty - y) > 0.001) raf = requestAnimationFrame(tick);
  };
  const set = (nx, ny) => { tx = Math.max(-1, Math.min(1, nx)); ty = Math.max(-1, Math.min(1, ny)); if (!raf) raf = requestAnimationFrame(tick); };
  const onMove = (e) => { if (e.pointerType === "mouse") set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1); };
  const onLeave = () => set(0, 0);
  const onTilt = (e) => {
    if (e.beta == null || e.gamma == null) return;
    base ??= { b: e.beta, g: e.gamma };
    set((e.gamma - base.g) / 20, (e.beta - base.b) / 20);
  };
  addEventListener("pointermove", onMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  addEventListener("deviceorientation", onTilt, { passive: true });
  return () => {
    alive = false; cancelAnimationFrame(raf);
    removeEventListener("pointermove", onMove); document.documentElement.removeEventListener("pointerleave", onLeave); removeEventListener("deviceorientation", onTilt);
  };
}

const arrow = () => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M14 7l5 5-5 5"/></svg>`;
const pin = () => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>`;
