# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Qué es

Neón Studio: app web 100 % en el navegador que convierte un texto o un SVG en la base imprimible en 3D (un canal en U)
para carteles de neón flex, y la exporta como STL. No hay backend, ni build, ni `package.json`, ni dependencias npm,
ni tests, ni linter. Todo el código, la interfaz, los comentarios y los mensajes de commit están en **español rioplatense**
(voseo: «Escribí», «Subí»). Seguí esa convención.

## Comandos

```bash
node serve.js              # http://localhost:5173 (servidor estático sin caché)
PORT=8080 node serve.js    # en otro puerto
```

En Windows, `iniciar.bat` levanta el servidor y abre el navegador. Para verificar un cambio hay que abrir la app en el
navegador y mirar la consola: los errores de `regenerar()` se muestran en `#aviso` y se registran con `console.error`.

## Dependencias (CDN, sin instalar)

En `index.html`: `clipper-lib@6.4.2` como script global (`window.ClipperLib`) y un importmap con `three@0.160.0`
(`three`, `three/addons/`, y `opentype`, que es el opentype.module.js incluido en three). Los módulos de `js/` son ES
modules nativos que importan estos nombres. Las tipografías son `.ttf` locales en `fonts/`, cada una con su
`licencia-*.txt`. Para agregar una fuente hay que sumar el archivo y su licencia y registrarla en `FUENTES` (`js/main.js`).

## Arquitectura

`js/main.js` es el orquestador: tiene el objeto `estado` (todo el diseño, serializable a JSON), los controles, la edición
con el mouse y la regeneración. El resto de los módulos son funciones puras de geometría, más `escena.js` (la clase
`Visor`, de three.js).

### Flujo de datos

1. `cambiar(parcial)` → `Object.assign(estado)` → `programarRegeneracion()` (con debounce de 120 ms) y `registrarCambio()`
   (el historial guarda snapshots JSON de `estado` con debounce de 400 ms, hasta 100; deshacer y rehacer reemplazan
   el `estado` entero).
2. `regenerar()`:
   - Pasa de texto (opentype) o SVG (SVGLoader) a `grupos`/`trazos`, más los trazos de la sección Dibujo.
   - `construirModelo()` (`geometria.js`) devuelve `{ formasTexto, formasPiso, formasParedes, formasNeon, neones, ancho, alto }`.
     El resultado se cachea con `claveDiseno()`; si agregás opciones que afectan al modelo, sumalas a esa clave.
   - `calcularUniones()` (`uniones.js`) arma un árbol de expansión mínima entre las piezas sueltas, más las ediciones
     manuales.
   - `extrasDe(modelo)` suma las orejitas de `anclajes.js` y resta los orificios de `orificios.js`.
   - Si hay que cortar por cama, `planificarCortes()` (`cortes.js`) arma las piezas con colas de milano. Se cachea con
     `clavePlan()` y en carteles grandes se difiere, porque es lento.
   - `visor.actualizar(...)` o `visor.actualizarPiezas(plan, ...)`.
   - Un contador `generacion` descarta los resultados de regeneraciones viejas (hay `await` de por medio con la carga
     de fuentes).
3. Exportar: `capasDeImpresion()` arma `{ fondo, paredes, piso, alto }` y `generarStl()` en `exportar.js` arma la malla.
   Prueba, en orden: malla escalonada, la misma con un corrimiento de 1e-6 y por último dos cuerpos superpuestos, hasta
   que `esManifold()` dé verdadero.

### Invariantes de geometría

- **Formas** = `{ exterior: [[x,y],...], agujeros: [[...],...] }` en **mm**. Los **neones** son `{ puntos, cerrado }`.
- Todas las booleanas y los offsets se hacen con Clipper en **enteros** (`ESCALA = 1000`, 1 µm). Usá los helpers
  exportados por `geometria.js` (`unirFormas`, `restarFormas`, `intersectarFormas`, `desplazarFormas`, `trasladarFormas`,
  `recortarAnillos`) en vez de llamar a Clipper suelto. Con NonZero, los exteriores y los agujeros tienen que tener
  orientaciones opuestas (`orientar`).
