/* Usuarios del personal (recepción, etc.): solo el dueño los crea, edita, desactiva o elimina.
   Se usa el Admin SDK para que crear una cuenta no cierre la sesión del dueño. */
const { onRequest } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const ADMIN_EMAIL = "sebas@teamsavage.app";
const DOMAIN = "staff.teamsavage.app";
// Debe coincidir con js/permisos.js y firestore.rules
const ALL = ["agenda", "reservar", "clientes_ver", "clientes_editar", "planes", "chat", "pagos", "reportes",
  "pos", "pos_cancelar", "inventario", "inventario_editar", "gastos", "ganancias", "avisos"];
const CORS = ["https://team-savage.com", "https://www.team-savage.com", "http://localhost:5180", "https://localhost", "capacitor://localhost"];

async function owner(req) {
  const m = /^Bearer (.+)$/.exec(req.get("Authorization") || "");
  if (!m) return null;
  try {
    const t = await getAuth().verifyIdToken(m[1]);
    if (t.email === ADMIN_EMAIL) return t;
    return (await getFirestore().doc(`admins/${t.uid}`).get()).exists ? t : null;
  } catch { return null; }
}
const cleanPerms = (p) => [...new Set((Array.isArray(p) ? p : []).filter((x) => ALL.includes(x)))];
const fail = (res, code, msg) => res.status(code).json({ error: msg });

exports.staffAdmin = onRequest({ cors: CORS }, async (req, res) => {
  if (req.method !== "POST") return fail(res, 405, "Método no permitido");
  if (!(await owner(req))) return fail(res, 403, "Solo el administrador");
  const b = req.body || {};
  const db = getFirestore(), auth = getAuth();
  try {
    if (b.action === "create") {
      const username = String(b.username || "").trim().toLowerCase();
      const name = String(b.name || "").trim().slice(0, 60);
      if (!/^[a-z0-9._-]{3,24}$/.test(username)) return fail(res, 400, "Usuario inválido: 3 a 24 letras, números, punto o guion, sin espacios");
      if (String(b.password || "").length < 6) return fail(res, 400, "La contraseña debe tener al menos 6 caracteres");
      if (!name) return fail(res, 400, "Escribe el nombre");
      let user;
      try { user = await auth.createUser({ email: `${username}@${DOMAIN}`, password: String(b.password), displayName: name }); }
      catch (e) { if (e.code === "auth/email-already-exists") return fail(res, 409, "Ese usuario ya existe"); throw e; }
      await db.doc(`staff/${user.uid}`).set({ username, name, perms: cleanPerms(b.perms), active: true, createdAt: FieldValue.serverTimestamp() });
      return res.json({ uid: user.uid });
    }
    const uid = String(b.uid || "");
    const ref = db.doc(`staff/${uid}`);
    if (!uid || !(await ref.get()).exists) return fail(res, 404, "Usuario no encontrado");
    if (b.action === "update") {
      const active = b.active !== false;
      await ref.update({ name: String(b.name || "").trim().slice(0, 60) || FieldValue.delete(), perms: cleanPerms(b.perms), active, updatedAt: FieldValue.serverTimestamp() });
      await auth.updateUser(uid, { disabled: !active });
      if (!active) await auth.revokeRefreshTokens(uid); // lo saca de inmediato
      return res.json({ ok: true });
    }
    if (b.action === "password") {
      if (String(b.password || "").length < 6) return fail(res, 400, "La contraseña debe tener al menos 6 caracteres");
      await auth.updateUser(uid, { password: String(b.password) });
      await auth.revokeRefreshTokens(uid);
      return res.json({ ok: true });
    }
    if (b.action === "delete") {
      await auth.deleteUser(uid).catch((e) => { if (e.code !== "auth/user-not-found") throw e; });
      await ref.delete();
      return res.json({ ok: true });
    }
    fail(res, 400, "Acción inválida");
  } catch (e) {
    console.error("staffAdmin", e);
    fail(res, 500, "Error del servidor");
  }
});
