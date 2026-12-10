// Permisos del personal (recepción, etc.). El dueño (admin) siempre tiene todo.
// La lista se repite en functions/staff.js y en firestore.rules: si se agrega uno, agregarlo en los tres.
export const PERMS = [
  { group: "Reservas", items: [
    ["agenda", "Ver agenda y reservas"],
    ["reservar", "Crear, confirmar, cancelar reservas y hacer check-in"],
  ] },
  { group: "Clientes", items: [
    ["clientes_ver", "Ver clientes y sus fichas"],
    ["clientes_editar", "Registrar clientes, editar fichas y restablecer accesos"],
    ["planes", "Progreso, rutinas y dietas"],
    ["chat", "Chat con los clientes"],
  ] },
  { group: "Dinero", items: [
    ["pagos", "Ver y registrar pagos de membresías"],
    ["reportes", "Ver reportes generales"],
  ] },
  { group: "Punto de venta", items: [
    ["pos", "Vender, abrir caja y hacer corte"],
    ["pos_cancelar", "Cancelar ventas"],
    ["inventario", "Ver inventario"],
    ["inventario_editar", "Editar productos, entradas y ajustes de inventario"],
    ["gastos", "Registrar gastos"],
    ["ganancias", "Ver ventas, cortes anteriores y ganancias"],
  ] },
  { group: "Comunicación", items: [
    ["avisos", "Enviar avisos a los socios"],
  ] },
];
export const ALL_PERMS = PERMS.flatMap((g) => g.items.map(([k]) => k));
export const PERM_LABEL = Object.fromEntries(PERMS.flatMap((g) => g.items));

// Qué permiso(s) abren cada sección del panel (con uno basta). Sin entrada = solo el dueño.
export const SECTION_PERMS = {
  inicio: ["agenda", "clientes_ver", "pos", "pagos"],
  reservas: ["agenda", "reservar"],
  clientes: ["clientes_ver", "clientes_editar"],
  cliente: ["clientes_ver", "clientes_editar", "planes", "pagos"],
  progreso: ["planes"], rutinas: ["planes"], dietas: ["planes"],
  chat: ["chat"],
  reportes: ["reportes"],
  ingresos: ["pagos"],
  pos: ["pos"],
  inventario: ["inventario", "inventario_editar"],
  caja: ["pos", "ganancias", "gastos"],
  avisos: ["avisos"],
  // respaldos y config: solo el dueño
};

/** role: { owner: true } o { owner: false, perms: [...] } */
export const can = (role, p) => !!role && (role.owner || (role.perms || []).includes(p));
export const canAny = (role, ps) => ps.some((p) => can(role, p));
export const canSection = (role, s) => !!role && (role.owner || (SECTION_PERMS[s] ? canAny(role, SECTION_PERMS[s]) : false));
