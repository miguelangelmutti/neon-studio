// Curvas del dibujo a mano (sección Dibujo). Todo en mm del cartel, con y hacia arriba.
// Un trazo es una lista de nodos Bézier { x, y, ex, ey, sx, sy }: el punto, su tirador de entrada
// y su tirador de salida (un tirador igual al punto = sin curva de ese lado).
// Las B-curvas guardan además sus puntos de control { x, y, fijo } y sus nodos se recalculan de ellos.

export const nodo = (x, y, ex = x, ey = y, sx = x, sy = y) => ({ x, y, ex, ey, sx, sy });
const sinSalida = n => n.sx === n.x && n.sy === n.y;
const sinEntrada = n => n.ex === n.x && n.ey === n.y;
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const K_CIRCULO = 0.5522847498;   // tirador de un cuarto de círculo con Bézier cúbicas

// ---------- B-spline cúbica uniforme ----------
// Cada cuatro puntos de control consecutivos dan un tramo Bézier. Repetir un punto tres veces hace
// que la curva pase por él con esquina ("fijo"); los extremos de una curva abierta siempre son fijos.
export function bsplineANodos(control, cerrado) {
  const n = control.length;
  if (n < 2) return [];
  if (n === 2 || (n < 3 && cerrado)) return control.map(p => nodo(p.x, p.y));
  const ext = [];
  control.forEach((p, i) => {
    const veces = p.fijo || (!cerrado && (i === 0 || i === n - 1)) ? 3 : 1;
    for (let k = 0; k < veces; k++) ext.push(p);
  });
  if (cerrado) ext.push(ext[0], ext[1], ext[2]);

  const tramos = [];
  for (let i = 0; i + 3 < ext.length; i++) {
    const [p0, p1, p2, p3] = [ext[i], ext[i + 1], ext[i + 2], ext[i + 3]];
    const c = (a, b, d, e) => ({ x: (a * p0.x + b * p1.x + d * p2.x + e * p3.x) / 6, y: (a * p0.y + b * p1.y + d * p2.y + e * p3.y) / 6 });
    const t = [c(1, 4, 1, 0), c(0, 4, 2, 0), c(0, 2, 4, 0), c(0, 1, 4, 1)];
    const largo = dist(t[0].x, t[0].y, t[1].x, t[1].y) + dist(t[1].x, t[1].y, t[2].x, t[2].y) + dist(t[2].x, t[2].y, t[3].x, t[3].y);
    if (largo > 1e-9) tramos.push(t);
  }
  if (!tramos.length) return [];
  const nodos = tramos.map(([b0, b1], i) => {
    const anterior = tramos[i - 1];
    return nodo(b0.x, b0.y, anterior ? anterior[2].x : b0.x, anterior ? anterior[2].y : b0.y, b1.x, b1.y);
  });
  const ultimo = tramos[tramos.length - 1];
  if (cerrado) {
    nodos[0].ex = ultimo[2].x;
    nodos[0].ey = ultimo[2].y;
  } else {
    nodos.push(nodo(ultimo[3].x, ultimo[3].y, ultimo[2].x, ultimo[2].y));
  }
  return nodos;
}

// Recalcula los nodos de una B-curva a partir de sus puntos de control
export function regenerar(t) {
  if (t.control) t.nodos = bsplineANodos(t.control, t.cerrado);
  return t;
}

// ---------- Muestreo ----------
function bezier(a, b, u) {
  const v = 1 - u, k0 = v * v * v, k1 = 3 * v * v * u, k2 = 3 * v * u * u, k3 = u * u * u;
  return [k0 * a.x + k1 * a.sx + k2 * b.ex + k3 * b.x, k0 * a.y + k1 * a.sy + k2 * b.ey + k3 * b.y];
}

// Tramos del trazo como pares de nodos [a, b], incluido el de cierre
export function tramosDe(t) {
  const n = t.nodos ?? [];
  const pares = [];
  for (let i = 1; i < n.length; i++) pares.push([n[i - 1], n[i]]);
  if (t.cerrado && n.length > 2) pares.push([n[n.length - 1], n[0]]);
  return pares;
}

// Trazo → polilínea [[x, y], ...] (sin repetir el primer punto si es cerrado), ~1 punto por `pasoMm`
export function muestrear(t, pasoMm = 1) {
  const n = t.nodos ?? [];
  if (!n.length) return [];
  const pts = [[n[0].x, n[0].y]];
  for (const [a, b] of tramosDe(t)) {
    if (sinSalida(a) && sinEntrada(b)) { pts.push([b.x, b.y]); continue; }
    const largo = dist(a.x, a.y, a.sx, a.sy) + dist(a.sx, a.sy, b.ex, b.ey) + dist(b.ex, b.ey, b.x, b.y);
    const pasos = Math.min(64, Math.max(4, Math.ceil(largo / pasoMm)));
    for (let i = 1; i <= pasos; i++) pts.push(bezier(a, b, i / pasos));
  }
  if (t.cerrado && n.length > 2) pts.pop();
  return pts;
}

