// Corte por tamaño de cama: divide el cartel en columnas y filas que entren en la impresora,
// ubicando cada corte donde cruza menos material, con un encastre cola de milano en cada cruce
// (macho en la pieza de la izquierda / de arriba, hembra con holgura en la vecina).
import { unirFormas, restarFormas, intersectarFormas, desplazarFormas, trasladarFormas, recortarAnillos } from './geometria.js';

const MARGEN = 5;          // mm libres por lado en la cama (falda / brim)
const PROF_MAX = 7;        // mm, lo máximo que sobresale un macho
const CRUCE_MIN = 2.5;     // mm, cruces más cortos (roces) no llevan encastre
const SEGUIR = PROF_MAX + 2; // mm que el material debe seguir a cada lado del corte para alojar el encastre
const PENALIDAD = 40;      // costo extra (en mm de material) de un roce o de un corte en una punta

const rect = (x0, y0, x1, y1) => ({ exterior: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], agujeros: [] });
const limitar = (v, a, b) => Math.min(b, Math.max(a, v));

export function cajaDe(formas) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const f of formas) for (const [x, y] of f.exterior) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, ancho: maxX - minX, alto: maxY - minY };
}

// Tramos donde la recta (x = c si eje 'x', y = c si eje 'y') atraviesa material: [[desde, hasta], ...]
function cruces(formas, eje, c) {
  const [i, j] = eje === 'x' ? [0, 1] : [1, 0];
  const t = [];
  for (const f of formas) for (const a of [f.exterior, ...f.agujeros]) {
    for (let k = 0; k < a.length; k++) {
      const p = a[k], q = a[(k + 1) % a.length];
      if ((p[i] > c) !== (q[i] > c)) t.push(p[j] + (c - p[i]) / (q[i] - p[i]) * (q[j] - p[j]));
    }
  }
  t.sort((a, b) => a - b);
  const tramos = [];
  for (let k = 0; k + 1 < t.length; k += 2) tramos.push([t[k], t[k + 1]]);
  return tramos;
}

// Posiciones de corte a lo largo de un eje. `sentido` = +1 recorre de menor a mayor (columnas),
// -1 de mayor a menor (filas, de arriba hacia abajo). La pieza "anterior" lleva los machos.
function elegirCortes(formas, eje, min, max, util, sentido) {
  const largo = max - min;
  if (largo <= util) return [];
  const paso = util - PROF_MAX;     // una pieza con machos no puede ocupar toda la cama
  let n = 2;
  while ((n - 1) * paso + util < largo) n++;
  const inicio = sentido > 0 ? min : max;
  const memo = new Map();
  const crucesEn = c => {
    const k = Math.round(c * 100);
    if (!memo.has(k)) memo.set(k, cruces(formas, eje, c));
    return memo.get(k);
  };
  // ¿Hay material a `dist` mm de la línea, frente al tramo [a, b]? (con margen para trazos inclinados hasta 45°)
  const sigue = (c, a, b, dist) => crucesEn(c + dist).some(([p, q]) => q > a - dist && p < b + dist);
  // Costo del material que cruza la línea a distancia d de `inicio` (memorizado por posición de la grilla)
  const PASO_GRILLA = 0.5;
  const material = new Map();
  const costoMaterial = i => {
    if (!material.has(i)) {
      const c = inicio + sentido * i * PASO_GRILLA + 1e-4;
      let costo = 0;
      for (const [a, b] of crucesEn(c)) {
        costo += b - a;
        // Roce tangencial, o punta de un trazo: de un lado queda un pedacito donde no entra el encastre
        if (b - a < CRUCE_MIN || !sigue(c, a, b, SEGUIR) || !sigue(c, a, b, -SEGUIR)) costo += PENALIDAD;
      }
      material.set(i, costo);
    }
    return material.get(i);
  };

  // Todos los cortes a la vez (programación dinámica sobre una grilla de 0,5 mm): elegirlos uno por uno
  // puede dejar al siguiente sin otra opción que una punta. Restricciones: cada pieza con machos
  // ocupa a lo sumo `paso`, la última a lo sumo `util`, y ninguna mide menos de 15 mm.
  const N = Math.floor(largo / PASO_GRILLA);
  const iMin = Math.ceil(15 / PASO_GRILLA), iPaso = Math.floor(paso / PASO_GRILLA);
  const costoCorte = (i, k) => costoMaterial(i) + 0.05 * Math.abs(i * PASO_GRILLA - (k * largo) / n);
  let dp = new Float64Array(N + 1).fill(Infinity);
  const padres = [];
  for (let i = iMin; i <= Math.min(iPaso, N); i++) dp[i] = costoCorte(i, 1);
  for (let k = 2; k < n; k++) {
    const sig = new Float64Array(N + 1).fill(Infinity), padre = new Int32Array(N + 1).fill(-1);
    for (let i = 0; i <= N; i++) {
      let mejor = Infinity, jm = -1;
      for (let j = Math.max(0, i - iPaso); j <= i - iMin; j++) if (dp[j] < mejor) { mejor = dp[j]; jm = j; }
      if (jm >= 0) { sig[i] = mejor + costoCorte(i, k); padre[i] = jm; }
    }
    padres.push(padre);
    dp = sig;
  }
  // El último corte tiene que dejar una pieza final que entre en la cama
  let fin = -1;
  for (let i = 0; i <= N; i++) if (largo - i * PASO_GRILLA <= util && (fin < 0 || dp[i] < dp[fin])) fin = i;
  if (fin < 0 || !Number.isFinite(dp[fin])) {
    // Sin solución en la grilla (no debería pasar): cortes parejos
    return Array.from({ length: n - 1 }, (_, k) => inicio + sentido * ((k + 1) * largo) / n + 1e-4);
  }
  const indices = [fin];
  for (let k = padres.length - 1; k >= 0; k--) indices.unshift(padres[k][indices[0]]);
  return indices.map(i => inicio + sentido * i * PASO_GRILLA + 1e-4);
}

