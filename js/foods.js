// Tabla de alimentos (valores aproximados por 100 g de porción comestible; cocidos cuando se indica).
// Fuentes de referencia: tablas USDA / SMAE (Sistema Mexicano de Alimentos Equivalentes). Uso orientativo.
// [nombre, grupo, kcal, proteína g, carbohidratos g, grasa g, gramos por pieza (opcional), sinónimos]
export const GROUPS = {
  proteina: "Proteína animal", lacteo: "Lácteos", leguminosa: "Leguminosas", cereal: "Cereales y tubérculos",
  fruta: "Frutas", verdura: "Verduras", grasa: "Grasas", bebida: "Bebidas", otro: "Otros",
};
const RAW = [
  // Proteína animal
  ["Pechuga de pollo (cocida)", "proteina", 165, 31, 0, 3.6, 0, "pollo pechuga"],
  ["Muslo de pollo sin piel (cocido)", "proteina", 209, 26, 0, 10.9, 0, "pierna muslo"],
  ["Pechuga de pavo (cocida)", "proteina", 147, 30, 0, 2, 0, "pavo"],
  ["Jamón de pavo", "proteina", 104, 17, 2, 3, 20, "jamon"],
  ["Carne de res magra (cocida)", "proteina", 217, 26, 0, 12, 0, "res bistec filete sirloin carne"],
  ["Carne molida de res 90/10 (cocida)", "proteina", 217, 26, 0, 11.7, 0, "molida"],
  ["Carne de cerdo, lomo (cocido)", "proteina", 242, 27, 0, 14, 0, "cerdo puerco lomo"],
  ["Salmón (cocido)", "proteina", 206, 22, 0, 12, 0, "salmon"],
  ["Atún en agua (drenado)", "proteina", 116, 26, 0, 1, 0, "atun lata"],
  ["Atún fresco (cocido)", "proteina", 184, 30, 0, 6.3, 0, "atun"],
  ["Tilapia (cocida)", "proteina", 128, 26, 0, 2.7, 0, "pescado blanco mojarra"],
  ["Camarón (cocido)", "proteina", 99, 24, 0.2, 0.3, 0, "camaron"],
  ["Huevo entero", "proteina", 143, 12.6, 0.7, 9.5, 50, "huevo huevos"],
  ["Clara de huevo", "proteina", 52, 10.9, 0.7, 0.2, 33, "claras"],
  ["Proteína en polvo (whey)", "proteina", 400, 80, 8, 6, 30, "proteina whey scoop"],
  ["Sardina en tomate", "proteina", 186, 18, 2, 12, 0, "sardinas"],
  ["Machaca de res", "proteina", 410, 65, 2, 15, 0, "machaca"],
  // Lácteos
  ["Leche descremada", "lacteo", 34, 3.4, 5, 0.1, 0, "leche light"],
  ["Leche entera", "lacteo", 61, 3.2, 4.8, 3.3, 0, "leche"],
  ["Leche de almendra sin azúcar", "lacteo", 15, 0.6, 0.3, 1.2, 0, "almendra"],
  ["Yogur griego natural", "lacteo", 97, 9, 3.6, 5, 0, "yogurt griego"],
  ["Yogur griego 0%", "lacteo", 59, 10, 3.6, 0.4, 0, "yogurt griego light"],
  ["Queso panela", "lacteo", 264, 20, 3, 19, 30, "panela"],
  ["Queso cottage", "lacteo", 98, 11, 3.4, 4.3, 0, "cottage"],
  ["Queso Oaxaca", "lacteo", 356, 25, 2, 28, 30, "oaxaca quesillo"],
  ["Queso manchego", "lacteo", 390, 26, 1, 31, 20, "manchego"],
  // Leguminosas
  ["Frijol cocido", "leguminosa", 127, 8.7, 22.8, 0.5, 0, "frijoles frijol negro bayo"],
  ["Lenteja cocida", "leguminosa", 116, 9, 20, 0.4, 0, "lentejas"],
  ["Garbanzo cocido", "leguminosa", 164, 8.9, 27, 2.6, 0, "garbanzos"],
  ["Edamame", "leguminosa", 121, 11.9, 8.9, 5.2, 0, "soya"],
  ["Tofu firme", "leguminosa", 144, 17, 3, 8.7, 0, "tofu"],
  // Cereales y tubérculos
  ["Arroz blanco (cocido)", "cereal", 130, 2.7, 28, 0.3, 0, "arroz"],
  ["Arroz integral (cocido)", "cereal", 123, 2.7, 25.6, 1, 0, "arroz integral"],
  ["Avena en hojuelas (cruda)", "cereal", 389, 16.9, 66, 6.9, 0, "avena"],
  ["Tortilla de maíz", "cereal", 218, 5.7, 44.6, 2.9, 30, "tortilla tortillas"],
  ["Tortilla de harina", "cereal", 304, 8.2, 50, 7.9, 40, "tortilla de harina"],
  ["Pan integral", "cereal", 247, 13, 41, 3.4, 28, "pan integral rebanada"],
  ["Pan blanco de caja", "cereal", 265, 9, 49, 3.2, 25, "pan bimbo"],
  ["Bolillo", "cereal", 277, 9, 56, 1.7, 70, "bolillo telera"],
  ["Pasta (cocida)", "cereal", 158, 5.8, 31, 0.9, 0, "pasta espagueti sopa"],
  ["Papa (cocida)", "cereal", 87, 1.9, 20, 0.1, 150, "papa papas"],
  ["Camote (cocido)", "cereal", 90, 2, 20.7, 0.2, 130, "camote batata"],
  ["Quinoa (cocida)", "cereal", 120, 4.4, 21.3, 1.9, 0, "quinoa"],
  ["Galleta de arroz", "cereal", 387, 8, 81, 2.8, 9, "galletas de arroz"],
  ["Elote (cocido)", "cereal", 96, 3.4, 21, 1.5, 90, "elote maiz"],
  ["Cereal de caja (hojuelas)", "cereal", 357, 7, 84, 0.9, 0, "cereal corn flakes"],
  ["Granola", "cereal", 471, 10, 64, 20, 0, "granola"],
  ["Tostada horneada", "cereal", 400, 8, 76, 6, 12, "tostadas"],
  // Frutas
  ["Plátano", "fruta", 89, 1.1, 22.8, 0.3, 120, "platano banana"],
  ["Manzana", "fruta", 52, 0.3, 13.8, 0.2, 180, "manzana"],
  ["Fresa", "fruta", 32, 0.7, 7.7, 0.3, 12, "fresas"],
  ["Papaya", "fruta", 43, 0.5, 10.8, 0.3, 0, "papaya"],
  ["Mango", "fruta", 60, 0.8, 15, 0.4, 200, "mango"],
  ["Naranja", "fruta", 47, 0.9, 11.8, 0.1, 130, "naranja"],
  ["Piña", "fruta", 50, 0.5, 13.1, 0.1, 0, "pina"],
  ["Sandía", "fruta", 30, 0.6, 7.6, 0.2, 0, "sandia"],
  ["Melón", "fruta", 34, 0.8, 8.2, 0.2, 0, "melon"],
  ["Uvas", "fruta", 69, 0.7, 18, 0.2, 5, "uva"],
  ["Pera", "fruta", 57, 0.4, 15, 0.1, 170, "pera"],
  ["Arándanos", "fruta", 57, 0.7, 14.5, 0.3, 0, "arandanos blueberries moras"],
  ["Kiwi", "fruta", 61, 1.1, 14.7, 0.5, 70, "kiwi"],
  ["Guayaba", "fruta", 68, 2.6, 14.3, 1, 60, "guayaba"],
  ["Durazno", "fruta", 39, 0.9, 9.5, 0.3, 150, "durazno melocoton"],
  // Verduras
  ["Brócoli", "verdura", 35, 2.4, 7.2, 0.4, 0, "brocoli"],
  ["Espinaca", "verdura", 23, 2.9, 3.6, 0.4, 0, "espinacas"],
  ["Lechuga", "verdura", 15, 1.4, 2.9, 0.2, 0, "lechuga ensalada"],
  ["Pepino", "verdura", 15, 0.7, 3.6, 0.1, 0, "pepino"],
  ["Jitomate", "verdura", 18, 0.9, 3.9, 0.2, 120, "tomate jitomate"],
  ["Calabacita", "verdura", 17, 1.2, 3.1, 0.3, 0, "calabaza calabacita"],
  ["Zanahoria", "verdura", 41, 0.9, 9.6, 0.2, 70, "zanahoria"],
  ["Nopal", "verdura", 16, 1.3, 3.3, 0.1, 0, "nopales"],
  ["Ejotes", "verdura", 31, 1.8, 7, 0.2, 0, "ejote"],
  ["Champiñones", "verdura", 22, 3.1, 3.3, 0.3, 0, "champinones hongos"],
  ["Coliflor", "verdura", 25, 1.9, 5, 0.3, 0, "coliflor"],
  ["Pimiento morrón", "verdura", 26, 1, 6, 0.3, 0, "morron pimiento"],
  ["Cebolla", "verdura", 40, 1.1, 9.3, 0.1, 0, "cebolla"],
  ["Chayote", "verdura", 19, 0.8, 4.5, 0.1, 0, "chayote"],
  // Grasas
  ["Aguacate", "grasa", 160, 2, 8.5, 14.7, 0, "aguacate palta"],
  ["Aceite de oliva", "grasa", 884, 0, 0, 100, 0, "aceite oliva"],
  ["Aceite vegetal", "grasa", 884, 0, 0, 100, 0, "aceite"],
  ["Almendras", "grasa", 579, 21, 21.6, 49.9, 1.2, "almendra"],
  ["Nueces", "grasa", 654, 15.2, 13.7, 65.2, 4, "nuez"],
  ["Cacahuates", "grasa", 567, 25.8, 16.1, 49.2, 0, "cacahuate mani"],
  ["Crema de cacahuate", "grasa", 588, 25, 20, 50, 16, "crema de mani peanut butter"],
  ["Semillas de chía", "grasa", 486, 16.5, 42, 30.7, 0, "chia"],
  ["Mantequilla", "grasa", 717, 0.9, 0.1, 81, 0, "mantequilla"],
  ["Pistaches", "grasa", 560, 20, 27.5, 45, 0, "pistache"],
  // Bebidas
  ["Refresco regular", "bebida", 42, 0, 10.6, 0, 0, "refresco coca soda"],
  ["Jugo de naranja", "bebida", 45, 0.7, 10.4, 0.2, 0, "jugo"],
  ["Bebida deportiva", "bebida", 26, 0, 6.4, 0, 0, "gatorade powerade isotonica"],
  ["Cerveza", "bebida", 43, 0.5, 3.6, 0, 0, "cerveza"],
  ["Café negro", "bebida", 2, 0.3, 0, 0, 0, "cafe americano"],
  // Otros
  ["Miel", "otro", 304, 0.3, 82.4, 0, 21, "miel"],
  ["Azúcar", "otro", 387, 0, 100, 0, 5, "azucar"],
  ["Chocolate amargo 70%", "otro", 598, 7.8, 45.9, 42.6, 0, "chocolate"],
  ["Barra de proteína", "otro", 350, 30, 35, 10, 60, "barrita protein bar"],
  ["Pizza (rebanada)", "otro", 266, 11, 33, 10, 107, "pizza"],
  ["Hamburguesa sencilla", "otro", 254, 13, 30, 9, 110, "hamburguesa"],
  ["Taco de pastor", "otro", 220, 12, 20, 10, 80, "tacos pastor"],
  ["Papas fritas", "otro", 312, 3.4, 41, 15, 0, "papas fritas francesa"],
  ["Galletas dulces", "otro", 480, 6, 68, 20, 10, "galletas"],
];
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const FOODS = RAW.map(([name, group, kcal, p, c, f, piece, syn], i) => ({ id: i, name, group, kcal, p, c, f, piece, key: norm(name + " " + syn) }));