// Punto del trazo más cercano a p: { tramo, u, punto, dist } (u = parámetro dentro del tramo)
export function puntoMasCercano(t, [px, py]) {
  let mejor = null;
  tramosDe(t).forEach(([a, b], i) => {
    for (let k = 0; k <= 48; k++) {
      const u = k / 48, q = bezier(a, b, u), d = dist(px, py, q[0], q[1]);
      if (!mejor || d < mejor.dist) mejor = { tramo: i, u, punto: q, dist: d };
    }
  });
  return mejor;
}

// Inserta un nodo en el tramo `i` del trazo (curva Bézier) sin cambiar su forma (de Casteljau)
export function partirTramo(t, i, u) {
  const n = t.nodos, a = n[i], b = n[(i + 1) % n.length];
  const L = (p, q) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
  let nuevo;
  if (sinSalida(a) && sinEntrada(b)) {
    const [x, y] = L([a.x, a.y], [b.x, b.y]);
    nuevo = nodo(x, y);
  } else {
    const p0 = [a.x, a.y], p1 = [a.sx, a.sy], p2 = [b.ex, b.ey], p3 = [b.x, b.y];
    const q0 = L(p0, p1), q1 = L(p1, p2), q2 = L(p2, p3), r0 = L(q0, q1), r1 = L(q1, q2), s = L(r0, r1);
    [a.sx, a.sy] = q0;
    [b.ex, b.ey] = q2;
    nuevo = nodo(s[0], s[1], r0[0], r0[1], r1[0], r1[1]);
  }
  n.splice(i + 1, 0, nuevo);
  return i + 1;
}

// En una B-curva, dónde insertar un punto de control nuevo: entre los dos puntos de control
// consecutivos cuyo segmento queda más cerca del punto
export function indiceControlCercano(t, puntoNuevo) {
  const c = t.control, n = c.length;
  let mejor = 0, mejorD = Infinity;
  const ultimo = t.cerrado ? n : n - 1;
  for (let i = 0; i < ultimo; i++) {
    const a = c[i], b = c[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((puntoNuevo[0] - a.x) * dx + (puntoNuevo[1] - a.y) * dy) / l2)) : 0;
    const d = dist(puntoNuevo[0], puntoNuevo[1], a.x + dx * u, a.y + dy * u);
    if (d < mejorD) { mejorD = d; mejor = i + 1; }
  }
  return mejor;
}

// ---------- Figuras ----------
// Dos esquinas opuestas (mm) → nodos de la figura. `radio` redondea el rectángulo; `lados`, el polígono.
export function figura(forma, [x0, y0], [x1, y1], { radio = 0, lados = 6 } = {}) {
  if (forma === 'linea') return { nodos: [nodo(x0, y0), nodo(x1, y1)], cerrado: false };
  const xa = Math.min(x0, x1), xb = Math.max(x0, x1), ya = Math.min(y0, y1), yb = Math.max(y0, y1);
  const cx = (xa + xb) / 2, cy = (ya + yb) / 2, rx = (xb - xa) / 2, ry = (yb - ya) / 2;

  if (forma === 'rect') {
    const r = Math.max(0, Math.min(radio, rx, ry));
    if (r < 0.01) return { cerrado: true, nodos: [nodo(xa, ya), nodo(xb, ya), nodo(xb, yb), nodo(xa, yb)] };
    const k = r * K_CIRCULO;
    return { cerrado: true, nodos: [
      nodo(xa + r, ya, xa + r - k, ya),                 nodo(xb - r, ya, xb - r, ya, xb - r + k, ya),
      nodo(xb, ya + r, xb, ya + r - k),                 nodo(xb, yb - r, xb, yb - r, xb, yb - r + k),
      nodo(xb - r, yb, xb - r + k, yb),                 nodo(xa + r, yb, xa + r, yb, xa + r - k, yb),
      nodo(xa, yb - r, xa, yb - r + k),                 nodo(xa, ya + r, xa, ya + r, xa, ya + r - k),
    ] };
  }

  if (forma === 'circulo') {
    const kx = rx * K_CIRCULO, ky = ry * K_CIRCULO;
    return { cerrado: true, nodos: [
      nodo(cx + rx, cy, cx + rx, cy - ky, cx + rx, cy + ky),
      nodo(cx, cy + ry, cx + kx, cy + ry, cx - kx, cy + ry),
      nodo(cx - rx, cy, cx - rx, cy + ky, cx - rx, cy - ky),
      nodo(cx, cy - ry, cx - kx, cy - ry, cx + kx, cy - ry),
    ] };
  }

  // Polígono regular con un vértice arriba
  const n = Math.max(3, Math.min(24, Math.round(lados)));
  const nodos = [];
  for (let i = 0; i < n; i++) {
    const ang = Math.PI / 2 + 2 * Math.PI * i / n;
    nodos.push(nodo(cx + rx * Math.cos(ang), cy + ry * Math.sin(ang)));
  }
  return { cerrado: true, nodos };
}