// Cola de milano en cada cruce del corte. `sentido` indica hacia dónde sobresale el macho.
function colasDeMilano(formas, eje, c, sentido) {
  return cruces(formas, eje, c).filter(([a, b]) => b - a >= CRUCE_MIN).map(([a, b]) => {
    const L = b - a, m = (a + b) / 2;
    const base = limitar(0.5 * L, 2.5, 10);            // ancho sobre la línea de corte
    const punta = Math.max(base, Math.min(base * 1.45, L * 0.9));   // más ancho en la punta: traba
    const prof = limitar(0.8 * base, 3, PROF_MAX);
    const e = 0.5;                                     // se mete un poco en la pieza propia
    const puntos = eje === 'x'
      ? [[c - sentido * e, m - base / 2], [c + sentido * prof, m - punta / 2], [c + sentido * prof, m + punta / 2], [c - sentido * e, m + base / 2]]
      : [[m - base / 2, c - sentido * e], [m - punta / 2, c + sentido * prof], [m + punta / 2, c + sentido * prof], [m + base / 2, c - sentido * e]];
    return { centro: m, forma: { exterior: puntos, agujeros: [] } };
  });
}

/**
 * @param capas { fondo, paredes, piso, alto } de capasDeImpresion()
 * @param op { camaX, camaY, holgura }
 * @returns { columnas, filas, cortesX, cortesY, piezas:[{ id, col, fila, fondo, paredes, juntas, caja, cabe }] }
 */
export function planificarCortes(capas, { camaX, camaY, holgura }) {
  const caja = cajaDe(capas.fondo);
  const utilX = camaX - 2 * MARGEN, utilY = camaY - 2 * MARGEN;
  const cortesX = elegirCortes(capas.fondo, 'x', caja.minX, caja.maxX, utilX, 1);
  const cortesY = elegirCortes(capas.fondo, 'y', caja.minY, caja.maxY, utilY, -1);

  const lejos = 1000 + Math.max(caja.ancho, caja.alto);
  const xs = [caja.minX - lejos, ...cortesX, caja.maxX + lejos];
  const ys = [caja.maxY + lejos, ...cortesY, caja.minY - lejos];   // de arriba hacia abajo

  const machosX = cortesX.map(c => colasDeMilano(capas.fondo, 'x', c, 1));    // macho a la derecha
  const machosY = cortesY.map(c => colasDeMilano(capas.fondo, 'y', c, -1));   // macho hacia abajo
  const enRango = (lista, a, b) => lista.filter(t => t.centro > Math.min(a, b) && t.centro < Math.max(a, b)).map(t => t.forma);

  const piezas = [];
  for (let fila = 0; fila < ys.length - 1; fila++) {
    for (let col = 0; col < xs.length - 1; col++) {
      const machos = [
        ...(col < cortesX.length ? enRango(machosX[col], ys[fila], ys[fila + 1]) : []),
        ...(fila < cortesY.length ? enRango(machosY[fila], xs[col], xs[col + 1]) : []),
      ];
      const hembras = [
        ...(col > 0 ? enRango(machosX[col - 1], ys[fila], ys[fila + 1]) : []),
        ...(fila > 0 ? enRango(machosY[fila - 1], xs[col], xs[col + 1]) : []),
      ];
      let region = unirFormas([rect(xs[col], ys[fila + 1], xs[col + 1], ys[fila])], machos);
      if (hembras.length) region = restarFormas(region, desplazarFormas(hembras, holgura));
      const fondo = intersectarFormas(capas.fondo, region);
      if (!fondo.length) continue;
      const paredes = intersectarFormas(capas.paredes, region);
      const c = cajaDe(fondo);
      const cabe = (c.ancho <= camaX && c.alto <= camaY) || (c.alto <= camaX && c.ancho <= camaY);
      // Juntas: el borde de la región (corte + encastres) sobre el material, en el fondo y en las paredes
      const borde = region.flatMap(f => [f.exterior, ...f.agujeros]);
      const juntas = { fondo: recortarAnillos(borde, fondo), paredes: recortarAnillos(borde, paredes) };
      piezas.push({ id: `c${col + 1}f${fila + 1}`, col, fila, fondo, paredes, juntas, caja: c, cabe });
    }
  }
  return { columnas: xs.length - 1, filas: ys.length - 1, cortesX, cortesY, piezas };
}

// Capas de una pieza centradas en el origen, listas para generarStl()
export function capasDePieza(pieza, capas) {
  const dx = -(pieza.caja.minX + pieza.caja.maxX) / 2, dy = -(pieza.caja.minY + pieza.caja.maxY) / 2;
  return {
    fondo: trasladarFormas(pieza.fondo, dx, dy),
    paredes: trasladarFormas(pieza.paredes, dx, dy),
    piso: capas.piso,
    alto: capas.alto,
  };
}
