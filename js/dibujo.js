// Editor 2D de la sección Dibujo: el recorrido del neón dibujado a mano, en mm reales,
// sobre una imagen para calcar. Es la vista desde arriba del cartel, con las mismas coordenadas
// que el modelo (y hacia arriba), así que los trazos se suman al texto o SVG del Diseño sin escalar.
// El editor trabaja sobre su propia copia de los trazos y avisa con alCambiar() al terminar cada edición.
import {
  nodo, regenerar, tramosDe, muestrear, puntoMasCercano, partirTramo, indiceControlCercano, figura,
  transformarTrazo, cajaDeTrazos, moverTirador, alternarEsquina, subdividir,
} from './curvas.js';

const TOQUE = 8;            // px de tolerancia para tocar puntos y trazos
const DOBLE_CLIC_MS = 350;
const FIGURAS = ['linea', 'rect', 'circulo', 'poligono'];

// Atajo de teclado → herramienta
export const ATAJOS = { a: 'objeto', f: 'forma', b: 'bspline', p: 'pluma', l: 'linea', r: 'rect', c: 'circulo', g: 'poligono', m: 'medir', i: 'imagen', h: 'mano' };

const NOMBRES = { bspline: 'B-curva', curva: 'Curva', linea: 'Línea', rect: 'Rectángulo', circulo: 'Círculo', poligono: 'Polígono', svg: 'Trazo del SVG' };

export const AYUDAS = {
  objeto: 'Click elige un trazo (Mayús suma) · arrastrar lo mueve · esquinas: tamaño · círculo: girar (Mayús: de a 15°) · arrastrar en vacío: marco · flechas: 1 mm (Mayús: 10 mm)',
  forma: 'Arrastrá nodos y tiradores · doble click en un nodo lo quita y en la línea agrega uno · V+click (o Alt+click): punto fijo o esquina',
  bspline: 'Click pone puntos de control: la curva pasa suave entre ellos · V+click (o Alt+click): punto fijo, con esquina · doble click o Enter termina · click en el primer punto cierra · Esc cancela',
  pluma: 'Click pone un nodo · arrastrar al ponerlo sale curvo · doble click o Enter termina · click en el primer nodo cierra · Esc cancela',
  linea: 'Arrastrá para dibujar · Mayús: de a 15°',
  rect: 'Arrastrá para dibujar · Mayús: cuadrado',
  circulo: 'Arrastrá para dibujar · Mayús: círculo perfecto',
  poligono: 'Arrastrá para dibujar · Mayús: regular',
  medir: 'Arrastrá de un punto a otro · la medida queda en pantalla y sirve para llevar la imagen a tamaño real',
  imagen: 'Arrastrá la imagen para moverla · las esquinas la escalan',
  mano: 'Arrastrá para mover la vista · la rueda acerca y aleja',
};

const C = {
  fondo: '#0e0f14', grilla: 'rgba(255,255,255,0.045)', grillaFuerte: 'rgba(255,255,255,0.1)', ejes: 'rgba(255,255,255,0.2)',
  piso: 'rgba(232,233,240,0.08)', bordePiso: 'rgba(232,233,240,0.25)', neonModelo: 'rgba(255,63,164,0.4)',
  trazo: '#ff3fa4', seleccion: '#34d6ff', nodo: '#ffffff', fijo: '#ffb84d', medida: '#3ee67a', texto: '#e8e9f0',
};

const clonar = v => JSON.parse(JSON.stringify(v));
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
let contadorId = 0;
const nuevoId = () => `t${Date.now().toString(36)}${(contadorId++).toString(36)}`;
const mmTexto = v => `${v.toLocaleString('es-AR', { maximumFractionDigits: 1 })} mm`;

// Ángulo redondeado a múltiplos de 15° (con Mayús)
function aQuince(a, b) {
  const ang = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 12)) * (Math.PI / 12);
  const d = dist(a, b);
  return [a[0] + Math.cos(ang) * d, a[1] + Math.sin(ang) * d];
}

export class EditorDibujo {
  /**
   * @param canvas      <canvas> que ocupa el visor
   * @param alCambiar   (trazos) → se llama con una copia al terminar cada edición (para el estado y el historial)
   * @param alActualizar () → algo que muestra el panel cambió (herramienta, selección, medida, imagen)
   * @param alAdoptar   () → las letras del texto (provisorias) pasaron a ser trazos del dibujo
   */
  constructor(canvas, { alCambiar, alActualizar, alAdoptar }) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.alCambiar = alCambiar;
    this.alActualizar = alActualizar;
    this.alAdoptar = alAdoptar;
    this.trazos = [];
    // Las letras del texto del Diseño, como trazos que se ven y se pueden tocar pero todavía no son
    // del dibujo: al tocarlas se adoptan (pasan al dibujo y el texto del Diseño se vacía)
    this.provisorios = [];
    this.seleccion = new Set();
    this.nodoElegido = null;    // { id, tipo: 'nodo'|'control', i } en la herramienta Forma
    this.herramienta = 'bspline';
    this.enCurso = null;        // trazo que se está dibujando (B-curva o Pluma)
    this.arrastre = null;
    this.puntero = null;
    this.medida = null;         // { a, b } en mm
    this.imagen = null;         // { el, nombre, cx, cy, w, h, opacidad, fija, oculta }
    this.modelo = null;         // el modelo actual, de fondo
    this.vista = { cx: 0, cy: 0, s: 1 };   // centro (mm) y escala (px por mm)
    this.encuadrado = false;
    this.activo = false;
    this.teclaV = false;
    this.espacio = false;
    this.opciones = { radio: 0, lados: 6 };
    this.ultimoClic = null;
    this.W = 1; this.H = 1;