// ---------- Transformaciones ----------
// Aplica f([x, y]) → [x, y] a todos los puntos del trazo (nodos, tiradores y puntos de control)
export function transformarTrazo(t, f) {
  if (t.control) {
    for (const c of t.control) [c.x, c.y] = f([c.x, c.y]);
    return regenerar(t);
  }
  for (const n of t.nodos) {
    [n.x, n.y] = f([n.x, n.y]);
    [n.ex, n.ey] = f([n.ex, n.ey]);
    [n.sx, n.sy] = f([n.sx, n.sy]);
  }
  return t;
}

// Caja { x0, y0, x1, y1 } de los trazos (por sus curvas muestreadas)
export function cajaDeTrazos(trazos) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of trazos) for (const [x, y] of muestrear(t, 2)) {
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

// Mueve el tirador de un nodo; si el nodo es suave, el tirador opuesto queda alineado (simétrico en dirección)
export function moverTirador(n, lado, [x, y], simetrico = true) {
  const [k, o] = lado === 's' ? ['s', 'e'] : ['e', 's'];
  n[`${k}x`] = x; n[`${k}y`] = y;
  if (!simetrico) return;
  const largoOpuesto = dist(n.x, n.y, n[`${o}x`], n[`${o}y`]);
  const d = dist(n.x, n.y, x, y);
  if (d < 1e-9 || largoOpuesto < 1e-9) return;
  n[`${o}x`] = n.x - (x - n.x) / d * largoOpuesto;
  n[`${o}y`] = n.y - (y - n.y) / d * largoOpuesto;
}

// Nodo en esquina (sin tiradores) ↔ suave (tiradores en la dirección de los vecinos)
export function alternarEsquina(t, i) {
  const n = t.nodos, p = n[i];
  if (!sinEntrada(p) || !sinSalida(p)) {
    p.ex = p.sx = p.x; p.ey = p.sy = p.y;
    return;
  }
  const ant = n[i - 1] ?? (t.cerrado ? n[n.length - 1] : null);
  const sig = n[i + 1] ?? (t.cerrado ? n[0] : null);
  const a = ant ?? p, b = sig ?? p;
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  if (d < 1e-9) return;
  const ux = dx / d, uy = dy / d;
  const le = ant ? dist(p.x, p.y, ant.x, ant.y) / 3 : 0, ls = sig ? dist(p.x, p.y, sig.x, sig.y) / 3 : 0;
  p.ex = p.x - ux * le; p.ey = p.y - uy * le;
  p.sx = p.x + ux * ls; p.sy = p.y + uy * ls;
}

// ---------- Curvas del SVG → nodos editables ----------
// Tramos Bézier [p0, c1, c2, p1] (los de segmentosDe() en geometria.js) → nodos del dibujo,
// pasando cada punto por f([x, y]) (de unidades del SVG a mm del cartel). Se conservan los nodos
// del archivo: el trazo queda idéntico y con los mismos puntos que en el programa de diseño.
export function segmentosANodos(segmentos, cerrado, f = p => p) {
  if (!segmentos?.length) return [];
  const casiIgual = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  const [x0, y0] = f(segmentos[0][0]);
  const nodos = [nodo(x0, y0)];
  for (const [p0, c1, c2, p1] of segmentos) {
    const anterior = nodos[nodos.length - 1];
    // Un tramo que no empieza donde terminó el anterior (no debería pasar en un subpath) se une con una recta
    const [ax, ay] = f(p0);
    if (Math.abs(ax - anterior.x) > 1e-6 || Math.abs(ay - anterior.y) > 1e-6) nodos.push(nodo(ax, ay));
    const a = nodos[nodos.length - 1];
    if (!casiIgual(c1, p0)) [a.sx, a.sy] = f(c1);
    const [bx, by] = f(p1);
    const b = nodo(bx, by);
    if (!casiIgual(c2, p1)) [b.ex, b.ey] = f(c2);
    nodos.push(b);
  }
  // Cerrado con Z: el último nodo coincide con el primero; se fusionan (el primero hereda su tirador de entrada).
  // Si no coinciden, el tramo de cierre queda recto.
  const primero = nodos[0], ultimo = nodos[nodos.length - 1];
  if (cerrado && nodos.length > 2 && Math.hypot(ultimo.x - primero.x, ultimo.y - primero.y) < 1e-3) {
    primero.ex = ultimo.ex; primero.ey = ultimo.ey;
    nodos.pop();
  }
  return nodos;
}

// ---------- Más nodos ----------
// Agrega nodos en los tramos curvos para que quede uno cada ~`pasoMm` mm, sin cambiar la forma
// (cada tramo se parte con de Casteljau en partes iguales de su parámetro). Los tramos rectos
// quedan sólo con sus extremos. Las B-curvas no se tocan: sus puntos de control son otra cosa.
export function subdividir(t, pasoMm) {
  if (t.control || !(pasoMm > 0) || !t.nodos?.length) return t;
  const n = t.nodos;
  const tramos = t.cerrado && n.length > 2 ? n.length : n.length - 1;
  // De atrás hacia adelante, así los índices de los tramos que faltan no se corren
  for (let i = tramos - 1; i >= 0; i--) {
    const a = n[i], b = n[(i + 1) % n.length];
    if (sinSalida(a) && sinEntrada(b)) continue;
    let largo = 0, ant = [a.x, a.y];
    for (let k = 1; k <= 24; k++) {
      const q = bezier(a, b, k / 24);
      largo += dist(ant[0], ant[1], q[0], q[1]);
      ant = q;
    }
    const partes = Math.round(largo / pasoMm);
    // Se parte en 1/partes, después el resto en 1/(partes-1), etc.: quedan partes iguales
    let idx = i;
    for (let j = partes; j >= 2; j--) idx = partirTramo(t, idx, 1 / j);
  }
  return t;
}

// ---------- Polilínea → nodos editables ----------
// Para pasar al dibujo recorridos que sólo existen como polilínea (las letras del texto, ya unidas o
// reducidas a su eje). Se simplifica con `tolerancia` mm y cada punto queda como nodo con tiradores
// que siguen la curva (Catmull-Rom); donde la dirección gira más de `anguloEsquina`° queda una esquina.
// Los extremos de un trazo abierto también quedan en punta.
export function polilineaANodos(puntos, cerrado, { tolerancia = 0.25, anguloEsquina = 40 } = {}) {
  let pts = simplificar(cerrado ? [...puntos, puntos[0]] : puntos, tolerancia);
  if (cerrado) pts = pts.slice(0, -1);
  const n = pts.length;
  if (n < 2) return [];
  const cos = Math.cos(anguloEsquina * Math.PI / 180);
  return pts.map((p, i) => {
    const a = cerrado ? pts[(i - 1 + n) % n] : pts[i - 1];
    const b = cerrado ? pts[(i + 1) % n] : pts[i + 1];
    if (!a || !b) return nodo(p[0], p[1]);
    const la = dist(a[0], a[1], p[0], p[1]), lb = dist(p[0], p[1], b[0], b[1]);
    if (la < 1e-9 || lb < 1e-9) return nodo(p[0], p[1]);
    const giro = ((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])) / (la * lb);
    if (giro < cos) return nodo(p[0], p[1]);
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
    return nodo(p[0], p[1], p[0] - dx / d * la / 3, p[1] - dy / d * la / 3, p[0] + dx / d * lb / 3, p[1] + dy / d * lb / 3);
  });
}

// Ramer-Douglas-Peucker sobre [[x, y], ...]
function simplificar(puntos, tol) {
  if (puntos.length < 3) return puntos;
  const marca = new Uint8Array(puntos.length);
  marca[0] = marca[puntos.length - 1] = 1;
  const pila = [[0, puntos.length - 1]];
  while (pila.length) {
    const [i0, i1] = pila.pop();
    const [ax, ay] = puntos[i0], [bx, by] = puntos[i1];
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy);
    let maxD = -1, idx = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const [px, py] = puntos[i];
      const d = l ? Math.abs(dy * px - dx * py + bx * ay - by * ax) / l : Math.hypot(px - ax, py - ay);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol) { marca[idx] = 1; pila.push([i0, idx], [idx, i1]); }
  }
  return puntos.filter((_, i) => marca[i]);
}