- El STL es una sola malla manifold de dos niveles: **fondo** (de z=0 a `piso`) y **paredes** (de `piso` a
  `piso+alturaCanal`), con paredes ⊂ fondo. Las aristas coinciden porque todo sale de Clipper conservando los vértices
  colineales. Las soldaduras de vértices, las uniones en T y `coserRendijas` dependen de eso, así que cualquier cambio
  en las capas puede romper la condición de manifold.
- Modos de recorrido (`estado.modo`): `contorno` (el neón sigue el borde y la letra queda hueca), `simple` (la letra
  es la ranura y la rodea una sola pared) y `centro` (esqueleto Zhang-Suen → RDP → Chaikin). `simple` y `centro` usan
  ambos `recorridoCentro`.
- Las coordenadas que edita el usuario (uniones agregadas o quitadas, orificios, anclajes) se guardan en `estado`
  **normalizadas por el ancho del cartel** (mm / `estado.ancho`), para que acompañen al diseño cuando cambia de tamaño.

### Sección Dibujo (`dibujo.js` + `curvas.js`)

- `EditorDibujo` es un `<canvas>` 2D que tapa el visor 3D sólo en la sección Dibujo (`editor.activar()`).
  Tiene las mismas coordenadas que el modelo (mm, con y hacia arriba).
- Trabaja sobre **su propia copia** de los trazos y avisa con `alCambiar(trazos)` al terminar cada edición.
  `main.js` lo guarda en `estado.dibujo` y lo registra en el historial sin debounce (`cambiar(..., { inmediato: true })`).
  Al deshacer o rehacer, `moverHistorial()` vuelve a cargar los trazos con `editor.ponerTrazos(estado.dibujo)`.
- Un trazo es `{ id, tipo, nombre, nodos: [{ x, y, ex, ey, sx, sy }], cerrado, oculto?, bloq? }`.
  Los nodos son Bézier: el punto más sus tiradores de entrada y de salida. Un tirador igual al punto significa recto.
  Las B-curvas guardan además `control: [{ x, y, fijo }]` y sus `nodos` se recalculan con `regenerar()`.
- Los trazos dibujados **no se escalan** con `estado.ancho`. `construirModelo()` los recibe en `opciones.dibujo`,
  ya muestreados a polilíneas en mm, y no cuentan para la escala ni el centrado del texto o SVG.
- Al entrar a Dibujo con un SVG que trae líneas, `convertirSiHaceFalta()` las pasa al dibujo una sola vez por entrada,
  para que deshacer no las vuelva a convertir. Lo hace `pasarSvgAlDibujo()`, que convierte cada tramo Bézier original (`segmentosDe()` en `geometria.js`) con
  `modelo.escala` y activa `estado.svgTrazosAlDibujo`. Con eso, `construirModelo(..., { usarTrazos: false })` sigue
  usando esas líneas para la escala pero ya no genera su neón.
- Las letras del texto se muestran en Dibujo como trazos **provisorios**: `letrasDelTexto()` arma
  `modelo.neonesTexto` con `polilineaANodos()` y `editor.ponerProvisorios()`. Se ven y se pueden tocar, pero no están en
  `estado.dibujo`. Al tocar una, `editor.adoptar()` pasa todas al dibujo y `alAdoptar` vacía `estado.texto`, todo en
  un mismo paso del historial. Las letras se entregan clonadas para que deshacer recupere las originales.
- La imagen para calcar vive sólo en el editor: no está en `estado` ni en el historial.

### Persistencia

El diseño no se guarda: al recargar vuelve al ejemplo inicial. Sólo el tamaño de la cama se guarda en `localStorage`.

## Documentación

`README.md` (funciones y estructura) y `MANUAL.md` (manual de usuario detallado). Si cambiás el comportamiento visible,
actualizá el manual.