    new ResizeObserver(() => this.redimensionar()).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', e => this.abajo(e));
    canvas.addEventListener('pointermove', e => this.movimiento(e));
    canvas.addEventListener('pointerup', e => this.arriba(e));
    canvas.addEventListener('pointercancel', () => { this.arrastre = null; this.pintar(); });
    canvas.addEventListener('pointerleave', () => { if (!this.arrastre) { this.puntero = null; this.pintar(); } });
    canvas.addEventListener('wheel', e => this.rueda(e), { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---------- Coordenadas ----------
  aPantalla(x, y) {
    const { cx, cy, s } = this.vista;
    return [this.W / 2 + (x - cx) * s, this.H / 2 - (y - cy) * s];
  }
  aMundo(px, py) {
    const { cx, cy, s } = this.vista;
    return [cx + (px - this.W / 2) / s, cy - (py - this.H / 2) / s];
  }
  delEvento(e) {
    const r = this.cv.getBoundingClientRect();
    return this.aMundo(e.clientX - r.left, e.clientY - r.top);
  }
  get tol() { return TOQUE / this.vista.s; }
  cerca(a, b) { return dist(a, b) <= this.tol; }

  // ---------- Ciclo de vida ----------
  activar(si) {
    if (!si) { this.terminar(); this.arrastre = null; this.teclaV = this.espacio = false; }
    this.activo = si;
    this.cv.hidden = !si;
    if (si) { this.redimensionar(); this.ponerCursor(); }
  }

  redimensionar() {
    const r = this.cv.parentElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = window.devicePixelRatio || 1;
    this.W = r.width; this.H = r.height;
    this.cv.width = Math.round(r.width * dpr);
    this.cv.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.activo && !this.encuadrado) this.encuadrar();
    this.dibujar();
  }

  // Ajusta la vista para que se vea todo: trazos, modelo e imagen
  encuadrar() {
    const cajas = [];
    const t = cajaDeTrazos(this.trazos.filter(x => !x.oculto));
    if (t) cajas.push(t);
    if (this.modelo?.formasPiso?.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const f of this.modelo.formasPiso) for (const [x, y] of f.exterior) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      cajas.push({ x0, y0, x1, y1 });
    }
    const im = this.imagen;
    if (im && !im.oculta) cajas.push({ x0: im.cx - im.w / 2, x1: im.cx + im.w / 2, y0: im.cy - im.h / 2, y1: im.cy + im.h / 2 });
    let c = cajas.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }),
      { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    if (!isFinite(c.x0)) c = { x0: -200, y0: -150, x1: 200, y1: 150 };
    const w = Math.max(c.x1 - c.x0, 20), h = Math.max(c.y1 - c.y0, 20);
    this.vista = { cx: (c.x0 + c.x1) / 2, cy: (c.y0 + c.y1) / 2, s: Math.min(this.W / (w * 1.2), this.H / (h * 1.2)) };
    this.encuadrado = this.W > 1;
    this.pintar();
  }

  ponerProvisorios(lista) {
    this.provisorios = lista ?? [];
    this.pintar();
  }

  esProvisorio(t) { return this.provisorios.includes(t); }

  // Las letras provisorias pasan a ser trazos del dibujo (debajo de lo ya dibujado). Es un paso del historial.
  adoptar() {
    if (!this.provisorios.length) return false;
    this.trazos.unshift(...this.provisorios);
    this.provisorios = [];
    this.alAdoptar?.();
    this.confirmar();
    return true;
  }

  ponerModelo(modelo) {
    this.modelo = modelo;
    this.pintar();
  }

  // Trazos desde el estado (al empezar, al deshacer o rehacer): se descarta lo que estaba a medias
  ponerTrazos(lista) {
    this.trazos = clonar(lista ?? []);
    this.enCurso = null;
    this.arrastre = null;
    const ids = new Set(this.trazos.map(t => t.id));
    this.seleccion = new Set([...this.seleccion].filter(id => ids.has(id)));
    if (this.nodoElegido && !ids.has(this.nodoElegido.id)) this.nodoElegido = null;
    this.actualizar();
    this.pintar();
  }

  confirmar() {
    this.alCambiar(clonar(this.trazos.filter(t => t !== this.enCurso)));
    this.actualizar();
    this.pintar();
  }
  actualizar() { this.alActualizar?.(); }

  ponerHerramienta(h) {
    if (h === this.herramienta) return;
    this.terminar();
    this.herramienta = h;
    this.arrastre = null;
    this.nodoElegido = null;
    this.ponerCursor();
    this.actualizar();
    this.pintar();
  }

  ponerCursor() {
    const h = this.herramienta;
    this.cv.style.cursor = this.espacio || h === 'mano' ? 'grab'
      : ['bspline', 'pluma', 'medir', ...FIGURAS].includes(h) ? 'crosshair'
      : h === 'imagen' ? 'move' : 'default';
  }

  nombreNuevo(tipo) {
    const base = NOMBRES[tipo] ?? 'Trazo';
    const usados = new Set(this.trazos.map(t => t.nombre));
    let n = this.trazos.filter(t => t.tipo === tipo).length + 1;
    while (usados.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  }

  // Trazo nuevo ya armado (desde una figura o desde el SVG)
  static crear(tipo, nombre, datos) {
    return { id: nuevoId(), tipo, nombre, ...datos };
  }

  agregar(trazos) {
    this.trazos.push(...trazos);
    this.seleccion = new Set(trazos.map(t => t.id));
    this.confirmar();
  }

  // ---------- Dibujo en curso ----------
  terminar() {
    const t = this.enCurso;
    if (!t) return;
    this.enCurso = null;
    const valido = t.control ? t.control.length >= 2 : t.nodos.length >= 2;
    if (!valido) {
      this.trazos = this.trazos.filter(x => x !== t);
      this.pintar();
      return;
    }
    if (t.control && t.cerrado && t.control.length < 3) { t.cerrado = false; regenerar(t); }
    this.seleccion = new Set([t.id]);
    this.confirmar();
  }

  cancelar() {
    if (!this.enCurso) return false;
    this.trazos = this.trazos.filter(x => x !== this.enCurso);
    this.enCurso = null;
    this.arrastre = null;
    this.pintar();
    return true;
  }

  // ---------- Mouse ----------
  abajo(e) {
    if (!this.activo) return;
    this.cv.setPointerCapture(e.pointerId);
    const p = this.delEvento(e);
    this.puntero = p;
    if (e.button === 1 || e.button === 2 || this.espacio || this.herramienta === 'mano') {
      this.arrastre = { tipo: 'vista', x: e.clientX, y: e.clientY, cx: this.vista.cx, cy: this.vista.cy };
      this.cv.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;

    // Doble click propio: el `detail` de los pointer events no es confiable en todos los navegadores
    const ahora = performance.now();
    const doble = this.ultimoClic && ahora - this.ultimoClic.t < DOBLE_CLIC_MS
      && Math.hypot(e.clientX - this.ultimoClic.x, e.clientY - this.ultimoClic.y) < 6;
    this.ultimoClic = doble ? null : { t: ahora, x: e.clientX, y: e.clientY };

    const fijo = this.teclaV || e.altKey;
    const h = this.herramienta;
    if (h === 'bspline') return this.clicBspline(p, doble, fijo);
    if (h === 'pluma') return this.clicPluma(p, doble);
    if (FIGURAS.includes(h)) { this.arrastre = { tipo: 'figura', a: p, b: p }; return; }
    if (h === 'medir') { this.medida = { a: p, b: p }; this.arrastre = { tipo: 'medir' }; this.actualizar(); return; }
    if (h === 'imagen') return this.clicImagen(p);
    if (h === 'forma') return this.clicForma(p, doble, fijo);
    return this.clicObjeto(p, e.shiftKey);
  }

  clicBspline(p, doble, fijo) {
    const t = this.enCurso;
    if (t && doble) return this.terminar();
    if (!t) {
      const nuevo = EditorDibujo.crear('bspline', this.nombreNuevo('bspline'),
        { control: [{ x: p[0], y: p[1], fijo: false }], nodos: [], cerrado: false });
      this.trazos.push(nuevo);
      this.enCurso = nuevo;
      this.seleccion = new Set([nuevo.id]);
      this.pintar();
      return;
    }
    const c0 = t.control[0];
    if (t.control.length >= 3 && this.cerca(p, [c0.x, c0.y])) {
      t.cerrado = true;
      regenerar(t);
      return this.terminar();
    }
    t.control.push({ x: p[0], y: p[1], fijo });
    regenerar(t);
    this.pintar();
  }

  clicPluma(p, doble) {
    let t = this.enCurso;
    if (t && doble) return this.terminar();
    if (!t) {
      t = EditorDibujo.crear('curva', this.nombreNuevo('curva'), { nodos: [nodo(p[0], p[1])], cerrado: false });
      this.trazos.push(t);
      this.enCurso = t;
      this.seleccion = new Set([t.id]);
      this.arrastre = { tipo: 'tirador-nuevo', t, i: 0 };
      return;
    }
    const n0 = t.nodos[0];
    if (t.nodos.length >= 2 && this.cerca(p, [n0.x, n0.y])) {
      t.cerrado = true;
      this.arrastre = { tipo: 'tirador-nuevo', t, i: 0, cerrar: true };
      return;
    }
    t.nodos.push(nodo(p[0], p[1]));
    this.arrastre = { tipo: 'tirador-nuevo', t, i: t.nodos.length - 1 };
    this.pintar();
  }

  clicImagen(p) {
    const im = this.imagen;
    if (!im || im.oculta || im.fija) return;
    const esquinas = this.esquinasImagen();
    const k = esquinas.findIndex(q => this.cerca(p, q));
    if (k >= 0) {
      this.arrastre = { tipo: 'imagen-escala', ancla: esquinas[(k + 2) % 4], esquina: esquinas[k], orig: { ...im } };
      return;
    }
    if (Math.abs(p[0] - im.cx) <= im.w / 2 && Math.abs(p[1] - im.cy) <= im.h / 2) {
      this.arrastre = { tipo: 'imagen-mover', p0: p, cx: im.cx, cy: im.cy };
    }
  }

  clicForma(p, doble, fijo) {
    const g = this.agarreForma(p);
    if (g) {
      const { t, i } = g;
      if (this.esProvisorio(t)) this.adoptar();   // una letra del texto: pasa al dibujo y se edita
      // Agarrar un nodo de otro trazo lo elige (y muestra sus tiradores)
      if (!this.seleccion.has(t.id)) { this.seleccion = new Set([t.id]); this.actualizar(); }
      this.nodoElegido = { id: t.id, tipo: g.tipo === 'tirador' ? 'nodo' : g.tipo, i };
      if (g.tipo === 'control') {
        if (doble) return this.quitarPunto(t, 'control', i);
        if (fijo) { t.control[i].fijo = !t.control[i].fijo; regenerar(t); return this.confirmar(); }
        this.arrastre = { tipo: 'control', t, i, movido: false };
      } else if (g.tipo === 'nodo') {
        if (doble) return this.quitarPunto(t, 'nodo', i);
        if (fijo) { alternarEsquina(t, i); return this.confirmar(); }
        this.arrastre = { tipo: 'nodo', t, i, movido: false };
      } else {
        this.arrastre = { tipo: 'tirador', t, i, lado: g.lado, movido: false };
      }
      this.pintar();
      return;
    }
    const t = this.trazoEn(p);
    if (t) {
      if (this.esProvisorio(t)) this.adoptar();
      if (doble && this.seleccion.has(t.id)) return this.insertarPunto(t, p);
      this.seleccion = new Set([t.id]);
      this.nodoElegido = null;
    } else {
      this.seleccion.clear();
      this.nodoElegido = null;
    }
    this.actualizar();
    this.pintar();
  }

  clicObjeto(p, sumar) {
    const caja = this.cajaSeleccion();
    const m = caja && this.manijaEn(caja, p);
    if (m) {
      this.arrastre = { ...m, caja, p0: p, orig: this.copiaSeleccion(), movido: false };
      return;
    }
    const t = this.trazoEn(p);
    if (t) {
      if (this.esProvisorio(t)) this.adoptar();
      if (sumar) {
        if (this.seleccion.has(t.id)) this.seleccion.delete(t.id); else this.seleccion.add(t.id);
      } else if (!this.seleccion.has(t.id)) {
        this.seleccion = new Set([t.id]);
      }
      this.arrastre = { tipo: 'mover', p0: p, orig: this.copiaSeleccion(), movido: false };
      this.actualizar();
      this.pintar();
      return;
    }
    if (!sumar) this.seleccion.clear();
    this.arrastre = { tipo: 'marco', a: p, b: p, sumar };
    this.actualizar();
    this.pintar();
  }

  movimiento(e) {
    if (!this.activo) return;
    let p = this.delEvento(e);
    this.puntero = p;
    const a = this.arrastre;
    if (!a) { this.pintar(); return; }

    switch (a.tipo) {
      case 'vista':
        this.vista.cx = a.cx - (e.clientX - a.x) / this.vista.s;
        this.vista.cy = a.cy + (e.clientY - a.y) / this.vista.s;
        break;
      case 'tirador-nuevo': {
        const n = a.t.nodos[a.i];
        n.sx = p[0]; n.sy = p[1];
        n.ex = 2 * n.x - p[0]; n.ey = 2 * n.y - p[1];
        break;
      }
      case 'figura':
        a.b = e.shiftKey ? this.proporcional(a.a, p) : p;
        break;
      case 'medir':
        this.medida.b = e.shiftKey ? aQuince(this.medida.a, p) : p;
        this.actualizar();
        break;
      case 'marco':
        a.b = p;
        break;
      case 'imagen-mover':
        this.imagen.cx = a.cx + p[0] - a.p0[0];
        this.imagen.cy = a.cy + p[1] - a.p0[1];
        break;
      case 'imagen-escala': {
        const d = [a.esquina[0] - a.ancla[0], a.esquina[1] - a.ancla[1]];
        const k = Math.max(0.02, ((p[0] - a.ancla[0]) * d[0] + (p[1] - a.ancla[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]));
        Object.assign(this.imagen, {
          w: a.orig.w * k, h: a.orig.h * k,
          cx: a.ancla[0] + d[0] * k / 2, cy: a.ancla[1] + d[1] * k / 2,
        });
        this.actualizar();
        break;
      }
      case 'control': {
        const c = a.t.control[a.i];
        c.x = p[0]; c.y = p[1];
        regenerar(a.t);
        a.movido = true;
        break;
      }
      case 'nodo': {
        const n = a.t.nodos[a.i], dx = p[0] - n.x, dy = p[1] - n.y;
        n.x += dx; n.y += dy; n.ex += dx; n.ey += dy; n.sx += dx; n.sy += dy;
        a.movido = true;
        break;
      }
      case 'tirador':
        moverTirador(a.t.nodos[a.i], a.lado, p, !e.altKey);
        a.movido = true;
        break;
      case 'mover': {
        const dx = p[0] - a.p0[0], dy = p[1] - a.p0[1];
        this.desdeOriginal(a.orig, ([x, y]) => [x + dx, y + dy]);
        a.movido = a.movido || Math.hypot(dx, dy) * this.vista.s > 2;
        break;
      }
      case 'escala': {
        const d = [a.esquina[0] - a.ancla[0], a.esquina[1] - a.ancla[1]];
        const k = Math.max(0.01, ((p[0] - a.ancla[0]) * d[0] + (p[1] - a.ancla[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1]));
        this.desdeOriginal(a.orig, ([x, y]) => [a.ancla[0] + (x - a.ancla[0]) * k, a.ancla[1] + (y - a.ancla[1]) * k]);
        a.movido = true;
        break;
      }
      case 'rotar': {
        const c = a.centro;
        let ang = Math.atan2(p[1] - c[1], p[0] - c[0]) - Math.atan2(a.p0[1] - c[1], a.p0[0] - c[0]);
        if (e.shiftKey) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
        const co = Math.cos(ang), si = Math.sin(ang);
        this.desdeOriginal(a.orig, ([x, y]) => [c[0] + (x - c[0]) * co - (y - c[1]) * si, c[1] + (x - c[0]) * si + (y - c[1]) * co]);
        a.angulo = ang;
        a.movido = true;
        break;
      }
    }
    this.pintar();
  }

  arriba(e) {
    const a = this.arrastre;
    if (!a) return;
    this.arrastre = null;
    if (this.cv.hasPointerCapture(e.pointerId)) this.cv.releasePointerCapture(e.pointerId);

    switch (a.tipo) {
      case 'vista':
        this.ponerCursor();
        break;
      case 'tirador-nuevo': {
        const n = a.t.nodos[a.i];
        if (Math.hypot(n.sx - n.x, n.sy - n.y) * this.vista.s < 3) { n.ex = n.sx = n.x; n.ey = n.sy = n.y; }
        if (a.cerrar) this.terminar();
        break;
      }
      case 'figura': {
        if (dist(a.a, a.b) * this.vista.s < 4) break;
        const h = this.herramienta;
        const t = EditorDibujo.crear(h, this.nombreNuevo(h), figura(h, a.a, a.b, this.opciones));
        this.agregar([t]);
        break;
      }
      case 'medir':
        if (dist(this.medida.a, this.medida.b) * this.vista.s < 3) this.medida = null;
        this.actualizar();
        break;
      case 'marco': {
        const x0 = Math.min(a.a[0], a.b[0]), x1 = Math.max(a.a[0], a.b[0]);
        const y0 = Math.min(a.a[1], a.b[1]), y1 = Math.max(a.a[1], a.b[1]);
        for (const t of this.tocables()) {
          const c = cajaDeTrazos([t]);
          if (c && c.x0 >= x0 && c.x1 <= x1 && c.y0 >= y0 && c.y1 <= y1) this.seleccion.add(t.id);
        }
        if (this.provisorios.some(t => this.seleccion.has(t.id))) this.adoptar();
        this.actualizar();
        break;
      }
      case 'control': case 'nodo': case 'tirador': case 'mover': case 'escala': case 'rotar':
        if (a.movido) this.confirmar();
        break;
    }
    this.pintar();
  }

  rueda(e) {
    if (!this.activo) return;
    e.preventDefault();
    const r = this.cv.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const antes = this.aMundo(px, py);
    const k = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
    this.vista.s = Math.min(200, Math.max(0.02, this.vista.s * k));
    const despues = this.aMundo(px, py);
    this.vista.cx += antes[0] - despues[0];
    this.vista.cy += antes[1] - despues[1];
    this.pintar();
  }

  proporcional(a, p) {
    if (this.herramienta === 'linea') return aQuince(a, p);
    const d = Math.max(Math.abs(p[0] - a[0]), Math.abs(p[1] - a[1]));
    return [a[0] + Math.sign(p[0] - a[0] || 1) * d, a[1] + Math.sign(p[1] - a[1] || 1) * d];
  }

  // ---------- Teclado ----------
  // Devuelve true si usó la tecla. Lo llama main.js sólo con la sección Dibujo abierta y sin foco en un campo.
  tecla(e) {
    if (e.type === 'keyup') {
      if (e.key === 'v' || e.key === 'V') this.teclaV = false;
      if (e.key === ' ') { this.espacio = false; this.ponerCursor(); }
      return false;
    }
    const k = e.key;
    if (e.ctrlKey || e.metaKey) {
      if (k.toLowerCase() === 'a') {
        this.seleccion = new Set(this.tocables().map(t => t.id));
        this.adoptar();
        if (!['objeto', 'forma'].includes(this.herramienta)) this.ponerHerramienta('objeto');
        this.actualizar(); this.pintar();
        return true;
      }
      return false;
    }
    if (k === 'v' || k === 'V') { this.teclaV = true; return true; }
    if (k === ' ') {
      if (!this.espacio) { this.espacio = true; this.ponerCursor(); }
      return true;
    }
    if (k === 'Escape') {
      if (!this.cancelar()) { this.seleccion.clear(); this.nodoElegido = null; this.medida = null; this.actualizar(); this.pintar(); }
      return true;
    }
    if (k === 'Enter') { this.terminar(); return true; }
    if (k === 'Delete' || k === 'Backspace') { this.borrar(); return true; }
    if (k.startsWith('Arrow') && this.seleccion.size && !this.enCurso) {
      const paso = e.shiftKey ? 10 : 1;
      const [dx, dy] = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, paso], ArrowDown: [0, -paso] }[k];
      for (const t of this.elegidos()) transformarTrazo(t, ([x, y]) => [x + dx, y + dy]);
      this.confirmar();
      return true;
    }
    const h = ATAJOS[k.toLowerCase()];
    if (h && !e.altKey) { this.ponerHerramienta(h); return true; }
    return false;
  }

  borrar() {
    const t = this.enCurso;
    if (t) {   // Retroceso mientras se dibuja: quita el último punto
      const lista = t.control ?? t.nodos;
      lista.pop();
      if (t.control) regenerar(t);
      if (!lista.length) this.cancelar();
      this.pintar();
      return;
    }
    if (this.herramienta === 'forma' && this.nodoElegido) {
      const ne = this.nodoElegido, tr = this.trazos.find(x => x.id === ne.id);
      if (tr) return this.quitarPunto(tr, ne.tipo, ne.i);
    }
    if (!this.seleccion.size) return;
    this.trazos = this.trazos.filter(x => !this.seleccion.has(x.id) || x.bloq);
    this.seleccion.clear();
    this.confirmar();
  }

  // ---------- Edición de puntos ----------
  quitarPunto(t, tipo, i) {
    const lista = tipo === 'control' ? t.control : t.nodos;
    if (lista.length <= 2) {
      this.trazos = this.trazos.filter(x => x !== t);
      this.seleccion.delete(t.id);
    } else {
      lista.splice(i, 1);
      if (t.cerrado && lista.length < 3) t.cerrado = false;
      if (t.control) regenerar(t);
    }
    this.nodoElegido = null;
    this.confirmar();
  }

  insertarPunto(t, p) {
    if (t.control) {
      const i = indiceControlCercano(t, p);
      t.control.splice(i, 0, { x: p[0], y: p[1], fijo: false });
      regenerar(t);
      this.nodoElegido = { id: t.id, tipo: 'control', i };
    } else {
      const c = puntoMasCercano(t, p);
      if (!c) return;
      const i = partirTramo(t, c.tramo, c.u);
      this.nodoElegido = { id: t.id, tipo: 'nodo', i };
    }
    this.confirmar();
  }

  // ---------- Selección ----------
  tocables() { return [...this.provisorios, ...this.trazos.filter(t => !t.oculto && !t.bloq && t !== this.enCurso)]; }
  elegidos() { return this.tocables().filter(t => this.seleccion.has(t.id)); }

  trazoEn(p) {
    const tol = this.tol;
    const lista = this.tocables();
    for (let k = lista.length - 1; k >= 0; k--) {
      const pts = muestrear(lista[k], Math.max(0.2, 2 / this.vista.s));
      if (lista[k].cerrado) pts.push(pts[0]);
      for (let i = 1; i < pts.length; i++) if (distanciaASegmento(p, pts[i - 1], pts[i]) <= tol) return lista[k];
      if (pts.length === 1 && dist(p, pts[0]) <= tol) return lista[k];
    }
    return null;
  }

  // Punto de control, nodo o tirador bajo el puntero (herramienta Forma). Los nodos y puntos de
  // control se agarran en cualquier trazo editable; los tiradores, sólo en los elegidos (que son
  // los únicos que los muestran). A igual distancia gana lo del trazo elegido.
  agarreForma(p) {
    let mejor = null;
    const probar = (d, g) => { if (d <= this.tol && (!mejor || d < mejor.d)) mejor = { ...g, d }; };
    for (const t of this.tocables()) {
      const elegido = this.seleccion.has(t.id), ventaja = elegido ? 0.02 : 0;
      if (t.control) {
        t.control.forEach((c, i) => probar(dist(p, [c.x, c.y]) - ventaja, { tipo: 'control', t, i }));
        continue;
      }
      t.nodos.forEach((n, i) => {
        probar(dist(p, [n.x, n.y]) - 0.01 - ventaja, { tipo: 'nodo', t, i });   // a igual distancia gana el nodo
        if (!elegido) return;
        if (n.ex !== n.x || n.ey !== n.y) probar(dist(p, [n.ex, n.ey]), { tipo: 'tirador', t, i, lado: 'e' });
        if (n.sx !== n.x || n.sy !== n.y) probar(dist(p, [n.sx, n.sy]), { tipo: 'tirador', t, i, lado: 's' });
      });
    }
    return mejor;
  }

  cajaSeleccion() {
    const lista = this.elegidos();
    return lista.length ? cajaDeTrazos(lista) : null;
  }

  // Manijas de la caja de selección: esquinas (escala) y círculo de arriba (girar)
  manijasDe(c) {
    const esquinas = [[c.x0, c.y0], [c.x1, c.y0], [c.x1, c.y1], [c.x0, c.y1]];
    const [px, py] = this.aPantalla((c.x0 + c.x1) / 2, c.y1);
    return { esquinas, giro: this.aMundo(px, py - 26), centro: [(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2] };
  }

  manijaEn(c, p) {
    const m = this.manijasDe(c);
    if (this.cerca(p, m.giro)) return { tipo: 'rotar', centro: m.centro };
    const k = m.esquinas.findIndex(q => this.cerca(p, q));
    if (k >= 0 && (c.x1 - c.x0) + (c.y1 - c.y0) > 1e-6) return { tipo: 'escala', esquina: m.esquinas[k], ancla: m.esquinas[(k + 2) % 4] };
    return null;
  }

  copiaSeleccion() {
    return new Map(this.elegidos().map(t => [t.id, clonar(t)]));
  }

  // Reemplaza cada trazo elegido por su original transformado (así no se acumulan errores al arrastrar)
  desdeOriginal(orig, f) {
    this.trazos = this.trazos.map(t => (orig.has(t.id) ? transformarTrazo(clonar(orig.get(t.id)), f) : t));
  }

  // ---------- Panel de objetos ----------
  elegir(id, sumar = false) {
    if (sumar) { if (this.seleccion.has(id)) this.seleccion.delete(id); else this.seleccion.add(id); }
    else this.seleccion = new Set([id]);
    if (!['objeto', 'forma'].includes(this.herramienta)) this.ponerHerramienta('objeto');
    this.actualizar();
    this.pintar();
  }
  alternar(id, campo) {
    const t = this.trazos.find(x => x.id === id);
    if (!t) return;
    t[campo] = !t[campo];
    if (t[campo]) this.seleccion.delete(id);
    this.confirmar();
  }
  quitar(id) {
    this.trazos = this.trazos.filter(x => x.id !== id);
    this.seleccion.delete(id);
    this.confirmar();
  }
  // Más nodos en los trazos elegidos (sin cambiar su forma). Devuelve cuántos nodos agregó.
  masNodos(pasoMm) {
    let agregados = 0;
    for (const t of this.elegidos()) {
      if (t.control) continue;
      const antes = t.nodos.length;
      subdividir(t, pasoMm);
      agregados += t.nodos.length - antes;
    }
    this.nodoElegido = null;
    if (agregados) this.confirmar();
    return agregados;
  }

  quitarTodos() {
    this.trazos = [];
    this.enCurso = null;
    this.seleccion.clear();
    this.confirmar();
  }

  // ---------- Imagen para calcar ----------
  async cargarImagen(archivo) {
    const src = await new Promise((ok, mal) => {
      const lector = new FileReader();
      lector.onload = () => ok(lector.result);
      lector.onerror = () => mal(new Error('No se pudo leer la imagen'));
      lector.readAsDataURL(archivo);
    });
    const el = await new Promise((ok, mal) => {
      const img = new Image();
      img.onload = () => ok(img);
      img.onerror = () => mal(new Error('Ese archivo no es una imagen que el navegador pueda abrir'));
      img.src = src;
    });
    const prop = (el.naturalHeight || 1) / (el.naturalWidth || 1);
    // Entra con el ancho del cartel actual (o 300 mm), centrada en la vista; después se lleva a tamaño real
    const w = this.modelo?.ancho > 0 && isFinite(this.modelo.ancho) ? this.modelo.ancho : 300;
    this.imagen = { el, nombre: archivo.name, cx: this.vista.cx, cy: this.vista.cy, w, h: w * prop, opacidad: 0.5, fija: false, oculta: false };
    this.encuadrar();
    this.actualizar();
  }

  cambiarImagen(parcial) {
    if (!this.imagen) return;
    Object.assign(this.imagen, parcial);
    this.actualizar();
    this.pintar();
  }

  // Cambia el ancho de la imagen (mm) manteniendo la proporción y el centro
  anchoImagen(mm) {
    const im = this.imagen;
    if (!im || !(mm > 0)) return;
    const k = mm / im.w;
    im.w *= k; im.h *= k;
    this.actualizar();
    this.pintar();
  }

  // La última medida tiene que medir `real` mm: la imagen se escala alrededor del inicio de la medida
  calibrar(real) {
    const im = this.imagen, m = this.medida;
    if (!im || !m || !(real > 0)) return false;
    const k = real / dist(m.a, m.b);
    if (!isFinite(k) || k <= 0) return false;
    const [ax, ay] = m.a;
    Object.assign(im, { cx: ax + (im.cx - ax) * k, cy: ay + (im.cy - ay) * k, w: im.w * k, h: im.h * k });
    m.b = [ax + (m.b[0] - ax) * k, ay + (m.b[1] - ay) * k];
    this.actualizar();
    this.pintar();
    return true;
  }

  quitarImagen() {
    this.imagen = null;
    if (this.herramienta === 'imagen') this.ponerHerramienta('objeto');
    this.actualizar();
    this.pintar();
  }

  esquinasImagen() {
    const { cx, cy, w, h } = this.imagen;
    return [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
  }

  get largoMedida() { return this.medida ? dist(this.medida.a, this.medida.b) : 0; }

  // ---------- Pintado ----------
  pintar() {
    if (!this.activo || this.cuadroPendiente) return;
    this.cuadroPendiente = true;
    requestAnimationFrame(() => { this.cuadroPendiente = false; this.dibujar(); });
  }

  dibujar() {
    if (!this.activo) return;
    const g = this.ctx;
    g.save();
    g.fillStyle = C.fondo;
    g.fillRect(0, 0, this.W, this.H);
    this.dibujarGrilla();
    this.dibujarImagen();
    this.dibujarModelo();

    const h = this.herramienta;
    for (const t of [...this.provisorios, ...this.trazos]) {
      if (t.oculto) continue;
      const elegido = this.seleccion.has(t.id);
      g.globalAlpha = t.bloq ? 0.45 : 1;
      g.strokeStyle = elegido ? C.seleccion : C.trazo;
      g.lineWidth = elegido ? 2.5 : 2;
      g.lineJoin = g.lineCap = 'round';
      this.ruta(t);
      g.stroke();
    }
    g.globalAlpha = 1;

    this.dibujarEnCurso();
    if (h === 'forma') {
      // Los nodos de todos los trazos editables; los elegidos, encima y con sus tiradores
      for (const t of this.tocables()) if (!this.seleccion.has(t.id)) this.dibujarPuntos(t, false);
      for (const t of this.elegidos()) this.dibujarPuntos(t);
    }
    if (this.enCurso) this.dibujarPuntos(this.enCurso);
    if (h === 'objeto') this.dibujarCajaSeleccion();
    if (h === 'imagen' && this.imagen && !this.imagen.oculta && !this.imagen.fija) this.dibujarManijasImagen();

    const a = this.arrastre;
    if (a?.tipo === 'figura') {
      const t = figura(h, a.a, a.b, this.opciones);
      g.strokeStyle = C.seleccion; g.lineWidth = 2; g.setLineDash([6, 4]);
      this.ruta(t);
      g.stroke();
      g.setLineDash([]);
      const [px, py] = this.aPantalla(...a.b);
      this.etiqueta(`${mmTexto(Math.abs(a.b[0] - a.a[0]))} × ${mmTexto(Math.abs(a.b[1] - a.a[1]))}`, px + 12, py + 18);
    }
    if (a?.tipo === 'marco') {
      const [x0, y0] = this.aPantalla(...a.a), [x1, y1] = this.aPantalla(...a.b);
      g.strokeStyle = C.seleccion; g.lineWidth = 1; g.setLineDash([4, 3]);
      g.fillStyle = 'rgba(52,214,255,0.08)';
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      g.setLineDash([]);
    }
    if (a?.tipo === 'rotar') {
      const [px, py] = this.aPantalla(...this.puntero);
      this.etiqueta(`${Math.round(a.angulo * 180 / Math.PI)}°`, px + 14, py + 18);
    }
    this.dibujarMedida();
    if (this.puntero) {
      const [x, y] = this.puntero;
      g.font = '12px system-ui, sans-serif';
      g.fillStyle = 'rgba(144,150,171,0.9)';
      g.textAlign = 'right';
      g.fillText(`X ${x.toFixed(1)} · Y ${y.toFixed(1)} mm`, this.W - 14, this.H - 16);
    }
    g.restore();
  }

  dibujarGrilla() {
    const g = this.ctx, s = this.vista.s;
    const pasos = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    const menor = pasos.find(p => p * s >= 12) ?? 1000;
    const mayor = menor * (String(menor)[0] === '2' ? 5 : 10);
    const [x0, y1] = this.aMundo(0, 0), [x1, y0] = this.aMundo(this.W, this.H);
    const lineas = (paso, color) => {
      g.strokeStyle = color; g.lineWidth = 1;
      g.beginPath();
      for (let x = Math.ceil(x0 / paso) * paso; x <= x1; x += paso) {
        const px = Math.round(this.aPantalla(x, 0)[0]) + 0.5;
        g.moveTo(px, 0); g.lineTo(px, this.H);
      }
      for (let y = Math.ceil(y0 / paso) * paso; y <= y1; y += paso) {
        const py = Math.round(this.aPantalla(0, y)[1]) + 0.5;
        g.moveTo(0, py); g.lineTo(this.W, py);
      }
      g.stroke();
    };
    lineas(menor, C.grilla);
    lineas(mayor, C.grillaFuerte);
    const [ox, oy] = this.aPantalla(0, 0);
    g.strokeStyle = C.ejes;
    g.beginPath();
    g.moveTo(Math.round(ox) + 0.5, 0); g.lineTo(Math.round(ox) + 0.5, this.H);
    g.moveTo(0, Math.round(oy) + 0.5); g.lineTo(this.W, Math.round(oy) + 0.5);
    g.stroke();
    // Escala de la grilla
    g.font = '11px system-ui, sans-serif';
    g.fillStyle = 'rgba(144,150,171,0.8)';
    g.textAlign = 'left';
    g.fillText(`cuadro grande: ${mmTexto(mayor)}`, 14, this.H - 16);
  }

  dibujarImagen() {
    const im = this.imagen;
    if (!im || im.oculta) return;
    const [x, y] = this.aPantalla(im.cx - im.w / 2, im.cy + im.h / 2);
    const g = this.ctx;
    g.globalAlpha = im.opacidad;
    g.imageSmoothingQuality = 'high';
    g.drawImage(im.el, x, y, im.w * this.vista.s, im.h * this.vista.s);
    g.globalAlpha = 1;
  }

  // El canal del modelo actual (incluye lo dibujado) y el recorrido del neón, de referencia
  dibujarModelo() {
    const m = this.modelo;
    if (!m) return;
    const g = this.ctx;
    g.beginPath();
    for (const f of m.formasPiso ?? []) for (const anillo of [f.exterior, ...f.agujeros]) {
      anillo.forEach(([x, y], i) => { const [px, py] = this.aPantalla(x, y); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      g.closePath();
    }
    g.fillStyle = C.piso;
    g.fill('evenodd');
    g.strokeStyle = C.bordePiso;
    g.lineWidth = 1;
    g.stroke();
    g.strokeStyle = C.neonModelo;
    g.lineWidth = 1.5;
    g.beginPath();
    for (const n of m.neones ?? []) {
      n.puntos.forEach(([x, y], i) => { const [px, py] = this.aPantalla(x, y); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      if (n.cerrado) g.closePath();
    }
    g.stroke();
  }

  // Ruta de canvas del trazo, con las curvas Bézier exactas
  ruta(t) {
    const g = this.ctx, n = t.nodos ?? [];
    g.beginPath();
    if (!n.length) return;
    g.moveTo(...this.aPantalla(n[0].x, n[0].y));
    for (const [a, b] of tramosDe(t)) {
      if (a.sx === a.x && a.sy === a.y && b.ex === b.x && b.ey === b.y) g.lineTo(...this.aPantalla(b.x, b.y));
      else g.bezierCurveTo(...this.aPantalla(a.sx, a.sy), ...this.aPantalla(b.ex, b.ey), ...this.aPantalla(b.x, b.y));
    }
    if (t.cerrado && n.length > 2) g.closePath();
  }

  // Lo que falta del trazo en curso hasta el puntero
  dibujarEnCurso() {
    const t = this.enCurso, p = this.puntero;
    if (!t || !p || this.arrastre) return;
    const g = this.ctx;
    g.strokeStyle = C.seleccion; g.lineWidth = 1.5; g.setLineDash([5, 4]);
    if (t.control) {
      const prueba = regenerar({ control: [...t.control, { x: p[0], y: p[1], fijo: this.teclaV }], cerrado: false, nodos: [] });
      this.ruta(prueba);
    } else {
      const u = t.nodos[t.nodos.length - 1];
      g.beginPath();
      g.moveTo(...this.aPantalla(u.x, u.y));
      g.bezierCurveTo(...this.aPantalla(u.sx, u.sy), ...this.aPantalla(p[0], p[1]), ...this.aPantalla(p[0], p[1]));
    }
    g.stroke();
    g.setLineDash([]);
    // Cerca del primer punto: se marca que un click cierra el trazo
    const primero = t.control ? t.control[0] : t.nodos[0];
    if ((t.control ?? t.nodos).length >= (t.control ? 3 : 2) && this.cerca(p, [primero.x, primero.y])) {
      const [px, py] = this.aPantalla(primero.x, primero.y);
      g.strokeStyle = C.medida; g.lineWidth = 2;
      g.beginPath(); g.arc(px, py, 9, 0, Math.PI * 2); g.stroke();
    }
  }

  // Puntos de control (B-curva) o nodos y tiradores (el resto). Sin `completo`: sólo los puntos,
  // más chicos (trazos no elegidos en la herramienta Forma).
  dibujarPuntos(t, completo = true) {
    const g = this.ctx;
    const ne = this.nodoElegido?.id === t.id ? this.nodoElegido : null;
    const cuadro = ([x, y], relleno, elegido) => {
      const [px, py] = this.aPantalla(x, y), r = elegido ? 5 : completo ? 4 : 3;
      g.fillStyle = relleno; g.strokeStyle = '#0e0f14'; g.lineWidth = 1.5;
      g.fillRect(px - r, py - r, 2 * r, 2 * r);
      g.strokeRect(px - r, py - r, 2 * r, 2 * r);
    };
    if (!completo) g.globalAlpha = 0.75;
    if (t.control) {
      g.strokeStyle = 'rgba(52,214,255,0.45)'; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath();
      t.control.forEach((c, i) => { const [px, py] = this.aPantalla(c.x, c.y); if (i) g.lineTo(px, py); else g.moveTo(px, py); });
      if (t.cerrado) g.closePath();
      g.stroke();
      g.setLineDash([]);
      t.control.forEach((c, i) => {
        const elegido = ne?.tipo === 'control' && ne.i === i;
        if (c.fijo) {   // rombo: punto fijo (esquina)
          const [px, py] = this.aPantalla(c.x, c.y), r = elegido ? 6 : 5;
          g.fillStyle = C.fijo; g.strokeStyle = '#0e0f14'; g.lineWidth = 1.5;
          g.beginPath(); g.moveTo(px, py - r); g.lineTo(px + r, py); g.lineTo(px, py + r); g.lineTo(px - r, py); g.closePath();
          g.fill(); g.stroke();
        } else {
          cuadro([c.x, c.y], elegido ? C.seleccion : C.nodo, elegido);
        }
      });
      g.globalAlpha = 1;
      return;
    }
    g.strokeStyle = 'rgba(52,214,255,0.7)'; g.lineWidth = 1;
    if (completo) for (const n of t.nodos) {
      for (const [hx, hy] of [[n.ex, n.ey], [n.sx, n.sy]]) {
        if (hx === n.x && hy === n.y) continue;
        const [ax, ay] = this.aPantalla(n.x, n.y), [bx, by] = this.aPantalla(hx, hy);
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
        g.fillStyle = C.seleccion;
        g.beginPath(); g.arc(bx, by, 3.5, 0, Math.PI * 2); g.fill();
      }
    }
    t.nodos.forEach((n, i) => {
      const elegido = ne?.tipo === 'nodo' && ne.i === i;
      const esquina = n.ex === n.x && n.ey === n.y && n.sx === n.x && n.sy === n.y;
      cuadro([n.x, n.y], elegido ? C.seleccion : esquina ? C.fijo : C.nodo, elegido);
    });
    g.globalAlpha = 1;
  }

  dibujarCajaSeleccion() {
    const c = this.cajaSeleccion();
    if (!c) return;
    const g = this.ctx, m = this.manijasDe(c);
    const [x0, y0] = this.aPantalla(c.x0, c.y1), [x1, y1] = this.aPantalla(c.x1, c.y0);
    g.strokeStyle = C.seleccion; g.lineWidth = 1; g.setLineDash([5, 4]);
    g.strokeRect(x0 - 0.5, y0 - 0.5, x1 - x0 + 1, y1 - y0 + 1);
    g.setLineDash([]);
    g.fillStyle = C.fondo;
    for (const q of m.esquinas) {
      const [px, py] = this.aPantalla(...q);
      g.fillRect(px - 4, py - 4, 8, 8);
      g.strokeRect(px - 4, py - 4, 8, 8);
    }
    const [gx, gy] = this.aPantalla(...m.giro);
    g.beginPath(); g.moveTo((x0 + x1) / 2, y0); g.lineTo(gx, gy + 5); g.stroke();
    g.beginPath(); g.arc(gx, gy, 5, 0, Math.PI * 2); g.fill(); g.stroke();
    this.etiqueta(`${mmTexto(c.x1 - c.x0)} × ${mmTexto(c.y1 - c.y0)}`, (x0 + x1) / 2, y1 + 20, 'center');
  }

  dibujarManijasImagen() {
    const g = this.ctx, q = this.esquinasImagen().map(p => this.aPantalla(...p));
    g.strokeStyle = C.seleccion; g.lineWidth = 1; g.setLineDash([5, 4]);
    g.beginPath(); q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke();
    g.setLineDash([]);
    g.fillStyle = C.fondo;
    for (const [x, y] of q) { g.fillRect(x - 5, y - 5, 10, 10); g.strokeRect(x - 5, y - 5, 10, 10); }
    const im = this.imagen;
    this.etiqueta(`${mmTexto(im.w)} × ${mmTexto(im.h)}`, (q[0][0] + q[1][0]) / 2, q[0][1] + 20, 'center');
  }

  dibujarMedida() {
    const m = this.medida;
    if (!m) return;
    const g = this.ctx;
    const [ax, ay] = this.aPantalla(...m.a), [bx, by] = this.aPantalla(...m.b);
    g.strokeStyle = C.medida; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
    const ang = Math.atan2(by - ay, bx - ax) + Math.PI / 2, tx = Math.cos(ang) * 6, ty = Math.sin(ang) * 6;
    g.beginPath();
    g.moveTo(ax - tx, ay - ty); g.lineTo(ax + tx, ay + ty);
    g.moveTo(bx - tx, by - ty); g.lineTo(bx + tx, by + ty);
    g.stroke();
    this.etiqueta(mmTexto(this.largoMedida), (ax + bx) / 2, (ay + by) / 2 - 12, 'center', C.medida);
  }

  etiqueta(texto, x, y, alinear = 'left', color = C.texto) {
    const g = this.ctx;
    g.font = '12px system-ui, sans-serif';
    const w = g.measureText(texto).width;
    const x0 = alinear === 'center' ? x - w / 2 : x;
    g.fillStyle = 'rgba(14,15,20,0.85)';
    g.fillRect(x0 - 6, y - 13, w + 12, 19);
    g.fillStyle = color;
    g.textAlign = 'left';
    g.fillText(texto, x0, y);
  }
}

function distanciaASegmento(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - dx * u, p[1] - a[1] - dy * u);
}