export function searchFoods(q, limit = 8) {
  const t = norm(q).trim();
  if (!t) return [];
  const words = t.split(/\s+/);
  return FOODS.map((x) => ({ x, s: words.every((w) => x.key.includes(w)) ? (norm(x.name).startsWith(t) ? 0 : 1) : 9 }))
    .filter((r) => r.s < 9).sort((a, b) => a.s - b.s || a.x.name.length - b.x.name.length).slice(0, limit).map((r) => r.x);
}
/** Nutrientes de una cantidad en gramos */
export const portion = (food, g) => ({ g, kcal: (food.kcal * g) / 100, p: (food.p * g) / 100, c: (food.c * g) / 100, f: (food.f * g) / 100 });
/** Macro principal por calorías (p=4, c=4, g=9) */
export function mainMacro(food) {
  const e = { p: food.p * 4, c: food.c * 4, f: food.f * 9 };
  const tot = e.p + e.c + e.f || 1;
  const k = Object.entries(e).sort((a, b) => b[1] - a[1])[0][0];
  return { k, share: e[k] / tot };
}
export const MACRO_NAME = { p: "proteína", c: "carbohidratos", f: "grasa" };

/**
 * ¿Se puede cambiar lo que puso el coach (from, gramos) por otro alimento (to)?
 * Devuelve los gramos equivalentes en calorías y un veredicto según el macro principal.
 */
