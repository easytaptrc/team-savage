// PUNTO DE VENTA (suplementos): ventas, inventario, caja / corte, gastos, reportes y respaldos.
// Todas las cantidades de dinero se calculan en CENTAVOS (enteros) para no tener errores de redondeo.
import {
  db, doc, getDoc, getDocs, setDoc, updateDoc, addDoc, deleteDoc, collection, query, where, onSnapshot,
  serverTimestamp, Timestamp, runTransaction, writeBatch, auth, FUNCTIONS_URL,
} from "../firebase.js";
import {
  CONFIG, $, $$, esc, icon, toast, modal, confirmDialog, setBusy, ymd, pad, fmtDate, fmtDateTime, toDate,
  money, barChart, compressImage, enhance, saveBlob, waLink, gymNow,
} from "../ui.js";

import { can as canRole } from "../permisos.js";
/* ---------- utilidades ---------- */
export const cents = (n) => Math.round((Number(String(n ?? "").replace(",", ".")) || 0) * 100);
const pesos = (c) => Math.round(c) / 100;
const $c = (c) => money(pesos(c));
const METHODS = { efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia", mixto: "Mixto" };
const CATS_DEFAULT = ["Proteína", "Creatina", "Pre-entreno", "Aminoácidos", "Quemadores", "Vitaminas", "Snacks", "Bebidas", "Accesorios", "Otro"];
const POS_REF = () => doc(db, "counters", "pos");
const intOk = (n) => Number.isInteger(n) && n > 0;
// Fecha del día con el reloj del gimnasio (Torreón, UTC-6) aunque el dispositivo tenga otra zona horaria
const today = () => ymd(gymNow());
// Errores con datos (el nombre del producto puede traer ":" u otros caracteres)
const posErr = (code, info = {}) => Object.assign(new Error(code), info);

function kpi(label, value, ic, sub = "") {
  return `<div class="kpi reveal"><div class="kpi-ic">${icon(ic)}</div><small>${esc(label)}</small><b>${esc(value)}</b>${sub ? `<span class="delta">${esc(sub)}</span>` : ""}</div>`;
}
function hbars(items) {
  if (!items.length || !items.some((i) => i.v)) return `<p class="muted">Sin datos</p>`;
  const max = Math.max(...items.map((i) => i.v), 1);
  return `<div class="hbars">${items.map((i, k) => `<div class="hbar"><span>${esc(i.label)}</span><div><i style="--w:${(i.v / max) * 100}%;--d:${k * 60}ms"></i></div><b>${esc(i.fmt ?? i.v)}</b></div>`).join("")}</div>`;
}
function csv(name, head, rows) {
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return saveBlob(new Blob(["﻿" + [head, ...rows].map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv;charset=utf-8" }), `${name}.csv`);
}
const rerun = (fn, el, S) => () => fn(el, S).then(() => enhance(el));
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/* ---------- caja (sesión) ---------- */
async function posState() {
  const s = await getDoc(POS_REF());
  return s.exists() ? s.data() : { folio: 0, openSession: null };
}

export async function openCashDialog(onDone) {
  const d = modal(`<h3 class="h3">Abrir caja</h3>
    <form class="form" novalidate><label class="field"><span>Fondo inicial en efectivo</span><input class="inp" type="number" min="0" step="0.01" name="cash" value="0" inputmode="decimal"></label>
    <label class="field"><span>Nota <em>(opcional)</em></span><input class="inp" name="note" maxlength="120"></label>
    <button class="btn btn-metal w100 lg">${icon("check")} Abrir caja</button></form>`);
  const f = $("form", d.el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const opening = cents(f.cash.value);
    if (opening < 0) return toast("Monto inválido", "err");
    const btn = $("button", f); setBusy(btn, true, "Abriendo…");
    try {
      await runTransaction(db, async (tx) => {
        const st = await tx.get(POS_REF());
        if (st.exists() && st.data().openSession) throw new Error("ya-abierta");
        const ref = doc(collection(db, "cashSessions"));
        tx.set(ref, { status: "abierta", openedAt: serverTimestamp(), day: today(), openingCash: pesos(opening), note: f.note.value.trim(), by: auth.currentUser?.email || "" });
        tx.set(POS_REF(), { openSession: ref.id, folio: st.exists() ? st.data().folio || 0 : 0 }, { merge: true });
      });
      toast("Caja abierta"); d.close(); onDone?.();
    } catch (err) {
      setBusy(btn, false);
      toast(err.message === "ya-abierta" ? "Ya hay una caja abierta" : "No se pudo abrir la caja (¿sin conexión?)", "err"); console.error(err);
    }
  };
}

/** Resumen de una sesión de caja (se usa para el corte y para guardarlo al cerrar) */
export async function sessionSummary(sessionId) {
  const [sess, salesQ, cancelQ, movesQ, expQ] = await Promise.all([
    getDoc(doc(db, "cashSessions", sessionId)),
    getDocs(query(collection(db, "sales"), where("sessionId", "==", sessionId))),
    getDocs(query(collection(db, "sales"), where("cancelSessionId", "==", sessionId))),
    getDocs(query(collection(db, "cashMoves"), where("sessionId", "==", sessionId))),
    getDocs(query(collection(db, "expenses"), where("sessionId", "==", sessionId))),
  ]);
  const s = sess.data() || {};
  const sales = salesQ.docs.map((d) => ({ id: d.id, ...d.data() }));
  const ok = sales.filter((x) => x.status === "completada");
  const by = { efectivo: 0, tarjeta: 0, transferencia: 0 };
  let total = 0, cost = 0, disc = 0, items = 0;
  ok.forEach((x) => {
    total += cents(x.total); cost += cents(x.cost); disc += cents(x.discount);
    Object.keys(by).forEach((k) => (by[k] += cents(x.pays?.[k])));
    items += (x.items || []).reduce((a, i) => a + i.qty, 0);
  });
  // Ventas de cajas ANTERIORES canceladas en esta caja: se devuelve el efectivo
  const refunds = cancelQ.docs.map((d) => d.data()).filter((x) => x.sessionId !== sessionId);
  const refundCash = refunds.reduce((a, x) => a + cents(x.pays?.efectivo), 0);
  const moves = movesQ.docs.map((d) => ({ id: d.id, ...d.data() }));
  const cashIn = moves.filter((m) => m.type === "entrada").reduce((a, m) => a + cents(m.amount), 0);
  const cashOut = moves.filter((m) => m.type === "salida").reduce((a, m) => a + cents(m.amount), 0);
  const exps = expQ.docs.map((d) => ({ id: d.id, ...d.data() }));
  const expCash = exps.filter((x) => x.fromCash).reduce((a, x) => a + cents(x.amount), 0);
  const expAll = exps.reduce((a, x) => a + cents(x.amount), 0);
  const opening = cents(s.openingCash);
  const expected = opening + by.efectivo - refundCash + cashIn - cashOut - expCash;
  return {
    session: { id: sessionId, ...s }, sales, ok, cancelled: sales.filter((x) => x.status === "cancelada"), refunds, moves, exps,
    c: { opening, total, cost, profit: total - cost, disc, items, ...by, refundCash, cashIn, cashOut, expCash, expAll, expected, net: total - cost - expAll },
  };
}

// El personal sin permiso de "ganancias" no ve costos ni ganancias
let SHOW_PROFIT = true;
function summaryRows(c) {
  const row = (l, v, cls = "") => `<div class="kv ${cls}"><span>${l}</span><b>${v}</b></div>`;
  const neg = (v) => (v ? "−" + $c(v) : $c(0));
  return `${row("Fondo inicial", $c(c.opening))}
    ${row("Ventas en efectivo", $c(c.efectivo))}
    ${c.refundCash ? row("Devoluciones en efectivo", neg(c.refundCash)) : ""}
    ${row("Entradas de efectivo", $c(c.cashIn))}
    ${row("Retiros de efectivo", neg(c.cashOut))}
    ${row("Gastos pagados de caja", neg(c.expCash))}
    ${row("Efectivo esperado en caja", $c(c.expected), "strong")}
    <hr class="sep">
    ${row("Ventas con tarjeta", $c(c.tarjeta))}
    ${row("Ventas por transferencia", $c(c.transferencia))}
    ${row("Total vendido", $c(c.total), "strong")}
    ${SHOW_PROFIT ? `${row("Costo de lo vendido", neg(c.cost))}
    ${row("Ganancia bruta", $c(c.profit))}
    ${row("Gastos pagados de caja", neg(c.expAll))}
    ${row("Ganancia del turno", $c(c.net), "strong")}
    <p class="small muted">Otros gastos (renta, transferencias…) se descuentan en «Ganancias».</p>` : ""}`;
}

async function closeCashDialog(sessionId, onDone) {
  const sum = await sessionSummary(sessionId);
  const d = modal(`<h3 class="h3">Corte de caja</h3>
    <p class="muted small">Abierta ${fmtDateTime(sum.session.openedAt)} · ${sum.ok.length} venta(s) · ${sum.cancelled.length} cancelada(s)</p>
    <div class="card flat mt-s">${summaryRows(sum.c)}</div>
    <form class="form mt" novalidate>
      <label class="field"><span>Efectivo contado en caja</span><input class="inp lg" type="number" min="0" step="0.01" name="counted" inputmode="decimal" placeholder="${pesos(sum.c.expected)}" required></label>
      <p class="small" data-diff></p>
      <label class="field"><span>Notas del corte <em>(opcional)</em></span><input class="inp" name="note" maxlength="200"></label>
      <button class="btn btn-metal w100 lg">${icon("check")} Cerrar caja</button></form>`, { wide: true });
  const f = $("form", d.el);
  f.counted.oninput = () => {
    const diff = cents(f.counted.value) - sum.c.expected;
    $("[data-diff]", d.el).innerHTML = f.counted.value === "" ? "" : diff === 0 ? `<span style="color:var(--ok)">Cuadra exacto ✓</span>`
      : `<span style="color:var(--warn)">${diff > 0 ? "Sobrante" : "Faltante"}: ${$c(Math.abs(diff))}</span>`;
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.counted.value === "") return toast("Escribe el efectivo contado", "err");
    const counted = cents(f.counted.value);
    const btn = $("button", f); setBusy(btn, true, "Cerrando…");
    try {
      // 1) Primero se CIERRA (nadie más puede vender ni mover efectivo en esta caja)…
      await runTransaction(db, async (tx) => {
        const st = await tx.get(POS_REF());
        if (st.data()?.openSession !== sessionId) throw new Error("no-abierta");
        tx.update(doc(db, "cashSessions", sessionId), { status: "cerrada", closedAt: serverTimestamp(), closeDay: today(), counted: pesos(counted), closeNote: f.note.value.trim() });
        tx.update(POS_REF(), { openSession: null });
      });
      // 2) …y luego se calcula el corte con TODO lo que quedó registrado
      await saveCutSummary(sessionId);
      toast("Caja cerrada"); d.close(); onDone?.(sessionId);
    } catch (err) { setBusy(btn, false); toast(err.message === "no-abierta" ? "Esta caja ya estaba cerrada" : "No se pudo cerrar (¿sin conexión?)", "err"); console.error(err); }
  };
}

/** Guarda el resumen de una caja ya cerrada (una sola vez; si falló por conexión se puede completar después) */
export async function saveCutSummary(sessionId) {
  const fresh = await sessionSummary(sessionId);
  const counted = cents(fresh.session.counted);
  const { items, ...money_ } = fresh.c;
  await updateDoc(doc(db, "cashSessions", sessionId), {
    status: "cerrada", expected: pesos(fresh.c.expected), diff: pesos(counted - fresh.c.expected),
    summary: { ...Object.fromEntries(Object.entries(money_).map(([k, v]) => [k, pesos(v)])), items }, salesCount: fresh.ok.length, cancelledCount: fresh.cancelled.length,
  });
}

/** Valida dentro de la transacción que la caja siga abierta (otro dispositivo pudo cerrarla) */
async function requireOpen(tx, sessionId) {
  const st = await tx.get(POS_REF());
  if (!sessionId || st.data()?.openSession !== sessionId) throw new Error("caja-cerrada");
}

function cashMoveDialog(sessionId, onDone) {
  const d = modal(`<h3 class="h3">Movimiento de efectivo</h3>
    <form class="form" novalidate>
      <div class="seg"><button type="button" class="on" data-t="salida">Retiro / salida</button><button type="button" data-t="entrada">Entrada / depósito</button></div>
      <label class="field mt-s"><span>Monto</span><input class="inp" type="number" min="0" step="0.01" name="amount" inputmode="decimal" required></label>
      <label class="field"><span>Motivo</span><input class="inp" name="note" maxlength="120" placeholder="Ej. retiro a caja fuerte, cambio"></label>
      <button class="btn btn-metal w100 lg">${icon("check")} Guardar</button></form>`);
  let type = "salida";
  $$("[data-t]", d.el).forEach((b) => (b.onclick = () => { type = b.dataset.t; $$("[data-t]", d.el).forEach((x) => x.classList.toggle("on", x === b)); }));
  const f = $("form", d.el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const amount = cents(f.amount.value);
    if (!(amount > 0)) return toast("Monto inválido", "err");
    if (!f.note.value.trim()) return toast("Escribe el motivo", "err");
    try {
      await runTransaction(db, async (tx) => {
        await requireOpen(tx, sessionId);
        tx.set(doc(collection(db, "cashMoves")), { sessionId, type, amount: pesos(amount), note: f.note.value.trim(), day: today(), at: serverTimestamp() });
      });
      toast("Movimiento guardado"); d.close(); onDone?.();
    } catch (err) { console.error(err); toast(err.message === "caja-cerrada" ? "La caja ya se cerró (desde otro dispositivo). Actualiza la pantalla." : "No se pudo guardar", "err"); }
  };
}

/* ---------- venta ---------- */
/**
 * Registra una venta de forma atómica: valida caja abierta y existencias, descuenta inventario,
 * guarda el kardex y asigna folio consecutivo. Si algo falla, NO se guarda nada.
 */
export async function commitSale(args) {
  // Si el contador de folios quedó atrás (p. ej. tras restaurar un respaldo) se repara solo y se reintenta
  for (let i = 0; ; i++) {
    try { return await commitSaleOnce(args); }
    catch (e) {
      if (e.message !== "folio-duplicado" || i >= 6) throw e;
      if (i >= 1) await repairFolio();
      await new Promise((r) => setTimeout(r, 80 + Math.random() * 220));
    }
  }
}
/** Pone el contador en el folio más alto que exista (nunca lo baja) */
export async function repairFolio() {
  const all = await getDocs(collection(db, "sales"));
  const max = all.docs.reduce((m, d) => Math.max(m, Number(d.data().folio) || 0), 0);
  await runTransaction(db, async (tx) => {
    const st = await tx.get(POS_REF());
    if ((st.data()?.folio || 0) < max) tx.set(POS_REF(), { folio: max }, { merge: true });
  });
}
async function commitSaleOnce({ cart, discount = 0, pays, customer = "", memberId = null, expectedTotal = null }) {
  const lines = cart.filter((l) => intOk(l.qty));
  if (!lines.length) throw new Error("vacio");
  return runTransaction(db, async (tx) => {
    const st = await tx.get(POS_REF());
    const state = st.exists() ? st.data() : {};
    if (!state.openSession) throw new Error("sin-caja");
    const prods = await Promise.all(lines.map((l) => tx.get(doc(db, "products", l.id))));
    let sub = 0, cost = 0;
    const items = lines.map((l, i) => {
      const p = prods[i];
      if (!p.exists()) throw posErr("no-existe", { product: l.name });
      const P = p.data();
      if (P.active === false) throw posErr("inactivo", { product: P.name });
      if ((P.stock || 0) < l.qty) throw posErr("stock", { product: P.name, available: P.stock || 0 });
      const price = cents(P.price), uc = cents(P.cost);
      sub += price * l.qty; cost += uc * l.qty;
      return { id: l.id, name: P.name, sku: P.sku || "", qty: l.qty, price: pesos(price), cost: pesos(uc), stockBefore: P.stock || 0 };
    });
    const disc = Math.min(Math.max(0, discount), sub);
    const total = sub - disc;
    // Si un precio cambió mientras se cobraba, no se cobra un total distinto al que vio el cliente
    if (expectedTotal != null && total !== expectedTotal) throw posErr("precio-cambio", { total });
    // Pagos: el efectivo neto es lo recibido menos el cambio
    const card = Math.max(0, cents(pays.tarjeta)), transfer = Math.max(0, cents(pays.transferencia)), received = Math.max(0, cents(pays.recibido));
    if (card + transfer > total) throw new Error("pago-excede");
    const cashDue = total - card - transfer;
    if (received < cashDue) throw new Error("pago-insuficiente");
    const change = received - cashDue;
    const used = [cashDue > 0 && "efectivo", card > 0 && "tarjeta", transfer > 0 && "transferencia"].filter(Boolean);
    const folio = (state.folio || 0) + 1;
    const id = `V${String(folio).padStart(6, "0")}`;
    const sale = {
      folio, items, subtotal: pesos(sub), discount: pesos(disc), total: pesos(total), cost: pesos(cost), profit: pesos(total - cost),
      method: used.length > 1 ? "mixto" : used[0] || "efectivo",
      pays: { efectivo: pesos(cashDue), tarjeta: pesos(card), transferencia: pesos(transfer) }, received: pesos(received), change: pesos(change),
      customer: String(customer || "").slice(0, 80), memberId: memberId || null, sessionId: state.openSession, status: "completada",
      day: today(), createdAt: serverTimestamp(), by: auth.currentUser?.email || "",
    };
    const saleRef = doc(db, "sales", id);
    if ((await tx.get(saleRef)).exists()) throw new Error("folio-duplicado"); // nunca se sobrescribe una venta
    items.forEach((it) => {
      tx.update(doc(db, "products", it.id), { stock: it.stockBefore - it.qty, updatedAt: serverTimestamp() });
      tx.set(doc(collection(db, "invMoves")), { productId: it.id, name: it.name, type: "venta", qty: -it.qty, before: it.stockBefore, after: it.stockBefore - it.qty, unitCost: it.cost, ref: id, day: today(), at: serverTimestamp() });
      delete it.stockBefore;
    });
    tx.set(saleRef, sale);
    tx.set(POS_REF(), { folio }, { merge: true });
    return { id, ...sale, createdAt: Timestamp.now() };
  });
}

/** Cancela una venta: regresa el inventario y la registra en la caja abierta (devolución) */
export async function cancelSale(saleId, reason) {
  return runTransaction(db, async (tx) => {
    const st = await tx.get(POS_REF());
    const ref = doc(db, "sales", saleId);
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error("no-existe");
    const sale = s.data();
    if (sale.status === "cancelada") throw new Error("ya-cancelada");
    const open = st.data()?.openSession || null;
    // Una venta de una caja ya cerrada se devuelve desde la caja abierta (sale efectivo); requiere caja abierta
    if (sale.sessionId !== open && !open && cents(sale.pays?.efectivo) > 0) throw new Error("sin-caja");
    const prods = await Promise.all(sale.items.map((i) => tx.get(doc(db, "products", i.id))));
    sale.items.forEach((it, k) => {
      const p = prods[k];
      if (!p.exists()) return; // producto eliminado: no hay inventario que regresar
      const before = p.data().stock || 0;
      tx.update(p.ref, { stock: before + it.qty, updatedAt: serverTimestamp() });
      tx.set(doc(collection(db, "invMoves")), { productId: it.id, name: it.name, type: "cancelacion", qty: it.qty, before, after: before + it.qty, unitCost: it.cost, ref: saleId, day: today(), at: serverTimestamp() });
    });
    tx.update(ref, { status: "cancelada", cancelReason: String(reason || "").slice(0, 200), cancelledAt: serverTimestamp(), cancelSessionId: open });
  });
}

/* ---------- ticket ---------- */
export function ticketHTML(s) {
  const w0 = toDate(s.createdAt), when = w0 && !isNaN(w0.getTime()) ? w0 : new Date(); // venta recién hecha: la fecha del servidor aún no llega
  const line = (l, r, b = false) => `<div class="t-row${b ? " b" : ""}"><span>${l}</span><span>${r}</span></div>`;
  return `<div class="ticket">
    <div class="t-c"><b class="t-name">${esc(CONFIG.gymName)}</b>${CONFIG.location ? `<br>${esc(CONFIG.location)}` : ""}${CONFIG.phone ? `<br>Tel. ${esc(CONFIG.phone)}` : ""}</div>
    <div class="t-c t-sm">Folio ${esc(s.id || "")} · ${fmtDate(when)} ${pad(when.getHours())}:${pad(when.getMinutes())}</div>
    ${s.customer ? `<div class="t-sm">Cliente: ${esc(s.customer)}</div>` : ""}
    <div class="t-hr"></div>
    ${s.items.map((i) => `<div class="t-item">${esc(i.name)}</div>${line(`${i.qty} × ${money(i.price)}`, money(i.qty * i.price))}`).join("")}
    <div class="t-hr"></div>
    ${line("Subtotal", money(s.subtotal))}${Number(s.discount) ? line("Descuento", "−" + money(s.discount)) : ""}
    ${line("TOTAL", money(s.total), true)}
    ${Number(s.pays?.efectivo) ? line("Efectivo", money(Number(s.pays.efectivo) + Number(s.change || 0))) : ""}
    ${Number(s.pays?.tarjeta) ? line("Tarjeta", money(s.pays.tarjeta)) : ""}
    ${Number(s.pays?.transferencia) ? line("Transferencia", money(s.pays.transferencia)) : ""}
    ${Number(s.change) ? line("Cambio", money(s.change)) : ""}
    ${s.status === "cancelada" ? `<div class="t-c b">*** VENTA CANCELADA ***</div>` : ""}
    <div class="t-hr"></div><div class="t-c t-sm">¡Gracias por tu compra! 💪</div></div>`;
}
const TICKET_CSS = `@page{size:58mm auto;margin:2mm}body{margin:0;font:12px/1.35 ui-monospace,Menlo,Consolas,monospace;color:#000;width:54mm}
.t-c{text-align:center}.t-name{font-size:14px}.t-sm{font-size:10.5px}.t-hr{border-top:1px dashed #000;margin:5px 0}.t-row{display:flex;justify-content:space-between;gap:6px}.b{font-weight:700}.t-item{margin-top:3px}`;
export function printTicket(s) {
  const fr = document.createElement("iframe");
  fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(fr);
  const w = fr.contentWindow;
  w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket ${esc(s.id || "")}</title><style>${TICKET_CSS}</style></head><body>${ticketHTML(s)}</body></html>`);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) { console.warn(e); } setTimeout(() => fr.remove(), 1500); }, 250);
}
function ticketText(s) {
  return `*${CONFIG.gymName}* · Folio ${s.id}\n${s.items.map((i) => `${i.qty} × ${i.name} — ${money(i.qty * i.price)}`).join("\n")}\n${Number(s.discount) ? `Descuento: −${money(s.discount)}\n` : ""}*Total: ${money(s.total)}*\n¡Gracias por tu compra! 💪`;
}
function ticketDialog(s, members) {
  const phone = s.memberId ? members?.get(s.memberId)?.phone : "";
  const d = modal(`<div class="center"><div class="check-burst">${icon("check")}</div><h3 class="h3">Venta ${esc(s.id)}</h3>
    ${Number(s.change) ? `<p class="change-big">Cambio: <b>${money(s.change)}</b></p>` : ""}</div>
    <div class="ticket-prev">${ticketHTML(s)}</div>
    <div class="btn-row mt"><button class="btn btn-metal" data-print>${icon("printer")} Imprimir ticket</button>
    <a class="btn btn-ghost" target="_blank" rel="noopener" href="${waLink(phone || "", ticketText(s))}">${icon("whatsapp")} WhatsApp</a>
    <button class="btn btn-ghost" data-new>${icon("plus")} Nueva venta</button></div>`);
  $("[data-print]", d.el).onclick = () => printTicket(s);
  $("[data-new]", d.el).onclick = () => d.close();
  return d;
}

/* ---------- cobro ---------- */
function checkoutDialog(S, totals, onPaid) {
  const T = totals.total;
  const quick = [...new Set([T, ...[50, 100, 200, 500, 1000].map((v) => v * 100).filter((v) => v >= T)])].slice(0, 5);
  const d = modal(`<h3 class="h3">Cobrar ${$c(T)}</h3>
    <div class="seg pay-seg">${Object.entries(METHODS).map(([k, l], i) => `<button type="button" data-m="${k}" class="${i ? "" : "on"}">${l}</button>`).join("")}</div>
    <form class="form mt-s" novalidate>
      <div data-pane="efectivo"><label class="field"><span>Efectivo recibido</span><input class="inp lg" type="number" min="0" step="0.01" name="recibido" inputmode="decimal" value="${pesos(T)}"></label>
        <div class="chips">${quick.map((v) => `<button type="button" class="chip" data-q="${v}">${v === T ? "Exacto" : $c(v)}</button>`).join("")}</div></div>
      <div data-pane="mixto" hidden><div class="grid3">
        <label class="field"><span>Efectivo</span><input class="inp" type="number" min="0" step="0.01" name="mx_e" inputmode="decimal" value="0"></label>
        <label class="field"><span>Tarjeta</span><input class="inp" type="number" min="0" step="0.01" name="mx_t" inputmode="decimal" value="0"></label>
        <label class="field"><span>Transferencia</span><input class="inp" type="number" min="0" step="0.01" name="mx_r" inputmode="decimal" value="0"></label></div></div>
      <label class="field" data-ref hidden><span>Referencia / últimos 4 dígitos <em>(opcional)</em></span><input class="inp" name="ref" maxlength="40"></label>
      <div class="pay-sum" data-sum></div>
      <button class="btn btn-metal w100 lg" data-ok>${icon("check")} Confirmar venta</button></form>`);
  const f = $("form", d.el);
  let m = "efectivo";
  const calc = () => {
    let e = 0, t = 0, r = 0;
    if (m === "efectivo") e = cents(f.recibido.value);
    if (m === "tarjeta") t = T;
    if (m === "transferencia") r = T;
    if (m === "mixto") { e = cents(f.mx_e.value); t = cents(f.mx_t.value); r = cents(f.mx_r.value); }
    const paid = e + t + r, cashDue = T - t - r;
    const okTR = t + r <= T, ok = okTR && e >= cashDue;
    $("[data-sum]", d.el).innerHTML = !okTR ? `<span class="err">Tarjeta + transferencia no pueden pasar del total</span>`
      : !ok ? `<span class="err">Faltan ${$c(T - paid)}</span>` : e - cashDue > 0 ? `Cambio: <b>${$c(e - cashDue)}</b>` : `<span style="color:var(--ok)">Pago completo ✓</span>`;
    $("[data-ok]", d.el).disabled = !ok;
    return { recibido: pesos(e), tarjeta: pesos(t), transferencia: pesos(r) };
  };
  $$("[data-m]", d.el).forEach((b) => (b.onclick = () => {
    m = b.dataset.m; $$("[data-m]", d.el).forEach((x) => x.classList.toggle("on", x === b));
    $("[data-pane=efectivo]", d.el).hidden = m !== "efectivo"; $("[data-pane=mixto]", d.el).hidden = m !== "mixto";
    $("[data-ref]", d.el).hidden = m === "efectivo"; calc();
  }));
  $$("[data-q]", d.el).forEach((b) => (b.onclick = () => { f.recibido.value = pesos(Number(b.dataset.q)); calc(); }));
  f.addEventListener("input", calc); calc();
  f.recibido.select?.();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const pays = calc();
    const btn = $("[data-ok]", d.el); if (btn.disabled) return;
    setBusy(btn, true, "Registrando…");
    try {
      const sale = await commitSale({ cart: S.posCart, discount: totals.disc, expectedTotal: T, pays, customer: S.posCustomer?.name || S.posCustomerText || "", memberId: S.posCustomer?.id || null });
      if (f.ref.value.trim()) updateDoc(doc(db, "sales", sale.id), { payRef: f.ref.value.trim() }).catch(() => {});
      d.close(); onPaid(sale);
    } catch (err) {
      setBusy(btn, false); console.error(err);
      const k = err.message, a = err.product, b = err.available;
      toast(k === "precio-cambio" ? `Un precio cambió mientras cobrabas: el total ahora es ${$c(err.total)}. Vuelve a cobrar.`
        : k === "stock" ? `Sin existencias suficientes de ${a} (hay ${b})` : k === "sin-caja" ? "Abre la caja antes de vender"
        : k === "inactivo" ? `${a} está desactivado` : k === "no-existe" ? `${a} ya no existe` : k === "pago-insuficiente" ? "El pago no cubre el total"
        : k === "pago-excede" ? "Tarjeta + transferencia exceden el total" : "No se pudo registrar la venta. Revisa tu conexión: no se guardó nada.", "err");
    }
  };
}

/* ---------- SECCIÓN: Punto de venta ---------- */
export async function posSection(el, S) {
  S.posCart ??= loadCart();
  S.posCat ??= "Todos";
  el.innerHTML = `<div class="pos">
    <div class="pos-left">
      <div class="pos-search card"><div class="input">${icon("barcode")}<input data-q placeholder="Buscar o escanear código de barras…" autocomplete="off"></div></div>
      <div class="seg scroll pos-cats" data-cats></div>
      <div class="pos-grid" data-grid><div class="center pad"><span class="spinner"></span></div></div>
    </div>
    <aside class="pos-right card">
      <div data-sess></div>
      <div class="row between"><h3 class="h3">Venta</h3><button class="btn btn-text sm" data-clear>Vaciar</button></div>
      <div class="pos-cart" data-cart></div>
      <label class="field"><span>Cliente <em>(opcional)</em></span><input class="inp" list="pos-ml" data-cust placeholder="Nombre o ID de socio" value="${esc(S.posCustomer ? `${S.posCustomer.id} — ${S.posCustomer.name}` : S.posCustomerText || "")}">
        <datalist id="pos-ml">${[...S.members.values()].map((m) => `<option value="${esc(m.id)} — ${esc(m.name)}">`).join("")}</datalist></label>
      <div class="grid2 tight"><label class="field"><span>Descuento</span><input class="inp" type="number" min="0" step="0.01" data-disc value="${S.posDisc || ""}" inputmode="decimal"></label>
        <label class="field"><span>Tipo</span><select class="inp" data-dtype><option value="$">$ pesos</option><option value="%" ${S.posDType === "%" ? "selected" : ""}>% porcentaje</option></select></label></div>
      <div class="pos-totals" data-tot></div>
      <button class="btn btn-metal w100 lg" data-pay>${icon("cart")} Cobrar</button>
    </aside></div>`;
  let products = [], state = { openSession: null };
  const grid = $("[data-grid]", el), cartEl = $("[data-cart]", el);

  const totals = () => {
    const sub = S.posCart.reduce((a, l) => a + cents(l.price) * l.qty, 0);
    const raw = S.posDType === "%" ? Math.round(sub * Math.min(100, Math.max(0, Number(S.posDisc) || 0)) / 100) : cents(S.posDisc);
    const disc = Math.min(Math.max(0, raw), sub);
    return { sub, disc, total: sub - disc, n: S.posCart.reduce((a, l) => a + l.qty, 0) };
  };
  const drawCats = () => {
    const cats = ["Todos", ...new Set(products.filter((p) => p.active !== false).map((p) => p.category || "Otro"))];
    if (!cats.includes(S.posCat)) S.posCat = "Todos";
    $("[data-cats]", el).innerHTML = cats.map((c) => `<button data-c="${esc(c)}" class="${c === S.posCat ? "on" : ""}">${esc(c)}</button>`).join("");
    $$("[data-c]", el).forEach((b) => (b.onclick = () => { S.posCat = b.dataset.c; drawCats(); drawGrid(); }));
  };
  const drawGrid = () => {
    const q = norm($("[data-q]", el).value);
    const list = products.filter((p) => p.active !== false && (S.posCat === "Todos" || (p.category || "Otro") === S.posCat)
      && (!q || norm(`${p.name} ${p.brand} ${p.sku} ${p.barcode}`).includes(q)));
    grid.innerHTML = list.map((p) => {
      const inCart = S.posCart.find((l) => l.id === p.id)?.qty || 0, left = (p.stock || 0) - inCart;
      return `<button class="pos-prod ${left <= 0 ? "out" : ""}" data-add="${esc(p.id)}" ${left <= 0 ? "disabled" : ""}>
        <span class="pp-img">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : `<i>${esc((p.name || "?")[0])}</i>`}</span>
        <b>${esc(p.name)}</b><small>${esc(p.brand || p.category || "")}</small>
        <span class="pp-foot"><b>${money(p.price)}</b><span class="chip-mini ${left <= (p.minStock || 0) ? "warn" : ""}">${left} pz</span></span></button>`;
    }).join("") || `<p class="muted pad center">${products.length ? "Sin resultados" : `Aún no hay productos. <a class="link" href="#/admin/inventario">Agrega tu inventario</a>`}</p>`;
    $$("[data-add]", grid).forEach((b) => (b.onclick = () => addToCart(b.dataset.add)));
  };
  const addToCart = (id, qty = 1) => {
    const p = products.find((x) => x.id === id); if (!p) return;
    const l = S.posCart.find((x) => x.id === id);
    const want = (l?.qty || 0) + qty;
    if (want > (p.stock || 0)) return toast(`Solo hay ${p.stock || 0} de ${p.name}`, "err");
    if (l) l.qty = want; else S.posCart.push({ id, name: p.name, price: p.price, qty });
    saveCart(S.posCart); drawCart(); drawGrid();
  };
  const drawCart = () => {
    // Precios siempre actualizados con el catálogo
    S.posCart.forEach((l) => { const p = products.find((x) => x.id === l.id); if (p) { l.price = p.price; l.name = p.name; } });
    cartEl.innerHTML = S.posCart.map((l, i) => `<div class="cart-line"><div class="grow"><b>${esc(l.name)}</b><small>${money(l.price)} c/u</small></div>
      <div class="qty"><button class="icon-btn sm" data-dec="${i}">${icon("minus")}</button><input class="inp qty-in" type="number" min="1" step="1" value="${l.qty}" data-qty="${i}"><button class="icon-btn sm" data-inc="${i}">${icon("plus")}</button></div>
      <b class="line-tot">${$c(cents(l.price) * l.qty)}</b><button class="icon-btn sm danger" data-rm="${i}" aria-label="Quitar">${icon("x")}</button></div>`).join("")
      || `<p class="muted center pad small">Toca un producto o escanea su código para agregarlo.</p>`;
    const t = totals();
    $("[data-tot]", el).innerHTML = `<div class="kv"><span>Artículos</span><b>${t.n}</b></div><div class="kv"><span>Subtotal</span><b>${$c(t.sub)}</b></div>
      ${t.disc ? `<div class="kv"><span>Descuento</span><b>−${$c(t.disc)}</b></div>` : ""}<div class="kv strong big"><span>Total</span><b>${$c(t.total)}</b></div>`;
    $("[data-pay]", el).disabled = !t.n || !state.openSession;
    $$("[data-inc]", cartEl).forEach((b) => (b.onclick = () => addToCart(S.posCart[+b.dataset.inc].id)));
    $$("[data-dec]", cartEl).forEach((b) => (b.onclick = () => { const l = S.posCart[+b.dataset.dec]; l.qty--; if (l.qty < 1) S.posCart.splice(+b.dataset.dec, 1); saveCart(S.posCart); drawCart(); drawGrid(); }));
    $$("[data-rm]", cartEl).forEach((b) => (b.onclick = () => { S.posCart.splice(+b.dataset.rm, 1); saveCart(S.posCart); drawCart(); drawGrid(); }));
    $$("[data-qty]", cartEl).forEach((inp) => (inp.onchange = () => {
      const l = S.posCart[+inp.dataset.qty], p = products.find((x) => x.id === l.id), v = Math.floor(Number(inp.value));
      if (!(v >= 1)) { inp.value = l.qty; return; }
      if (p && v > (p.stock || 0)) { toast(`Solo hay ${p.stock || 0} de ${p.name}`, "err"); inp.value = l.qty; return; }
      l.qty = v; saveCart(S.posCart); drawCart(); drawGrid();
    }));
  };
  const drawSess = () => {
    $("[data-sess]", el).innerHTML = state.openSession
      ? `<div class="sess-ok"><span class="dot ok"></span>Caja abierta <a class="link small" href="#/admin/caja">Ver corte</a></div>`
      : `<div class="alert alert-warn">${icon("money")} La caja está cerrada. <button class="btn btn-metal sm" data-open>Abrir caja</button></div>`;
    $("[data-open]", el)?.addEventListener("click", () => openCashDialog());
    $("[data-pay]", el).disabled = !totals().n || !state.openSession;
  };

  $("[data-q]", el).oninput = drawGrid;
  // Lector de código de barras (teclado): Enter con el código exacto agrega el producto
  $("[data-q]", el).onkeydown = (e) => {
    if (e.key !== "Enter") return;
    const q = e.target.value.trim(); if (!q) return;
    const p = products.find((x) => x.active !== false && (x.barcode === q || (x.sku || "").toLowerCase() === q.toLowerCase()));
    if (p) { addToCart(p.id); e.target.value = ""; drawGrid(); } else toast("Código no encontrado", "err");
  };
  $("[data-clear]", el).onclick = async () => { if (S.posCart.length && await confirmDialog("¿Vaciar la venta actual?", "Vaciar")) { S.posCart = []; saveCart([]); drawCart(); drawGrid(); } };
  $("[data-cust]", el).onchange = (e) => {
    const v = e.target.value.trim(), id = v.split("—")[0].trim().toUpperCase();
    S.posCustomer = S.members.get(id) ? { id, name: S.members.get(id).name } : null;
    S.posCustomerText = S.posCustomer ? "" : v;
  };
  $("[data-disc]", el).oninput = (e) => { S.posDisc = e.target.value; drawCart(); };
  $("[data-dtype]", el).onchange = (e) => { S.posDType = e.target.value; drawCart(); };
  $("[data-pay]", el).onclick = () => {
    const t = totals();
    if (!t.n) return;
    if (!state.openSession) return toast("Abre la caja antes de vender", "err");
    checkoutDialog(S, t, (sale) => {
      S.posCart = []; saveCart([]); S.posDisc = ""; S.posCustomer = null; S.posCustomerText = "";
      $("[data-disc]", el).value = ""; $("[data-cust]", el).value = "";
      drawCart(); drawGrid(); ticketDialog(sale, S.members);
    });
  };

  S.sub?.();
  const u1 = onSnapshot(collection(db, "products"), (snap) => {
    products = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name));
    // Si alguien vendió desde otro dispositivo, el carrito no puede pasar de las existencias
    let capped = false;
    S.posCart = S.posCart.filter((l) => {
      const p = products.find((x) => x.id === l.id && x.active !== false);
      if (!p || (p.stock || 0) <= 0) { capped ||= !!p; return false; }
      if (l.qty > p.stock) { l.qty = p.stock; capped = true; }
      return true;
    });
    saveCart(S.posCart);
    if (capped) toast("Se ajustó la venta: cambiaron las existencias", "err");
    drawCats(); drawGrid(); drawCart();
  }, (e) => { console.error(e); grid.innerHTML = `<p class="muted pad">No se pudo cargar el inventario.</p>`; });
  const u2 = onSnapshot(POS_REF(), (s) => { state = s.exists() ? s.data() : { openSession: null }; drawSess(); });
  S.sub = () => { u1(); u2(); };
  drawCart(); drawSess();
}
function loadCart() { try { return JSON.parse(sessionStorage.getItem("ts_pos_cart") || "[]").filter((l) => l.id && intOk(l.qty)); } catch { return []; } }
function saveCart(c) { try { sessionStorage.setItem("ts_pos_cart", JSON.stringify(c)); } catch {} }

/* ---------- SECCIÓN: Inventario ---------- */
export async function inventorySection(el, S) {
  S.invF ??= "todos";
  el.innerHTML = `<div class="row between wrap gap">
      <div class="row gap-s wrap"><div class="input sm">${icon("search")}<input data-q placeholder="Buscar producto, marca o código" value="${esc(S.invQ || "")}"></div>
      <div class="seg">${[["todos", "Todos"], ["bajo", "Bajo stock"], ["agotado", "Agotados"], ["inactivo", "Inactivos"]].map(([k, l]) => `<button data-f="${k}" class="${S.invF === k ? "on" : ""}">${l}</button>`).join("")}</div></div>
      <div class="row gap-s"><button class="btn btn-ghost" data-csv>${icon("download")} CSV</button>${canRole(S.role, "inventario_editar") ? `<button class="btn btn-metal" data-new>${icon("plus")} Nuevo producto</button>` : ""}</div></div>
    <div class="kpi-grid mt" data-kpis></div>
    <div class="card table-wrap mt reveal"><table class="table"><thead><tr><th>Producto</th><th>Código</th><th class="r">Costo</th><th class="r">Precio</th><th class="r">Margen</th><th class="r">Existencia</th><th></th></tr></thead><tbody data-rows><tr><td colspan="7" class="center pad"><span class="spinner"></span></td></tr></tbody></table></div>`;
  let products = [];
  const edit = canRole(S.role, "inventario_editar");
  const draw = () => {
    const q = norm(S.invQ);
    const list = products.filter((p) => (!q || norm(`${p.name} ${p.brand} ${p.sku} ${p.barcode} ${p.category}`).includes(q))
      && (S.invF === "todos" ? p.active !== false : S.invF === "bajo" ? p.active !== false && p.stock > 0 && p.stock <= (p.minStock || 0)
        : S.invF === "agotado" ? p.active !== false && (p.stock || 0) <= 0 : p.active === false));
    const act = products.filter((p) => p.active !== false);
    const valCost = act.reduce((a, p) => a + cents(p.cost) * Math.max(0, p.stock || 0), 0), valPrice = act.reduce((a, p) => a + cents(p.price) * Math.max(0, p.stock || 0), 0);
    $("[data-kpis]", el).innerHTML = kpi("Productos activos", act.length, "box") + kpi("Inventario a costo", $c(valCost), "money")
      + kpi("Inventario a precio de venta", $c(valPrice), "chart", `Ganancia potencial ${$c(valPrice - valCost)}`)
      + kpi("Bajo stock / agotados", `${act.filter((p) => p.stock > 0 && p.stock <= (p.minStock || 0)).length} / ${act.filter((p) => (p.stock || 0) <= 0).length}`, "bell");
    $("[data-rows]", el).innerHTML = list.map((p) => {
      const margin = cents(p.price) ? Math.round(((cents(p.price) - cents(p.cost)) / cents(p.price)) * 100) : 0;
      const low = (p.stock || 0) <= (p.minStock || 0);
      return `<tr><td><div class="row gap-s"><span class="pp-thumb">${p.img ? `<img src="${esc(p.img)}" alt="">` : esc((p.name || "?")[0])}</span><div><b>${esc(p.name)}</b><small class="block muted">${esc([p.brand, p.category].filter(Boolean).join(" · "))}</small></div></div></td>
        <td class="mono small">${esc(p.sku || "")}${p.barcode ? `<br><span class="muted">${esc(p.barcode)}</span>` : ""}</td>
        <td class="r">${money(p.cost)}</td><td class="r"><b>${money(p.price)}</b></td><td class="r ${margin < 0 ? "neg" : ""}">${margin}%</td>
        <td class="r"><span class="chip-mini ${(p.stock || 0) <= 0 ? "" : low ? "warn" : "ok"}">${p.stock || 0}</span></td>
        <td class="actions">${edit ? `<button class="icon-btn sm" data-in="${esc(p.id)}" title="Entrada de mercancía">${icon("plus")}</button>
          <button class="icon-btn sm" data-adj="${esc(p.id)}" title="Ajuste / merma">${icon("minus")}</button>` : ""}
          <button class="icon-btn sm" data-kx="${esc(p.id)}" title="Movimientos">${icon("list")}</button>
          ${edit ? `<button class="icon-btn sm" data-ed="${esc(p.id)}" title="Editar">${icon("edit")}</button>` : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="7" class="center muted pad">${products.length ? "Sin resultados" : "Agrega tu primer producto con «Nuevo producto»"}</td></tr>`;
    const byId = (id) => products.find((p) => p.id === id);
    $$("[data-in]", el).forEach((b) => (b.onclick = () => stockDialog(byId(b.dataset.in), "entrada")));
    $$("[data-adj]", el).forEach((b) => (b.onclick = () => stockDialog(byId(b.dataset.adj), "ajuste")));
    $$("[data-kx]", el).forEach((b) => (b.onclick = () => kardexDialog(byId(b.dataset.kx))));
    $$("[data-ed]", el).forEach((b) => (b.onclick = () => productDialog(byId(b.dataset.ed), products)));
  };
  $("[data-q]", el).oninput = (e) => { S.invQ = e.target.value; draw(); };
  $$("[data-f]", el).forEach((b) => (b.onclick = () => { S.invF = b.dataset.f; $$("[data-f]", el).forEach((x) => x.classList.toggle("on", x === b)); draw(); }));
  $("[data-new]", el)?.addEventListener("click", () => productDialog(null, products));
  $("[data-csv]", el).onclick = () => csv(`inventario-${today()}`, ["Producto", "Marca", "Categoría", "SKU", "Código de barras", "Costo", "Precio", "Existencia", "Mínimo", "Activo"],
    products.map((p) => [p.name, p.brand, p.category, p.sku, p.barcode, p.cost, p.price, p.stock, p.minStock, p.active === false ? "No" : "Sí"]));
  S.sub?.();
  S.sub = onSnapshot(collection(db, "products"), (snap) => { products = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name)); draw(); },
    (e) => { console.error(e); toast("No se pudo cargar el inventario", "err"); });
}

function productDialog(p, all) {
  const isNew = !p;
  p ||= { name: "", brand: "", category: "Proteína", sku: "", barcode: "", cost: "", price: "", stock: 0, minStock: 3, active: true, img: "" };
  const cats = [...new Set([...CATS_DEFAULT, ...all.map((x) => x.category).filter(Boolean)])];
  const d = modal(`<h3 class="h3">${isNew ? "Nuevo producto" : "Editar producto"}</h3>
    <form class="form" novalidate>
      <div class="row gap"><label class="pp-imgedit" title="Foto"><span class="pp-thumb lg" data-prev>${p.img ? `<img src="${esc(p.img)}" alt="">` : icon("camera")}</span><input type="file" accept="image/*" data-img hidden></label>
        <div class="grow"><label class="field"><span>Nombre *</span><input class="inp" name="name" value="${esc(p.name)}" maxlength="80" required></label></div></div>
      <div class="grid2"><label class="field"><span>Marca</span><input class="inp" name="brand" value="${esc(p.brand || "")}" maxlength="60"></label>
        <label class="field"><span>Categoría</span><input class="inp" name="category" list="pcats" value="${esc(p.category || "")}" maxlength="40"><datalist id="pcats">${cats.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label></div>
      <div class="grid2"><label class="field"><span>SKU / clave</span><input class="inp mono" name="sku" value="${esc(p.sku || "")}" maxlength="40"></label>
        <label class="field"><span>Código de barras</span><input class="inp mono" name="barcode" value="${esc(p.barcode || "")}" maxlength="40" placeholder="Escanéalo aquí"></label></div>
      <div class="grid2"><label class="field"><span>Costo (lo que te cuesta) *</span><input class="inp" type="number" min="0" step="0.01" name="cost" value="${p.cost}" inputmode="decimal"></label>
        <label class="field"><span>Precio de venta *</span><input class="inp" type="number" min="0" step="0.01" name="price" value="${p.price}" inputmode="decimal"></label></div>
      <p class="small muted" data-margin></p>
      <div class="grid2">${isNew ? `<label class="field"><span>Existencia inicial</span><input class="inp" type="number" min="0" step="1" name="stock" value="0"></label>`
        : `<div class="field"><span>Existencia</span><b class="inp-like">${p.stock || 0} pz · se cambia con Entrada o Ajuste</b></div>`}
        <label class="field"><span>Avisar con stock mínimo de</span><input class="inp" type="number" min="0" step="1" name="minStock" value="${p.minStock ?? 3}"></label></div>
      ${isNew ? "" : `<label class="check"><input type="checkbox" name="active" ${p.active !== false ? "checked" : ""}><span></span>Activo (aparece en el punto de venta)</label>`}
      <button class="btn btn-metal w100 lg mt">${icon("check")} Guardar</button>
      ${isNew ? "" : `<button type="button" class="btn btn-text danger w100 mt-s" data-del>${icon("trash")} Eliminar producto</button>`}</form>`, { wide: true });
  const f = $("form", d.el);
  let img = p.img || "";
  const margin = () => { const c = cents(f.cost.value), pr = cents(f.price.value); $("[data-margin]", d.el).innerHTML = pr ? `Ganancia por pieza: <b>${$c(pr - c)}</b> · margen ${Math.round(((pr - c) / pr) * 100)}%${pr < c ? ` <span class="err">(vendes por debajo del costo)</span>` : ""}` : ""; };
  f.cost.oninput = f.price.oninput = margin; margin();
  $("[data-img]", d.el).onchange = async (e) => { const file = e.target.files[0]; if (!file) return; img = await compressImage(file, 320, 0.8); $("[data-prev]", d.el).innerHTML = `<img src="${img}" alt="">`; };
  f.barcode.onkeydown = (e) => { if (e.key === "Enter") e.preventDefault(); }; // el lector manda Enter: no enviar el formulario
  f.onsubmit = async (e) => {
    e.preventDefault();
    const name = f.name.value.trim().replace(/\s+/g, " ");
    const cost = cents(f.cost.value), price = cents(f.price.value), minStock = Math.max(0, Math.floor(Number(f.minStock.value) || 0));
    if (name.length < 2) return toast("Escribe el nombre", "err");
    if (f.price.value === "" || price <= 0) return toast("Escribe un precio de venta válido", "err");
    if (f.cost.value === "" || cost < 0) return toast("Escribe el costo (puede ser 0)", "err");
    const barcode = f.barcode.value.trim(), sku = f.sku.value.trim();
    const dup = all.find((x) => x.id !== p.id && ((barcode && x.barcode === barcode) || (sku && (x.sku || "").toLowerCase() === sku.toLowerCase())));
    if (dup) return toast(`Ese código ya lo tiene ${dup.name}`, "err");
    const data = { name, brand: f.brand.value.trim(), category: f.category.value.trim() || "Otro", sku, barcode, cost: pesos(cost), price: pesos(price), minStock, img, updatedAt: serverTimestamp() };
    const btn = $("button.btn-metal", f); setBusy(btn, true, "Guardando…");
    try {
      if (isNew) {
        const stock = Math.max(0, Math.floor(Number(f.stock.value) || 0));
        const ref = doc(collection(db, "products"));
        const b = writeBatch(db);
        b.set(ref, { ...data, stock, active: true, createdAt: serverTimestamp() });
        if (stock) b.set(doc(collection(db, "invMoves")), { productId: ref.id, name, type: "inicial", qty: stock, before: 0, after: stock, unitCost: pesos(cost), note: "Existencia inicial", day: today(), at: serverTimestamp() });
        await b.commit();
      } else {
        await updateDoc(doc(db, "products", p.id), { ...data, active: f.active.checked });
      }
      toast("Producto guardado"); d.close();
    } catch (err) { console.error(err); setBusy(btn, false); toast("No se pudo guardar", "err"); }
  };
  $("[data-del]", d.el)?.addEventListener("click", async () => {
    if (!(await confirmDialog(`¿Eliminar «${p.name}»? Las ventas pasadas se conservan. Si solo quieres ocultarlo, mejor desmarca «Activo».`, "Eliminar"))) return;
    await deleteDoc(doc(db, "products", p.id)); toast("Producto eliminado"); d.close();
  });
}

/** Entrada de mercancía (actualiza costo promedio) o ajuste / merma */
function stockDialog(p, mode) {
  if (!p) return;
  const entrada = mode === "entrada";
  const d = modal(`<h3 class="h3">${entrada ? "Entrada de mercancía" : "Ajuste de inventario"}</h3><p class="muted">${esc(p.name)} · existencia actual <b>${p.stock || 0}</b></p>
    <form class="form" novalidate>
      ${entrada ? `<div class="grid2"><label class="field"><span>Piezas que entran</span><input class="inp" type="number" min="1" step="1" name="qty" required></label>
        <label class="field"><span>Costo por pieza</span><input class="inp" type="number" min="0" step="0.01" name="ucost" value="${p.cost}" inputmode="decimal"></label></div>
        <label class="field"><span>Proveedor / nota</span><input class="inp" name="note" maxlength="120"></label>
        <label class="check"><input type="checkbox" name="cash"><span></span>Lo pagué con efectivo de la caja abierta</label>`
      : `<div class="seg"><button type="button" class="on" data-k="merma">Merma / caducado</button><button type="button" data-k="ajuste">Conteo físico</button></div>
        <label class="field mt-s" data-l1><span>Piezas a dar de baja</span><input class="inp" type="number" min="1" step="1" name="qty"></label>
        <label class="field" data-l2 hidden><span>Existencia real contada</span><input class="inp" type="number" min="0" step="1" name="real"></label>
        <label class="field"><span>Motivo *</span><input class="inp" name="note" maxlength="120" placeholder="Ej. bolsa rota, caducado, conteo mensual"></label>`}
      <p class="small" data-prev></p>
      <button class="btn btn-metal w100 lg">${icon("check")} Guardar</button></form>`);
  const f = $("form", d.el);
  let kind = "merma";
  $$("[data-k]", d.el).forEach((b) => (b.onclick = () => { kind = b.dataset.k; $$("[data-k]", d.el).forEach((x) => x.classList.toggle("on", x === b)); $("[data-l1]", d.el).hidden = kind !== "merma"; $("[data-l2]", d.el).hidden = kind !== "ajuste"; }));
  if (entrada) f.oninput = () => {
    const q = Math.floor(Number(f.qty.value) || 0), uc = cents(f.ucost.value), st = Math.max(0, p.stock || 0);
    $("[data-prev]", d.el).innerHTML = q > 0 ? `Quedarán ${st + q} pz · costo promedio nuevo ${$c(Math.round((st * cents(p.cost) + q * uc) / (st + q)))} · total de la compra ${$c(q * uc)}` : "";
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const note = f.note.value.trim();
    let delta, unitCost = p.cost, setCost = null;
    if (entrada) {
      delta = Math.floor(Number(f.qty.value));
      if (!intOk(delta)) return toast("Piezas inválidas", "err");
      if (f.ucost.value === "") return toast("Escribe el costo por pieza", "err");
      unitCost = pesos(cents(f.ucost.value));
      if (!(unitCost > 0) && !(await confirmDialog("¿El costo por pieza es $0? Esto baja el costo promedio del producto.", "Sí, es $0"))) return;
    } else {
      if (!note) return toast("Escribe el motivo", "err");
      if (kind === "merma") { delta = -Math.floor(Number(f.qty.value)); if (!intOk(-delta)) return toast("Piezas inválidas", "err"); }
      else { const real = Math.floor(Number(f.real.value)); if (!(real >= 0) || f.real.value === "") return toast("Escribe la existencia real", "err"); delta = null; setCost = real; }
    }
    const btn = $("button.btn-metal", f); setBusy(btn, true, "Guardando…");
    try {
      let sessionId = null;
      if (entrada && f.cash.checked) { sessionId = (await posState()).openSession; if (!sessionId) { setBusy(btn, false); return toast("No hay caja abierta", "err"); } }
      await runTransaction(db, async (tx) => {
        if (sessionId) await requireOpen(tx, sessionId);
        const ref = doc(db, "products", p.id);
        const cur = await tx.get(ref);
        if (!cur.exists()) throw new Error("no-existe");
        const P = cur.data(), before = P.stock || 0;
        const after = setCost !== null ? setCost : before + delta;
        const qty = after - before;
        if (after < 0) throw new Error("negativo");
        const upd = { stock: after, updatedAt: serverTimestamp() };
        // Costo promedio ponderado al recibir mercancía
        if (entrada) { const st = Math.max(0, before); upd.cost = pesos(Math.round((st * cents(P.cost) + delta * cents(unitCost)) / (st + delta))); }
        tx.update(ref, upd);
        tx.set(doc(collection(db, "invMoves")), { productId: p.id, name: P.name, type: entrada ? "entrada" : kind, qty, before, after, unitCost, note, day: today(), at: serverTimestamp() });
        if (sessionId) tx.set(doc(collection(db, "cashMoves")), { sessionId, type: "salida", amount: pesos(delta * cents(unitCost)), note: `Compra: ${delta} × ${P.name}${note ? " · " + note : ""}`, day: today(), at: serverTimestamp() });
      });
      toast("Inventario actualizado"); d.close();
    } catch (err) { console.error(err); setBusy(btn, false); toast(err.message === "negativo" ? "La existencia no puede quedar negativa" : err.message === "caja-cerrada" ? "La caja ya se cerró: desmarca «pagado con efectivo de caja»" : "No se pudo guardar", "err"); }
  };
}

async function kardexDialog(p) {
  if (!p) return;
  const d = modal(`<h3 class="h3">Movimientos · ${esc(p.name)}</h3><div data-l><div class="center pad"><span class="spinner"></span></div></div>`, { wide: true });
  const snap = await getDocs(query(collection(db, "invMoves"), where("productId", "==", p.id)));
  const list = snap.docs.map((x) => x.data()).sort((a, b) => (toDate(b.at)?.getTime() || 0) - (toDate(a.at)?.getTime() || 0)).slice(0, 300);
  const L = { venta: "Venta", entrada: "Entrada", merma: "Merma", ajuste: "Conteo", cancelacion: "Cancelación", inicial: "Inicial" };
  $("[data-l]", d.el).innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>Fecha</th><th>Tipo</th><th class="r">Cantidad</th><th class="r">Antes → después</th><th>Ref / nota</th></tr></thead><tbody>
    ${list.map((m) => `<tr><td>${fmtDateTime(m.at)}</td><td>${L[m.type] || esc(m.type)}</td><td class="r ${m.qty < 0 ? "neg" : ""}"><b>${m.qty > 0 ? "+" : ""}${m.qty}</b></td><td class="r">${m.before} → ${m.after}</td><td class="small">${esc(m.ref || "")} ${esc(m.note || "")}</td></tr>`).join("") || `<tr><td colspan="5" class="center muted pad">Sin movimientos</td></tr>`}</tbody></table></div>`;
}

/* ---------- SECCIÓN: Caja (corte, ventas, gastos, cortes anteriores, reporte) ---------- */
export async function cashSection(el, S) {
  SHOW_PROFIT = canRole(S.role, "ganancias");
  const TABS = [["corte", "Corte actual", "pos"], ["ventas", "Ventas", ["pos", "pos_cancelar", "ganancias"]], ["gastos", "Gastos", "gastos"], ["cortes", "Cortes anteriores", "ganancias"], ["reporte", "Ganancias", "ganancias"]]
    .filter(([, , ps]) => [].concat(ps).some((x) => canRole(S.role, x)));
  if (!TABS.some(([k]) => k === S.cajaTab)) S.cajaTab = TABS[0]?.[0];
  if (!S.cajaTab) { el.innerHTML = `<div class="card center muted">Sin permiso.</div>`; return; }
  el.innerHTML = `<div class="seg scroll">${TABS.map(([k, l]) => `<button data-t="${k}" class="${S.cajaTab === k ? "on" : ""}">${l}</button>`).join("")}</div><div class="mt" data-c><div class="center pad"><span class="spinner"></span></div></div>`;
  $$("[data-t]", el).forEach((b) => (b.onclick = () => { S.cajaTab = b.dataset.t; cashSection(el, S).then(() => enhance(el)); }));
  const C = $("[data-c]", el);
  S.sub?.(); S.sub = null;
  const again = rerun(cashSection, el, S);
  await CASH_TABS[S.cajaTab](C, S, again);
}

const CASH_TABS = {
  async corte(C, S, again) {
    const st = await posState();
    if (!st.openSession) {
      C.innerHTML = `<div class="card center pad reveal"><p class="muted">La caja está cerrada.</p><button class="btn btn-metal lg mt" data-open>${icon("money")} Abrir caja</button></div>`;
      $("[data-open]", C).onclick = () => openCashDialog(again);
      return;
    }
    const sum = await sessionSummary(st.openSession);
    C.innerHTML = `<div class="kpi-grid">${kpi("Vendido", $c(sum.c.total), "cart", `${sum.ok.length} venta(s) · ${sum.c.items} pz`)}${kpi("Efectivo esperado", $c(sum.c.expected), "money")}
        ${SHOW_PROFIT ? kpi("Ganancia bruta", $c(sum.c.profit), "chart") + kpi("Ganancia del turno", $c(sum.c.net), "flame", "Ventas − costo − gastos de caja") : ""}</div>
      <div class="grid2 mt">
        <div class="card reveal"><div class="row between"><h3 class="h3">Caja abierta</h3><small class="muted">${fmtDateTime(sum.session.openedAt)}</small></div>${summaryRows(sum.c)}
          <div class="btn-row mt"><button class="btn btn-ghost" data-move>${icon("money")} Entrada / retiro</button><button class="btn btn-metal" data-close>${icon("check")} Hacer corte y cerrar caja</button></div></div>
        <div class="card reveal"><h3 class="h3">Movimientos de efectivo</h3><div class="list">${sum.moves.sort((a, b) => (toDate(b.at)?.getTime() || 0) - (toDate(a.at)?.getTime() || 0)).map((m) => `<div class="li"><div class="grow"><b>${m.type === "entrada" ? "Entrada" : "Retiro"}</b><small>${esc(m.note)} · ${fmtDateTime(m.at)}</small></div><b class="${m.type === "salida" ? "neg" : ""}">${m.type === "salida" ? "−" : "+"}${money(m.amount)}</b></div>`).join("") || `<p class="muted small">Sin movimientos</p>`}</div>
          <h3 class="h3 mt">Últimas ventas</h3><div class="list">${sum.sales.sort((a, b) => b.folio - a.folio).slice(0, 8).map((x) => `<div class="li"><div class="grow"><b>${esc(x.id)}</b><small>${fmtDateTime(x.createdAt)} · ${METHODS[x.method] || x.method}</small></div><b class="${x.status === "cancelada" ? "neg strike" : ""}">${money(x.total)}</b></div>`).join("") || `<p class="muted small">Sin ventas</p>`}</div></div>
      </div>`;
    $("[data-move]", C).onclick = () => cashMoveDialog(st.openSession, again);
    $("[data-close]", C).onclick = () => closeCashDialog(st.openSession, async (id) => { await again(); printCut(await getDoc(doc(db, "cashSessions", id)).then((x) => ({ id, ...x.data() }))); });
  },

  async ventas(C, S, again) {
    S.vFrom ??= today(); S.vTo ??= today();
    const sales = (await getDocs(query(collection(db, "sales"), where("day", ">=", S.vFrom), where("day", "<=", S.vTo)))).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.folio - a.folio);
    const ok = sales.filter((x) => x.status === "completada");
    C.innerHTML = `<div class="row between wrap gap"><div class="row gap-s wrap"><input type="date" class="inp" data-from value="${S.vFrom}"><span>a</span><input type="date" class="inp" data-to value="${S.vTo}">
        <div class="pill-total">${ok.length} venta(s) · <b>${money(ok.reduce((a, x) => a + Number(x.total), 0))}</b></div></div>
        ${SHOW_PROFIT ? `<button class="btn btn-ghost" data-csv>${icon("download")} CSV</button>` : ""}</div>
      <div class="card table-wrap mt reveal"><table class="table"><thead><tr><th>Folio</th><th>Fecha</th><th>Cliente</th><th>Artículos</th><th>Pago</th><th class="r">Total</th>${SHOW_PROFIT ? `<th class="r">Ganancia</th>` : ""}<th></th></tr></thead><tbody>
      ${sales.map((x) => `<tr class="${x.status === "cancelada" ? "row-cancel" : ""}"><td class="mono"><b>${esc(x.id)}</b></td><td>${fmtDateTime(x.createdAt)}</td><td>${esc(x.customer || "Público general")}</td>
        <td class="small">${x.items.map((i) => `${i.qty}× ${esc(i.name)}`).join(", ")}</td><td>${METHODS[x.method] || esc(x.method)}</td>
        <td class="r"><b>${money(x.total)}</b>${x.status === "cancelada" ? `<small class="block neg">Cancelada</small>` : ""}</td>${SHOW_PROFIT ? `<td class="r">${x.status === "cancelada" ? "—" : money(x.profit)}</td>` : ""}
        <td class="actions"><button class="icon-btn sm" data-tk="${esc(x.id)}" title="Ticket">${icon("receipt")}</button>${x.status === "completada" && canRole(S.role, "pos_cancelar") ? `<button class="icon-btn sm danger" data-cx="${esc(x.id)}" title="Cancelar venta">${icon("x")}</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="8" class="center muted pad">Sin ventas en el periodo</td></tr>`}
      </tbody></table></div>`;
    const set = () => { S.vFrom = $("[data-from]", C).value || today(); S.vTo = $("[data-to]", C).value || S.vFrom; if (S.vTo < S.vFrom) S.vTo = S.vFrom; again(); };
    $("[data-from]", C).onchange = set; $("[data-to]", C).onchange = set;
    if ($("[data-csv]", C)) $("[data-csv]", C).onclick = () => csv(`ventas-${S.vFrom}_${S.vTo}`, ["Folio", "Fecha", "Estado", "Cliente", "Artículos", "Subtotal", "Descuento", "Total", "Costo", "Ganancia", "Método", "Efectivo", "Tarjeta", "Transferencia"],
      sales.map((x) => [x.id, fmtDateTime(x.createdAt), x.status, x.customer, x.items.map((i) => `${i.qty}x ${i.name}`).join(" | "), x.subtotal, x.discount, x.total, x.cost, x.profit, x.method, x.pays?.efectivo, x.pays?.tarjeta, x.pays?.transferencia]));
    $$("[data-tk]", C).forEach((b) => (b.onclick = () => ticketDialog(sales.find((x) => x.id === b.dataset.tk), S.members)));
    $$("[data-cx]", C).forEach((b) => (b.onclick = async () => {
      const s = sales.find((x) => x.id === b.dataset.cx);
      const d = modal(`<h3 class="h3">Cancelar venta ${esc(s.id)}</h3><p class="muted">${money(s.total)} · se regresan ${s.items.reduce((a, i) => a + i.qty, 0)} pieza(s) al inventario${Number(s.pays?.efectivo) ? " y, si la venta es de una caja anterior, el efectivo sale de la caja abierta" : ""}.</p>
        <p class="small" data-warn></p>
        <form class="form" novalidate><label class="field"><span>Motivo *</span><input class="inp" name="r" maxlength="200" required></label><button class="btn btn-metal danger w100">Cancelar venta</button></form>`);
      // Devolución de una caja anterior: avisa si en la caja abierta no alcanza el efectivo
      const refund = cents(s.pays?.efectivo);
      if (refund) posState().then(async (st) => {
        if (!st.openSession || st.openSession === s.sessionId) return;
        const sum = await sessionSummary(st.openSession);
        if (sum.c.expected < refund) $("[data-warn]", d.el).innerHTML = `<span class="err">Ojo: devolverás ${$c(refund)} en efectivo y en la caja solo debería haber ${$c(sum.c.expected)}.</span>`;
      }).catch(() => {});
      $("form", d.el).onsubmit = async (e) => {
        e.preventDefault();
        const r = e.target.r.value.trim(); if (!r) return toast("Escribe el motivo", "err");
        try { await cancelSale(s.id, r); toast("Venta cancelada"); d.close(); again(); }
        catch (err) { console.error(err); toast(err.message === "sin-caja" ? "Abre la caja para devolver el efectivo" : err.message === "ya-cancelada" ? "Ya estaba cancelada" : "No se pudo cancelar", "err"); }
      };
    }));
  },

  async gastos(C, S, again) {
    S.gMonth ??= today().slice(0, 7);
    const exps = (await getDocs(query(collection(db, "expenses"), where("day", ">=", S.gMonth + "-01"), where("day", "<=", S.gMonth + "-31")))).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.day.localeCompare(a.day));
    const total = exps.reduce((a, x) => a + cents(x.amount), 0);
    C.innerHTML = `<div class="row between wrap gap"><div class="row gap-s"><input type="month" class="inp" data-m value="${S.gMonth}"><div class="pill-total">Total: <b>${$c(total)}</b></div></div>
        <button class="btn btn-metal" data-add>${icon("plus")} Registrar gasto</button></div>
      <div class="card table-wrap mt reveal"><table class="table"><thead><tr><th>Fecha</th><th>Concepto</th><th>Categoría</th><th>Pago</th><th class="r">Monto</th><th></th></tr></thead><tbody>
      ${exps.map((x) => `<tr><td>${fmtDate(x.day)}</td><td>${esc(x.concept)}</td><td>${esc(x.category || "")}</td><td>${x.fromCash ? "Efectivo de caja" : esc(x.method || "")}</td><td class="r"><b>${money(x.amount)}</b></td>
        <td class="actions"><button class="icon-btn sm danger" data-del="${esc(x.id)}">${icon("trash")}</button></td></tr>`).join("") || `<tr><td colspan="6" class="center muted pad">Sin gastos este mes</td></tr>`}</tbody></table></div>`;
    $("[data-m]", C).onchange = (e) => { S.gMonth = e.target.value || today().slice(0, 7); again(); };
    $("[data-add]", C).onclick = () => expenseDialog(again);
    $$("[data-del]", C).forEach((b) => (b.onclick = async () => {
      const x = exps.find((e) => e.id === b.dataset.del);
      if (x.sessionId) { const s = await getDoc(doc(db, "cashSessions", x.sessionId)); if (s.data()?.status === "cerrada") return toast("Ese gasto pertenece a un corte ya cerrado", "err"); }
      if (!(await confirmDialog("¿Eliminar este gasto?", "Eliminar"))) return;
      await deleteDoc(doc(db, "expenses", x.id)); toast("Gasto eliminado"); again();
    }));
  },

  async cortes(C, S, again) {
    const list = (await getDocs(query(collection(db, "cashSessions"), where("status", "==", "cerrada")))).docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (toDate(b.closedAt)?.getTime() || 0) - (toDate(a.closedAt)?.getTime() || 0)).slice(0, 120);
    C.innerHTML = `<div class="card table-wrap reveal"><table class="table"><thead><tr><th>Apertura</th><th>Cierre</th><th class="r">Ventas</th><th class="r">Esperado</th><th class="r">Contado</th><th class="r">Diferencia</th><th class="r">Ganancia neta</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr><td>${fmtDateTime(x.openedAt)}</td><td>${fmtDateTime(x.closedAt)}</td><td class="r">${money(x.summary?.total)}<small class="block muted">${x.salesCount || 0} venta(s)</small></td>
        <td class="r">${money(x.expected)}</td><td class="r">${money(x.counted)}</td><td class="r ${Number(x.diff) < 0 ? "neg" : Number(x.diff) > 0 ? "plus" : ""}"><b>${Number(x.diff) > 0 ? "+" : ""}${money(x.diff)}</b></td>
        <td class="r">${money(x.summary?.net)}</td><td class="actions">${x.expected == null ? `<button class="btn btn-ghost sm" data-fix="${esc(x.id)}">Completar corte</button>` : `<button class="icon-btn sm" data-pr="${esc(x.id)}" title="Imprimir corte">${icon("printer")}</button>`}</td></tr>`).join("") || `<tr><td colspan="8" class="center muted pad">Aún no hay cortes</td></tr>`}</tbody></table></div>`;
    $$("[data-pr]", C).forEach((b) => (b.onclick = () => printCut(list.find((x) => x.id === b.dataset.pr))));
    $$("[data-fix]", C).forEach((b) => (b.onclick = async () => { setBusy(b, true); try { await saveCutSummary(b.dataset.fix); toast("Corte completado"); again(); } catch (e) { console.error(e); setBusy(b, false); toast("No se pudo completar", "err"); } }));
  },

  async reporte(C, S) {
    S.pFrom ??= today().slice(0, 7) + "-01"; S.pTo ??= today();
    const [salesQ, expQ, payQ] = await Promise.all([
      getDocs(query(collection(db, "sales"), where("day", ">=", S.pFrom), where("day", "<=", S.pTo))),
      getDocs(query(collection(db, "expenses"), where("day", ">=", S.pFrom), where("day", "<=", S.pTo))),
      getDocs(query(collection(db, "payments"), where("date", ">=", S.pFrom), where("date", "<=", S.pTo))).catch(() => ({ docs: [] })),
    ]);
    const sales = salesQ.docs.map((d) => d.data()).filter((x) => x.status === "completada");
    const exps = expQ.docs.map((d) => d.data());
    const memberships = payQ.docs.reduce((a, d) => a + cents(d.data().amount), 0);
    const rev = sales.reduce((a, x) => a + cents(x.total), 0), cogs = sales.reduce((a, x) => a + cents(x.cost), 0), exp = exps.reduce((a, x) => a + cents(x.amount), 0);
    const gross = rev - cogs, net = gross - exp;
    const prod = {}; sales.forEach((x) => x.items.forEach((i) => { const k = i.name; prod[k] ??= { q: 0, rev: 0, profit: 0 }; prod[k].q += i.qty; prod[k].rev += cents(i.price) * i.qty; prod[k].profit += (cents(i.price) - cents(i.cost)) * i.qty; }));
    const byDay = {}; sales.forEach((x) => (byDay[x.day] = (byDay[x.day] || 0) + cents(x.total)));
    const days = []; for (let d = new Date(S.pFrom + "T12:00"); ymd(d) <= S.pTo && days.length < 92; d.setDate(d.getDate() + 1)) days.push(ymd(d));
    const byM = { efectivo: 0, tarjeta: 0, transferencia: 0 }; sales.forEach((x) => Object.keys(byM).forEach((k) => (byM[k] += cents(x.pays?.[k]))));
    const byCat = {}; exps.forEach((x) => (byCat[x.category || "Otro"] = (byCat[x.category || "Otro"] || 0) + cents(x.amount)));
    C.innerHTML = `<div class="row gap-s wrap"><input type="date" class="inp" data-from value="${S.pFrom}"><span>a</span><input type="date" class="inp" data-to value="${S.pTo}">
        ${[["Hoy", today(), today()], ["Este mes", today().slice(0, 7) + "-01", today()]].map(([l, a, b]) => `<button class="btn btn-ghost sm" data-r="${a}|${b}">${l}</button>`).join("")}</div>
      <div class="kpi-grid mt">${kpi("Ventas", $c(rev), "cart", `${sales.length} venta(s)`)}${kpi("Costo de lo vendido", $c(cogs), "box")}${kpi("Ganancia bruta", $c(gross), "chart", rev ? `margen ${Math.round((gross / rev) * 100)}%` : "")}
        ${kpi("Gastos", $c(exp), "receipt")}${kpi("Ganancia neta", $c(net), "flame", rev ? `${Math.round((net / rev) * 100)}% de las ventas` : "")}${kpi("Membresías (aparte)", $c(memberships), "users")}</div>
      <div class="card mt reveal"><h3 class="h3">Ventas por día</h3>${barChart(days.map((k, i) => ({ label: fmtDate(k), short: days.length > 15 ? (i % 5 === 0 ? k.slice(8) : "") : k.slice(8), v: pesos(byDay[k] || 0), fmt: $c(byDay[k] || 0) })))}</div>
      <div class="grid2 mt">
        <div class="card reveal"><h3 class="h3">Productos más vendidos</h3><div class="table-wrap"><table class="table"><thead><tr><th>Producto</th><th class="r">Pz</th><th class="r">Venta</th><th class="r">Ganancia</th></tr></thead><tbody>
          ${Object.entries(prod).sort((a, b) => b[1].q - a[1].q).slice(0, 15).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${v.q}</td><td class="r">${$c(v.rev)}</td><td class="r">${$c(v.profit)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted center">Sin ventas</td></tr>`}</tbody></table></div></div>
        <div class="card reveal"><h3 class="h3">Ventas por forma de pago</h3>${hbars(Object.entries(byM).map(([k, v]) => ({ label: METHODS[k], v, fmt: $c(v) })))}
          <h3 class="h3 mt">Gastos por categoría</h3>${hbars(Object.entries(byCat).map(([k, v]) => ({ label: k, v, fmt: $c(v) })))}</div></div>`;
    const set = (a, b) => { S.pFrom = a || today(); S.pTo = b && b >= S.pFrom ? b : S.pFrom; CASH_TABS.reporte(C, S).then(() => enhance(C)); };
    $("[data-from]", C).onchange = () => set($("[data-from]", C).value, $("[data-to]", C).value);
    $("[data-to]", C).onchange = () => set($("[data-from]", C).value, $("[data-to]", C).value);
    $$("[data-r]", C).forEach((b) => (b.onclick = () => set(...b.dataset.r.split("|"))));
  },
};

function expenseDialog(onDone) {
  const d = modal(`<h3 class="h3">Registrar gasto</h3><form class="form" novalidate>
      <label class="field"><span>Concepto *</span><input class="inp" name="concept" maxlength="120" required placeholder="Ej. renta, luz, limpieza, publicidad"></label>
      <div class="grid2"><label class="field"><span>Monto *</span><input class="inp" type="number" min="0" step="0.01" name="amount" inputmode="decimal" required></label>
        <label class="field"><span>Categoría</span><input class="inp" name="category" list="ecats" value="Operación"><datalist id="ecats">${["Renta", "Servicios", "Sueldos", "Mantenimiento", "Limpieza", "Publicidad", "Operación", "Otro"].map((c) => `<option value="${c}">`).join("")}</datalist></label></div>
      <div class="grid2"><label class="field"><span>Fecha</span><input class="inp" type="date" name="day" value="${today()}"></label>
        <label class="field"><span>Forma de pago</span><select class="inp" name="method"><option value="caja">Efectivo de la caja abierta</option><option>Efectivo (fuera de caja)</option><option>Transferencia</option><option>Tarjeta</option></select></label></div>
      <button class="btn btn-metal w100 lg">${icon("check")} Guardar gasto</button></form>`);
  const f = $("form", d.el);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const amount = cents(f.amount.value), concept = f.concept.value.trim();
    if (!concept) return toast("Escribe el concepto", "err");
    if (!(amount > 0)) return toast("Monto inválido", "err");
    const fromCash = f.method.value === "caja";
    const btn = $("button", f); setBusy(btn, true);
    let sessionId = null;
    if (fromCash) { sessionId = (await posState()).openSession; if (!sessionId) { setBusy(btn, false); return toast("No hay caja abierta: elige otra forma de pago", "err"); } }
    try {
      await runTransaction(db, async (tx) => {
        if (fromCash) await requireOpen(tx, sessionId);
        tx.set(doc(collection(db, "expenses")), { concept, amount: pesos(amount), category: f.category.value.trim() || "Otro", day: f.day.value || today(), method: fromCash ? "Efectivo de caja" : f.method.value, fromCash, sessionId, at: serverTimestamp() });
      });
      toast("Gasto registrado"); d.close(); onDone?.();
    } catch (err) { console.error(err); setBusy(btn, false); toast(err.message === "caja-cerrada" ? "La caja ya se cerró. Elige otra forma de pago." : "No se pudo guardar", "err"); }
  };
}

function printCut(x) {
  if (!x) return;
  const s = x.summary || {};
  const line = (l, v) => `<div class="t-row"><span>${l}</span><span>${money(v)}</span></div>`;
  const html = `<div class="ticket"><div class="t-c"><b class="t-name">${esc(CONFIG.gymName)}</b><br>CORTE DE CAJA</div>
    <div class="t-sm">Apertura: ${fmtDateTime(x.openedAt)}<br>Cierre: ${fmtDateTime(x.closedAt)}</div><div class="t-hr"></div>
    ${line("Fondo inicial", s.opening)}${line("Ventas efectivo", s.efectivo)}${line("Ventas tarjeta", s.tarjeta)}${line("Ventas transferencia", s.transferencia)}
    ${Number(s.refundCash) ? line("Devoluciones", -s.refundCash) : ""}${line("Entradas", s.cashIn)}${line("Retiros", -s.cashOut)}${line("Gastos de caja", -s.expCash)}
    <div class="t-hr"></div>${line("Esperado", x.expected)}${line("Contado", x.counted)}<div class="t-row b"><span>Diferencia</span><span>${money(x.diff)}</span></div>
    <div class="t-hr"></div>${line("Total vendido", s.total)}${SHOW_PROFIT ? `${line("Costo", -s.cost)}${line("Ganancia bruta", s.profit)}${line("Gastos de caja", -s.expAll)}<div class="t-row b"><span>Ganancia del turno</span><span>${money(s.net)}</span></div>` : ""}
    <div class="t-sm">${x.salesCount || 0} venta(s) · ${x.cancelledCount || 0} cancelada(s)${x.closeNote ? `<br>Nota: ${esc(x.closeNote)}` : ""}</div></div>`;
  const fr = document.createElement("iframe");
  fr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(fr);
  const w = fr.contentWindow; w.document.open();
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Corte</title><style>${TICKET_CSS}</style></head><body>${html}</body></html>`);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch {} setTimeout(() => fr.remove(), 1500); }, 250);
}