export function substitute(from, grams, to) {
  const target = portion(from, grams);
  const g = to.kcal ? (target.kcal / to.kcal) * 100 : 0;
  const alt = portion(to, g);
  const a = mainMacro(from), b = mainMacro(to);
  const dp = alt.p - target.p;
  let level, msg;
  if (from.group === to.group || (a.k === b.k && Math.abs(a.share - b.share) < 0.25)) {
    level = "ok"; msg = `Buen sustituto: los dos aportan principalmente ${MACRO_NAME[a.k]}.`;
    if (a.k === "p" && dp < -target.p * 0.25) { level = "warn"; msg = `Sirve, pero con la misma energía te da ${Math.abs(dp).toFixed(0)} g menos de proteína.`; }
  } else if (a.k === b.k) {
    level = "warn"; msg = `Parecido, pero no igual: revisa la diferencia de macros.`;
  } else {
    level = "bad"; msg = `No es equivalente: lo que te puso tu coach es sobre todo ${MACRO_NAME[a.k]} y este alimento es sobre todo ${MACRO_NAME[b.k]}.`;
  }
  if (g > 600) { level = "bad"; msg = `Tendrías que comer ${Math.round(g)} g para igualar las calorías; no es práctico.`; }
  return { grams: g, target, alt, level, msg };
}
/** Alternativas del mismo grupo, ordenadas por parecido de macros */
export function similarFoods(food, n = 4) {
  const m = mainMacro(food);
  const ratio = (x) => { const t = x.p * 4 + x.c * 4 + x.f * 9 || 1; return [x.p * 4 / t, x.c * 4 / t, x.f * 9 / t]; };
  const r0 = ratio(food);
  return FOODS.filter((x) => x.id !== food.id && (x.group === food.group || mainMacro(x).k === m.k) && x.kcal > 5)
    .map((x) => { const r = ratio(x); return { x, d: Math.abs(r[0] - r0[0]) + Math.abs(r[1] - r0[1]) + Math.abs(r[2] - r0[2]) }; })
    .sort((a, b) => a.d - b.d).slice(0, n).map((r) => r.x);
}
/** Alimentos de la tabla que aparecen en un texto (ej. la dieta del coach): el que mejor coincide en cada renglón */
const STOP = new Set(["de", "del", "con", "sin", "cocido", "cocida", "cruda", "crudo", "drenado", "natural", "entero", "regular", "rebanada"]);
const words = (s) => norm(s).replace(/[^a-z0-9ñ\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
export function foodsInText(text) {
  const out = new Map();
  for (const line of String(text || "").split(/\n|,|;|\+|\by\b|\bcon\b|\bo\b/i)) {
    const lw = words(line);
    if (!lw.length) continue;
    const has = (w) => lw.some((x) => x === w || x.startsWith(w) || w.startsWith(x) && x.length > 3);
    let best = null, bestScore = 0;
    for (const f of FOODS) {
      const nw = words(f.name), syn = words(f.key).filter((w) => !nw.includes(w));
      const hit = nw.filter(has).length;
      const score = hit / nw.length + (hit ? hit * 0.5 : 0) + (syn.some(has) ? 0.4 : 0) + (has(nw[0]) ? 0.2 : 0);
      if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) < 1e-9 && best && f.name.length < best.name.length)) { best = f; bestScore = score; }
    }
    if (best && bestScore >= 0.4) out.set(best.id, best);
  }
  return [...out.values()].slice(0, 12);
}