/* ---------- SECCIÓN: Respaldos ---------- */
// Colecciones raíz y subcolecciones que se respaldan (todo lo del sistema)
export const BACKUP_COLS = ["config", "members", "logins", "activations", "reservations", "slots", "payments", "chats", "notifications", "templates", "announcements", "counters",
  "products", "sales", "invMoves", "cashSessions", "cashMoves", "expenses", "admins", "private", "tokens"];
const SUBS = { members: ["plan", "progress", "photos", "attendance"], chats: ["messages"] };
const enc = (v) => v instanceof Timestamp ? { __ts: v.toMillis() } : Array.isArray(v) ? v.map(enc) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) : v;
const dec = (v) => v && typeof v === "object" && !Array.isArray(v) && "__ts" in v && Object.keys(v).length === 1 ? Timestamp.fromMillis(v.__ts) : Array.isArray(v) ? v.map(dec) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)])) : v;

export async function buildBackup(onProgress) {
  const out = { app: "team-savage", version: 1, createdAt: new Date().toISOString(), collections: {} };
  for (const col of BACKUP_COLS) {
    onProgress?.(col);
    const snap = await getDocs(collection(db, col));
    out.collections[col] = {};
    for (const d of snap.docs) {
      const entry = { data: enc(d.data()) };
      for (const sub of SUBS[col] || []) {
        const ss = await getDocs(collection(db, col, d.id, sub));
        if (ss.size) entry[sub] = Object.fromEntries(ss.docs.map((x) => [x.id, enc(x.data())]));
      }
      out.collections[col][d.id] = entry;
    }
  }
  return out;
}

async function restoreBackup(data, cols, onProgress) {
  // Firestore acepta hasta ~10 MB por envío: se manda en lotes pequeños (las fotos pesan)
  let n = 0, batch = writeBatch(db), inBatch = 0, bytes = 0;
  const flush = async () => { if (inBatch) { await batch.commit(); batch = writeBatch(db); inBatch = 0; bytes = 0; onProgress?.(n); } };
  const put = async (ref, val) => {
    const size = JSON.stringify(val).length;
    if (inBatch && (bytes + size > 6e6 || inBatch >= 300)) await flush();
    batch.set(ref, dec(val)); n++; inBatch++; bytes += size;
  };
  // Historial que no se puede modificar (ventas, kardex, cortes, movimientos): solo se recrean los que falten
  const IMMUTABLE = ["sales", "invMoves", "cashSessions", "cashMoves", "expenses"];
  for (const col of cols) {
    const existing = IMMUTABLE.includes(col) ? new Set((await getDocs(collection(db, col))).docs.map((d) => d.id)) : null;
    for (const [id, entry] of Object.entries(data.collections[col] || {})) {
      if (existing?.has(id)) continue;
      if (col === "counters") { await restoreCounter(id, entry.data); n++; continue; }
      // Movimientos de cajas ya cerradas solo se pueden recrear marcados como restaurados
      await put(doc(db, col, id), ["cashMoves", "expenses"].includes(col) ? { ...entry.data, restored: true } : entry.data);
      for (const sub of SUBS[col] || []) for (const [sid, v] of Object.entries(entry[sub] || {})) await put(doc(db, col, id, sub, sid), v);
    }
  }
  await flush();
  return n;
}

// Los contadores nunca retroceden (folios e IDs de socios) y la caja abierta actual se respeta
async function restoreCounter(id, data) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "counters", id), cur = await tx.get(ref), now = cur.data() || {};
    if (id === "pos") tx.set(ref, { folio: Math.max(Number(now.folio) || 0, Number(data.folio) || 0) }, { merge: true });
    else if (id === "members") tx.set(ref, { next: Math.max(Number(now.next) || 0, Number(data.next) || 0) }, { merge: true });
    else if (!cur.exists()) tx.set(ref, dec(data));
  });
  if (id === "pos") await repairFolio();
}

export async function backupSection(el, S) {
  el.innerHTML = `<div class="grid2">
    <div class="card reveal"><h3 class="h3">${icon("download")} Descargar respaldo completo</h3>
      <p class="muted small">Guarda TODO en un archivo: clientes, fichas, rutinas, dietas, progreso, fotos, chats, reservas, pagos, inventario, ventas, cortes y gastos. Guárdalo en tu computadora o en Google Drive.</p>
      <button class="btn btn-metal w100 lg mt" data-dl>${icon("download")} Descargar respaldo ahora</button><p class="small muted mt-s" data-st></p></div>
    <div class="card reveal"><h3 class="h3">${icon("archive")} Respaldos automáticos en la nube</h3>
      <p class="muted small">Cada noche a las 3:00 am el servidor guarda una copia completa (se conservan 60 días).</p>
      <div class="list mt-s" data-auto><div class="center pad"><span class="spinner"></span></div></div>
      <button class="btn btn-ghost w100 mt-s" data-now>${icon("refresh")} Respaldar en la nube ahora</button></div>
    <div class="card danger-zone reveal"><h3 class="h3">${icon("refresh", "rot180")} Restaurar desde un respaldo</h3>
      <p class="muted small">Vuelve a escribir los datos de un archivo de respaldo. No borra nada que exista; reemplaza los registros con el mismo ID por la versión del respaldo.</p>
      <label class="btn btn-ghost w100 mt-s">${icon("archive")} Elegir archivo de respaldo (.json)<input type="file" accept=".json,application/json" data-file hidden></label></div></div>`;
  $("[data-dl]", el).onclick = async (e) => {
    const btn = e.currentTarget; setBusy(btn, true, "Respaldando…");
    try {
      const data = await buildBackup((c) => ($("[data-st]", el).textContent = `Leyendo ${c}…`));
      const n = Object.values(data.collections).reduce((a, c) => a + Object.keys(c).length, 0);
      await saveBlob(new Blob([JSON.stringify(data)], { type: "application/json" }), `respaldo-team-savage-${today()}.json`);
      $("[data-st]", el).textContent = `Listo: ${n} registros principales respaldados.`;
      try { localStorage.setItem("ts_last_backup", new Date().toISOString()); } catch {}
    } catch (err) { console.error(err); toast("No se pudo generar el respaldo", "err"); }
    setBusy(btn, false);
  };
  $("[data-file]", el).onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); if (data.app !== "team-savage" || !data.collections) throw 0; } catch { return toast("Ese archivo no es un respaldo válido", "err"); }
    const cols = Object.keys(data.collections).filter((c) => BACKUP_COLS.includes(c));
    const d = modal(`<h3 class="h3">Restaurar respaldo</h3><p class="muted small">Del ${fmtDateTime(new Date(data.createdAt))}. Elige qué restaurar:</p>
      <p class="small"><b>products</b> regresa precios y existencias a como estaban ese día: márcalo solo si perdiste el inventario.</p>
      <form class="form"><div class="restore-cols">${cols.map((c) => `<label class="check"><input type="checkbox" name="c" value="${c}" ${["private", "tokens", "admins", "products", "slots"].includes(c) ? "" : "checked"}><span></span>${c} <small class="muted">(${Object.keys(data.collections[c]).length})</small></label>`).join("")}</div>
      <label class="field mt"><span>Escribe RESTAURAR para confirmar</span><input class="inp" name="ok" autocomplete="off"></label>
      <button class="btn btn-metal danger w100 lg">Restaurar</button><p class="small muted mt-s" data-p></p></form>`, { wide: true });
    $("form", d.el).onsubmit = async (ev) => {
      ev.preventDefault();
      const f = ev.target, sel = $$("input[name=c]:checked", f).map((i) => i.value);
      if (f.ok.value.trim().toUpperCase() !== "RESTAURAR") return toast("Escribe RESTAURAR para confirmar", "err");
      if (!sel.length) return toast("Elige al menos una sección", "err");
      const btn = $("button", f); setBusy(btn, true, "Restaurando…");
      try { const n = await restoreBackup(data, sel, (k) => ($("[data-p]", d.el).textContent = `${k} registros escritos…`)); toast(`Restaurado: ${n} registros`); d.close(); }
      catch (err) { console.error(err); setBusy(btn, false); toast("La restauración se detuvo. Puedes volver a intentarlo: es seguro repetirla.", "err"); }
    };
  };
  // Respaldos automáticos (Cloud Function con verificación de admin)
  const api = async (q, opts = {}) => {
    const token = await auth.currentUser.getIdToken();
    const r = await fetch(`${FUNCTIONS_URL}/backups?${q}`, { ...opts, headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r;
  };
  const loadAuto = async () => {
    const box = $("[data-auto]", el);
    try {
      const { files = [] } = await (await api("list=1")).json();
      box.innerHTML = files.slice(0, 15).map((f) => `<div class="li"><div class="grow"><b>${esc(f.name.replace(/^.*\//, ""))}</b><small>${fmtDateTime(new Date(f.updated))} · ${(f.size / 1048576).toFixed(1)} MB</small></div>
        <button class="icon-btn sm" data-get="${esc(f.name)}" title="Descargar">${icon("download")}</button></div>`).join("") || `<p class="muted small">Aún no hay respaldos automáticos (el primero se hace esta noche).</p>`;
      $$("[data-get]", box).forEach((b) => (b.onclick = async () => {
        try { const r = await api(`file=${encodeURIComponent(b.dataset.get)}`); await saveBlob(await r.blob(), b.dataset.get.replace(/^.*\//, "").replace(/\.gz$/, "")); }
        catch (err) { console.error(err); toast("No se pudo descargar", "err"); }
      }));
    } catch (err) { console.warn(err); box.innerHTML = `<p class="muted small">No se pudo consultar la nube.</p>`; }
  };
  $("[data-now]", el).onclick = async (e) => {
    const btn = e.currentTarget; setBusy(btn, true, "Respaldando…");
    try { await api("run=1", { method: "POST" }); toast("Respaldo en la nube creado"); loadAuto(); } catch (err) { console.error(err); toast("No se pudo respaldar en la nube", "err"); }
    setBusy(btn, false);
  };
  loadAuto();
}
