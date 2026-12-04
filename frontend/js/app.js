/* BuildCorp, frontend separado. Consume la API REST (vía API Gateway) con JWT y JSON. */
import { ErrorApi, haySesion, ingresar, pedir, salir, todos, urlApi } from "./api.js";
import { activarFirma } from "./firma.js";

/* ------------------------------------------------------------ utilidades */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
class Seguro { constructor(texto) { this.texto = texto; } }

function convertir(valor) {
  if (valor instanceof Seguro) return valor.texto;
  if (Array.isArray(valor)) return valor.map(convertir).join("");
  if (valor === null || valor === undefined || valor === false) return "";
  return String(valor).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/* Plantilla que escapa todo lo que se interpola: los datos de la API nunca se insertan como HTML. */
function html(partes, ...valores) {
  let salida = partes[0];
  valores.forEach((valor, i) => { salida += convertir(valor) + partes[i + 1]; });
  return new Seguro(salida);
}

const formatoClp = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const clp = (n) => formatoClp.format(Number(n || 0));
const horas = (n) => Number(n || 0).toLocaleString("es-CL", { maximumFractionDigits: 1 });
function fecha(valor) {
  if (!valor) return "";
  const [a, m, d] = valor.slice(0, 10).split("-");
  return `${d}-${m}-${a}`;
}
function fechaHora(valor) {
  if (!valor) return "";
  return new Date(valor).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });
}
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const hoyIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function sumarDias(dias) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const ESTADOS = [
  ["DISPONIBLE", "Disponible"], ["EN_USO", "En uso"], ["MANTENIMIENTO", "Mantenimiento"], ["BAJA", "Dado de baja"],
];
const TRANSICIONES = { DISPONIBLE: ["MANTENIMIENTO", "BAJA"], EN_USO: [], MANTENIMIENTO: ["DISPONIBLE", "BAJA"], BAJA: [] };
const nombreEstado = (codigo) => (ESTADOS.find(([c]) => c === codigo) || [codigo, codigo])[1];
const CONDICIONES = [["BUENA", "Buena"], ["DESGASTE", "Con desgaste"], ["DANADA", "Dañada"], ["PERDIDA", "Extraviada"]];

/* ------------------------------------------------------------ estado y navegación */

const raiz = document.getElementById("app");
let usuario = null;
let aviso = null;

const puede = (permiso) => Boolean(usuario && usuario.permisos.includes(permiso));

function avisar(texto, tipo = "success") { aviso = { texto, tipo }; }

function ir(ruta) {
  if (location.hash === ruta) mostrarRuta();
  else location.hash = ruta;
}

function parametros() {
  const [, consulta = ""] = location.hash.split("?");
  return new URLSearchParams(consulta);
}

const RUTAS = [
  [/^\/$/, vistaTablero],
  [/^\/herramientas$/, vistaHerramientas],
  [/^\/herramientas\/nueva$/, (p) => vistaFormHerramienta(null, p)],
  [/^\/herramientas\/(\d+)$/, vistaHerramienta],
  [/^\/herramientas\/(\d+)\/editar$/, vistaFormHerramienta],
  [/^\/contratistas$/, vistaContratistas],
  [/^\/contratistas\/nuevo$/, () => vistaFormContratista(null)],
  [/^\/contratistas\/(\d+)\/editar$/, vistaFormContratista],
  [/^\/prestamos$/, vistaPrestamos],
  [/^\/prestamos\/entrega$/, vistaEntrega],
  [/^\/prestamos\/(\d+)$/, vistaActa],
  [/^\/prestamos\/(\d+)\/devolucion$/, vistaDevolucion],
  [/^\/alertas$/, vistaAlertas],
];

async function mostrarRuta() {
  if (!haySesion()) { mostrarIngreso(); return; }
  if (!usuario) {
    try { usuario = await pedir("/api/v1/auth/yo/"); } catch (e) { mostrarIngreso(e.estado === 401 ? null : e.message); return; }
  }
  if (!document.getElementById("contenido")) dibujarMarco();
  const ruta = (location.hash.slice(1) || "/").split("?")[0];
  const contenido = document.getElementById("contenido");
  marcarMenu(ruta);
  contenido.innerHTML = '<p class="cargando">Cargando…</p>';
  for (const [patron, vista] of RUTAS) {
    const coincide = ruta.match(patron);
    if (!coincide) continue;
    try {
      const resultado = await vista(coincide[1]);
      // Cada vista vive en su propio contenedor: al cambiar de vista se descartan sus eventos.
      contenido.innerHTML = `<div data-vista>${convertir(mensajeAviso())}${convertir(resultado.html)}</div>`;
      if (resultado.montar) resultado.montar(contenido.firstElementChild);
      document.title = `${resultado.titulo || "Tablero"} | BuildCorp`;
    } catch (error) {
      contenido.innerHTML = convertir(html`<div class="error-pagina"><h1>No se pudo cargar esta vista</h1><p>${error.message}</p>
        <a class="boton boton--principal" href="#/">Volver al tablero</a></div>`);
    }
    contenido.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    return;
  }
  contenido.innerHTML = convertir(html`<div class="error-pagina"><b>404</b><h1>Esta página no existe</h1>
    <a class="boton boton--principal" href="#/">Volver al tablero</a></div>`);
}

function mensajeAviso() {
  if (!aviso) return "";
  const salida = html`<div class="mensajes" role="status"><div class="mensaje mensaje--${aviso.tipo}">${aviso.texto}</div></div>`;
  aviso = null;
  return salida;
}

window.addEventListener("hashchange", mostrarRuta);
window.addEventListener("buildcorp:sesion-vencida", () => {
  usuario = null;
  mostrarIngreso("Tu sesión venció. Vuelve a ingresar.");
});

/* ------------------------------------------------------------ ingreso y marco */

function mostrarIngreso(mensaje) {
  usuario = null;
  raiz.innerHTML = convertir(html`
    <div class="ingreso">
      <section class="ingreso-tablero">
        <h1>BuildCorp</h1>
        <p>Cada herramienta en su lugar, o con la firma de quien la tiene.</p>
      </section>
      <main class="ingreso-form" id="contenido-ingreso">
        <h2>Ingresar al pañol</h2>
        <form id="form-ingreso" novalidate>
          <div class="bloque-error" data-errores ${mensaje ? "" : new Seguro("hidden")}>${mensaje || ""}</div>
          <div class="campo"><label for="usuario">Usuario</label><input id="usuario" name="usuario" autocomplete="username" required></div>
          <div class="campo"><label for="clave">Contraseña</label><input id="clave" name="clave" type="password" autocomplete="current-password" required></div>
          <button class="boton boton--principal" type="submit">Ingresar</button>
        </form>
      </main>
    </div>`);
  const form = document.getElementById("form-ingreso");
  form.usuario.focus();
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const errores = form.querySelector("[data-errores]");
    const boton = form.querySelector("button");
    boton.disabled = true;
    try {
      await ingresar(form.usuario.value.trim(), form.clave.value);
      raiz.innerHTML = "";
      if (!location.hash || location.hash === "#") location.hash = "#/";
      await mostrarRuta();
    } catch (error) {
      errores.hidden = false;
      errores.textContent = error.message;
      boton.disabled = false;
    }
  });
}

function dibujarMarco() {
  const enlaces = [
    ["/", "Tablero", true],
    ["/alertas", "Alertas", puede("view_alerta")],
    ["/prestamos", "Préstamos", puede("view_prestamo")],
    ["/prestamos/entrega", "Registrar entrega", puede("registrar_entrega")],
    ["/herramientas", "Catálogo", puede("view_herramienta")],
    ["/contratistas", "Contratistas", puede("view_contratista")],
  ];
  raiz.innerHTML = convertir(html`
    <div class="barra-movil">
      <a href="#/">BuildCorp</a>
      <button type="button" data-menu aria-expanded="false" aria-controls="menu">Menú</button>
    </div>
    <div class="marco">
      <aside class="lateral" id="menu">
        <a class="marca" href="#/">BuildCorp<small>Pañol de herramientas</small></a>
        <nav aria-label="Principal"><div class="nav-grupo">
          ${enlaces.filter((e) => e[2]).map(([ruta, texto]) => html`<a href="#${ruta}" data-ruta="${ruta}">${texto}</a>`)}
        </div></nav>
        <p class="aviso-api">API: ${urlApi.replace(/^https?:\/\//, "")}</p>
        <div class="usuario">
          <strong>${usuario.nombre}</strong><span>${usuario.rol}</span>
          <button type="button" data-salir>Cerrar sesión</button>
        </div>
      </aside>
      <main class="principal" id="contenido" tabindex="-1"></main>
    </div>`);
  raiz.querySelector("[data-menu]").addEventListener("click", (evento) => {
    const abierto = document.getElementById("menu").classList.toggle("lateral--abierta");
    evento.currentTarget.setAttribute("aria-expanded", String(abierto));
  });
  raiz.querySelector("[data-salir]").addEventListener("click", async () => {
    await salir();
    usuario = null;
    history.replaceState(null, "", "#/");
    mostrarIngreso("Cerraste sesión.");
  });
}

function marcarMenu(ruta) {
  document.getElementById("menu").classList.remove("lateral--abierta");
  document.querySelectorAll("[data-ruta]").forEach((enlace) => {
    const destino = enlace.dataset.ruta;
    const activo = destino === ruta || (destino !== "/" && ruta.startsWith(destino) && !(destino === "/prestamos" && ruta === "/prestamos/entrega"));
    if (activo) enlace.setAttribute("aria-current", "page");
    else enlace.removeAttribute("aria-current");
  });
}

/* ------------------------------------------------------------ formularios */

function limpiarErrores(form) {
  form.querySelectorAll(".error-campo").forEach((nodo) => nodo.remove());
  form.querySelectorAll(".campo--error").forEach((nodo) => nodo.classList.remove("campo--error"));
  const general = form.querySelector("[data-errores]");
  if (general) { general.hidden = true; general.textContent = ""; }
}

/* Muestra junto a cada campo los errores de validación que devuelve DRF. */
function mostrarErrores(form, error) {
  limpiarErrores(form);
  const general = form.querySelector("[data-errores]");
  const sueltos = [];
  if (error instanceof ErrorApi && error.estado === 400 && error.datos && !error.datos.detail) {
    for (const [campo, mensajes] of Object.entries(error.datos)) {
      const texto = Array.isArray(mensajes) ? mensajes.join(" ") : String(mensajes);
      const control = form.querySelector(`[name="${CSS.escape(campo)}"]`);
      const contenedor = control && control.closest(".campo");
      if (contenedor) {
        contenedor.classList.add("campo--error");
        const nodo = document.createElement("p");
        nodo.className = "error-campo";
        nodo.textContent = texto;
        contenedor.appendChild(nodo);
      } else {
        sueltos.push(texto);
      }
    }
  }
  general.hidden = false;
  general.textContent = sueltos.length ? sueltos.join(" ") : error.message;
  general.scrollIntoView({ behavior: "smooth", block: "center" });
}

function campo(nombre, etiqueta, { tipo = "text", valor = "", requerido = false, ancho = false, ayuda = "", extra = "" } = {}) {
  return html`<div class="campo${ancho ? " campo--ancho" : ""}">
    <label for="c-${nombre}">${etiqueta}${requerido ? "" : new Seguro(' <span class="silencio">(opcional)</span>')}</label>
    <input id="c-${nombre}" name="${nombre}" type="${tipo}" value="${valor ?? ""}" ${requerido ? new Seguro("required") : ""} ${new Seguro(extra)}>
    ${ayuda ? html`<span class="ayuda">${ayuda}</span>` : ""}
  </div>`;
}

function selector(nombre, etiqueta, opciones, { valor = "", vacio = "", ancho = false } = {}) {
  return html`<div class="campo${ancho ? " campo--ancho" : ""}">
    <label for="c-${nombre}">${etiqueta}</label>
    <select id="c-${nombre}" name="${nombre}">
      ${vacio ? html`<option value="">${vacio}</option>` : ""}
      ${opciones.map(([v, t]) => html`<option value="${v}" ${String(v) === String(valor) ? new Seguro("selected") : ""}>${t}</option>`)}
    </select>
  </div>`;
}

function areaTexto(nombre, etiqueta, valor = "", ayuda = "") {
  return html`<div class="campo campo--ancho">
    <label for="c-${nombre}">${etiqueta} <span class="silencio">(opcional)</span></label>
    <textarea id="c-${nombre}" name="${nombre}" rows="3">${valor || ""}</textarea>
    ${ayuda ? html`<span class="ayuda">${ayuda}</span>` : ""}
  </div>`;
}

const firmaHtml = (etiqueta) => html`
  <div class="campo campo--ancho firma" data-firma>
    <label id="etiqueta-firma">${etiqueta}</label>
    <div class="firma-area">
      <canvas aria-labelledby="etiqueta-firma" role="img"></canvas>
      <div class="firma-guia"><span class="firma-indicacion">Firme aquí con el dedo, lápiz o mouse</span></div>
    </div>
    <div class="firma-pie"><span data-firma-aviso role="alert"></span>
      <button type="button" class="boton boton--chico" data-firma-limpiar>Limpiar firma</button></div>
  </div>`;

function enviarFormulario(form, accion) {
  form.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const boton = form.querySelector('button[type="submit"]');
    limpiarErrores(form);
    boton.disabled = true;
    try {
      await accion(new FormData(form));
    } catch (error) {
      if (error instanceof ErrorApi) mostrarErrores(form, error);
      else if (error) throw error;
    } finally {
      boton.disabled = false;
    }
  });
}

const etiquetaEstado = (codigo, texto) => html`<span class="estado estado--${codigo}">${texto || nombreEstado(codigo)}</span>`;
const paginacion = (datos, base, pagina) => (datos.next || datos.previous)
  ? html`<nav class="paginacion" aria-label="Páginas">
      ${datos.previous ? html`<a class="boton boton--chico" href="${base}${base.includes("?") ? "&" : "?"}page=${pagina - 1}">Anterior</a>` : html`<span></span>`}
      <span class="silencio chico">Página ${pagina} de ${Math.ceil(datos.count / 25)}</span>
      ${datos.next ? html`<a class="boton boton--chico" href="${base}${base.includes("?") ? "&" : "?"}page=${pagina + 1}">Siguiente</a>` : html`<span></span>`}
    </nav>`
  : "";

/* ------------------------------------------------------------ tablero */

async function vistaTablero() {
  const [resumen, herramientas, vencidos] = await Promise.all([
    pedir("/api/v1/resumen/"),
    todos("/api/v1/herramientas/?ordering=codigo"),
    puede("view_prestamo") ? todos("/api/v1/prestamos/?situacion=vencidos") : Promise.resolve([]),
  ]);
  const atrasadas = new Set(vencidos.map((p) => p.herramienta));
  const grupos = new Map();
  herramientas.forEach((h) => {
    if (!grupos.has(h.categoria_nombre)) grupos.set(h.categoria_nombre, []);
    grupos.get(h.categoria_nombre).push(h);
  });
  return {
    titulo: "Tablero",
    html: html`
      <header class="cabecera">
        <div><h1>Tablero del pañol</h1>
          <p>${herramientas.length} herramientas. Un gancho vacío significa que la herramienta está en obra.</p></div>
        ${puede("registrar_entrega") ? html`<a class="boton boton--principal" href="#/prestamos/entrega">Registrar entrega</a>` : ""}
      </header>
      <ul class="leyenda" aria-label="Herramientas por estado">
        ${ESTADOS.map(([codigo, nombre]) => html`<li><a href="#/herramientas?estado=${codigo}"><b class="estado--${codigo}">${resumen.herramientas[codigo]}</b>${nombre}</a></li>`)}
      </ul>
      <div class="columnas">
        <section class="tablero" aria-label="Tablero de herramientas">
          ${[...grupos.entries()].map(([categoria, lista]) => html`
            <div class="tablero-grupo"><h3>${categoria}</h3>
              <ul class="ganchos">${lista.map((h) => html`<li>
                <a class="placa placa--${h.estado}${atrasadas.has(h.id) ? " placa--atrasada" : ""}" href="#/herramientas/${h.id}">
                  <b>${h.codigo}</b><span>${h.nombre}</span>
                  <small>${atrasadas.has(h.id) ? "Devolución vencida" : h.estado_nombre}</small>
                </a></li>`)}</ul>
            </div>`)}
        </section>
        <div>
          ${puede("view_prestamo") ? html`<section class="hoja">
            <div class="hoja-cabeza"><h2>Devoluciones vencidas</h2>
              ${vencidos.length ? html`<a class="chico" href="#/prestamos?situacion=vencidos">Ver las ${vencidos.length}</a>` : ""}</div>
            ${vencidos.length ? html`<ul class="lista-corta">${vencidos.slice(0, 6).map((p) => html`<li>
                <div class="fila-titulo"><a href="#/prestamos/${p.id}">${p.herramienta_codigo}</a>
                  <span class="estado estado--rojo">${plural(p.dias_atraso, "día", "días")} de atraso</span></div>
                <p>${p.contratista_nombre}, ${p.obra_nombre}</p></li>`)}</ul>`
              : html`<p class="silencio">Todas las herramientas prestadas están dentro de plazo.</p>`}
          </section>` : ""}
          <section class="hoja">
            <h2>Resumen</h2>
            <dl class="datos">
              ${resumen.prestamos_activos !== undefined ? html`<div><dt>Préstamos abiertos</dt><dd>${resumen.prestamos_activos}</dd></div>` : ""}
              ${resumen.contratistas_bloqueados !== undefined ? html`<div><dt>Contratistas bloqueados</dt><dd>${resumen.contratistas_bloqueados}</dd></div>` : ""}
              <div><dt>Alertas sin revisar</dt><dd>${resumen.alertas_pendientes}</dd></div>
            </dl>
          </section>
        </div>
      </div>`,
  };
}

/* ------------------------------------------------------------ herramientas */

async function vistaHerramientas() {
  const p = parametros();
  const pagina = Number(p.get("page") || 1);
  const consulta = new URLSearchParams({ ordering: "codigo", page: pagina });
  if (p.get("q")) consulta.set("search", p.get("q"));
  if (p.get("estado")) consulta.set("estado", p.get("estado"));
  const datos = await pedir(`/api/v1/herramientas/?${consulta}`);
  const base = `#/herramientas?${new URLSearchParams([...p].filter(([k]) => k !== "page"))}`;
  return {
    titulo: "Catálogo",
    html: html`
      <header class="cabecera"><h1>Catálogo de herramientas</h1>
        ${puede("add_herramienta") ? html`<a class="boton boton--principal" href="#/herramientas/nueva">Agregar herramienta</a>` : ""}</header>
      <section class="hoja">
        <form class="filtros" id="filtros">
          <label>Buscar<input type="search" name="q" value="${p.get("q") || ""}" placeholder="Código, nombre, marca o serie"></label>
          <label>Estado<select name="estado"><option value="">Todos</option>
            ${ESTADOS.map(([c, n]) => html`<option value="${c}" ${p.get("estado") === c ? new Seguro("selected") : ""}>${n}</option>`)}</select></label>
          <button class="boton" type="submit">Filtrar</button>
        </form>
        ${datos.results.length ? html`<div class="tabla-marco"><table class="apilable">
          <thead><tr><th>Código</th><th>Herramienta</th><th>Categoría</th><th>Estado</th><th class="numero">Horas de uso</th><th class="numero">Tarifa diaria</th></tr></thead>
          <tbody>${datos.results.map((h) => html`<tr>
            <td data-etiqueta="Código"><a class="codigo" href="#/herramientas/${h.id}">${h.codigo}</a></td>
            <td data-etiqueta="Herramienta">${h.nombre}</td>
            <td data-etiqueta="Categoría">${h.categoria_nombre}</td>
            <td data-etiqueta="Estado">${etiquetaEstado(h.estado, h.estado_nombre)}</td>
            <td class="numero" data-etiqueta="Horas de uso">${horas(h.horas_uso)}</td>
            <td class="numero" data-etiqueta="Tarifa diaria">${clp(h.tarifa_diaria)}</td></tr>`)}</tbody>
        </table></div>${paginacion(datos, base, pagina)}`
          : html`<p class="vacio">Ninguna herramienta coincide con estos filtros. Prueba con otra búsqueda o quita un filtro.</p>`}
      </section>`,
    montar(nodo) {
      nodo.querySelector("#filtros").addEventListener("submit", (evento) => {
        evento.preventDefault();
        const valores = new URLSearchParams([...new FormData(evento.target)].filter(([, v]) => v));
        ir(`#/herramientas?${valores}`);
      });
    },
  };
}

async function vistaHerramienta(id) {
  const herramienta = await pedir(`/api/v1/herramientas/${id}/`);
  const [movimientos, activos] = await Promise.all([
    puede("view_movimientoestado") ? pedir(`/api/v1/herramientas/${id}/trazabilidad/`) : Promise.resolve([]),
    puede("view_prestamo") ? todos(`/api/v1/prestamos/?situacion=activos&search=${encodeURIComponent(herramienta.codigo)}`) : Promise.resolve([]),
  ]);
  const prestamo = activos.find((p) => p.herramienta === herramienta.id);
  const opciones = TRANSICIONES[herramienta.estado].map((c) => [c, nombreEstado(c)]);
  return {
    titulo: herramienta.codigo,
    html: html`
      <header class="cabecera">
        <div><a class="migas" href="#/herramientas">Catálogo</a>
          <h1>${herramienta.codigo}, ${herramienta.nombre}</h1><p>${etiquetaEstado(herramienta.estado, herramienta.estado_nombre)}</p></div>
        <div class="acciones">
          ${herramienta.estado === "DISPONIBLE" && puede("registrar_entrega") ? html`<a class="boton boton--principal" href="#/prestamos/entrega?herramienta=${herramienta.id}">Registrar entrega</a>` : ""}
          ${prestamo && puede("registrar_devolucion") ? html`<a class="boton boton--principal" href="#/prestamos/${prestamo.id}/devolucion">Registrar devolución</a>` : ""}
          ${puede("change_herramienta") ? html`<a class="boton" href="#/herramientas/${herramienta.id}/editar">Editar</a>` : ""}
          ${puede("delete_herramienta") ? html`<button class="boton boton--peligro" type="button" data-eliminar>Eliminar</button>` : ""}
        </div>
      </header>
      ${prestamo ? html`<div class="mensaje ${prestamo.vencido ? "mensaje--error" : "mensaje--info"}" data-sep="abajo">
        En poder de <strong>${prestamo.contratista_nombre}</strong>, obra ${prestamo.obra_nombre}. Debe volver el ${fecha(prestamo.fecha_limite)}${prestamo.vencido ? `: lleva ${plural(prestamo.dias_atraso, "día", "días")} de atraso` : ""}.
        <a href="#/prestamos/${prestamo.id}">Ver acta firmada</a></div>` : ""}
      <div class="columnas">
        <section class="hoja">
          <h2>Ficha</h2>
          ${herramienta.foto_url ? html`<img class="foto-herramienta" src="${herramienta.foto_url}" alt="Foto de ${herramienta.nombre}">`
            : html`<div class="foto-vacia">Sin foto. ${puede("change_herramienta") ? "Agrégala desde Editar." : ""}</div>`}
          <dl class="datos">
            <div><dt>Categoría</dt><dd>${herramienta.categoria_nombre}</dd></div>
            <div><dt>Marca y modelo</dt><dd>${herramienta.marca || "Sin marca"} ${herramienta.modelo}</dd></div>
            <div><dt>Número de serie</dt><dd>${herramienta.numero_serie || "Sin registrar"}</dd></div>
            <div><dt>Ubicación en bodega</dt><dd>${herramienta.ubicacion || "Sin registrar"}</dd></div>
            <div><dt>Horas de uso</dt><dd>${horas(herramienta.horas_uso)}</dd></div>
            <div><dt>Tarifa diaria</dt><dd>${clp(herramienta.tarifa_diaria)}</dd></div>
            <div><dt>Valor de reposición</dt><dd>${clp(herramienta.valor_reposicion)}</dd></div>
            <div><dt>Adquisición</dt><dd>${fecha(herramienta.fecha_adquisicion) || "Sin registrar"}</dd></div>
          </dl>
          ${herramienta.observaciones ? html`<p data-sep="arriba">${herramienta.observaciones}</p>` : ""}
        </section>
        <div>
          ${opciones.length && puede("cambiar_estado") ? html`<section class="hoja"><h2>Cambiar estado</h2>
            <form id="form-estado" novalidate>
              <div class="bloque-error" data-errores hidden></div>
              ${selector("estado", "Nuevo estado", opciones)}
              <div data-sep="arriba">${campo("motivo", "Motivo", { requerido: true })}</div>
              <div class="pie-form"><button class="boton" type="submit">Cambiar estado</button></div>
            </form></section>` : ""}
          ${puede("view_movimientoestado") ? html`<section class="hoja"><h2>Trazabilidad</h2>
            <ol class="trazas">${movimientos.length ? movimientos.map((m) => html`<li>
              ${etiquetaEstado(m.estado_nuevo)}<p>${m.motivo}</p><p class="chico">${fechaHora(m.fecha)}${m.usuario ? `, ${m.usuario}` : ""}</p></li>`)
              : html`<li>Sin movimientos registrados.</li>`}</ol></section>` : ""}
        </div>
      </div>`,
    montar(nodo) {
      const formEstado = nodo.querySelector("#form-estado");
      if (formEstado) {
        enviarFormulario(formEstado, async (datos) => {
          await pedir(`/api/v1/herramientas/${id}/cambiar-estado/`, { metodo: "POST", datos: Object.fromEntries(datos) });
          avisar("Estado actualizado.");
          mostrarRuta();
        });
      }
      const eliminar = nodo.querySelector("[data-eliminar]");
      if (eliminar) {
        eliminar.addEventListener("click", async () => {
          if (!window.confirm(`¿Eliminar ${herramienta.codigo}? Esta acción no se puede deshacer.`)) return;
          try {
            await pedir(`/api/v1/herramientas/${id}/`, { metodo: "DELETE" });
            avisar(`${herramienta.codigo} eliminada.`);
            ir("#/herramientas");
          } catch (error) {
            avisar(error.message, "error");
            mostrarRuta();
          }
        });
      }
    },
  };
}

async function vistaFormHerramienta(id) {
  const [categorias, herramienta] = await Promise.all([
    todos("/api/v1/categorias/"),
    id ? pedir(`/api/v1/herramientas/${id}/`) : Promise.resolve({}),
  ]);
  const h = herramienta;
  return {
    titulo: id ? `Editar ${h.codigo}` : "Agregar herramienta",
    html: html`
      <header class="cabecera"><div>
        <a class="migas" href="${id ? `#/herramientas/${id}` : "#/herramientas"}">${id ? h.codigo : "Catálogo"}</a>
        <h1>${id ? `Editar ${h.codigo}` : "Agregar herramienta"}</h1></div></header>
      <form class="hoja form-angosto" id="form-herramienta" novalidate>
        <div class="bloque-error" data-errores hidden></div>
        <div class="campos">
          ${campo("codigo", "Código", { valor: h.codigo, requerido: true })}
          ${campo("nombre", "Nombre", { valor: h.nombre, requerido: true })}
          ${selector("categoria", "Categoría", categorias.map((c) => [c.id, c.nombre]), { valor: h.categoria, vacio: "Elige una categoría" })}
          ${campo("ubicacion", "Ubicación en bodega", { valor: h.ubicacion })}
          ${campo("marca", "Marca", { valor: h.marca })}
          ${campo("modelo", "Modelo", { valor: h.modelo })}
          ${campo("numero_serie", "Número de serie", { valor: h.numero_serie })}
          ${campo("fecha_adquisicion", "Fecha de adquisición", { tipo: "date", valor: h.fecha_adquisicion })}
          ${campo("tarifa_diaria", "Tarifa diaria (CLP)", { tipo: "number", valor: h.tarifa_diaria ?? 0, requerido: true, extra: 'min="0" step="1"' })}
          ${campo("valor_reposicion", "Valor de reposición (CLP)", { tipo: "number", valor: h.valor_reposicion ?? 0, requerido: true, extra: 'min="0" step="1"' })}
          ${campo("horas_uso", "Horas de uso acumuladas", { tipo: "number", valor: h.horas_uso ?? 0, requerido: true, extra: 'min="0" step="0.1"' })}
          ${areaTexto("observaciones", "Observaciones", h.observaciones)}
          <div class="campo campo--ancho">
            <label for="c-foto">Foto <span class="silencio">(opcional)</span></label>
            <input id="c-foto" name="foto" type="file" accept="image/jpeg,image/png,image/webp">
            <span class="ayuda">JPG, PNG o WebP de hasta 3 MB. Se guarda cifrada en Amazon S3.</span>
            <img class="vista-previa" data-vista-previa alt="Vista previa de la foto" ${h.foto_url ? "" : new Seguro("hidden")} src="${h.foto_url || ""}">
            ${h.foto_url ? html`<label class="campo--check" data-sep="arriba"><input type="checkbox" name="quitar_foto"> Quitar la foto actual</label>` : ""}
          </div>
        </div>
        <div class="pie-form">
          <button class="boton boton--principal" type="submit">Guardar</button>
          <a class="boton" href="${id ? `#/herramientas/${id}` : "#/herramientas"}">Volver sin guardar</a>
        </div>
      </form>`,
    montar(nodo) {
      const form = nodo.querySelector("#form-herramienta");
      const archivo = form.querySelector('[name="foto"]');
      const vista = form.querySelector("[data-vista-previa]");
      archivo.addEventListener("change", () => {
        if (archivo.files[0]) { vista.src = URL.createObjectURL(archivo.files[0]); vista.hidden = false; }
      });
      enviarFormulario(form, async (datos) => {
        // Se envía como multipart/form-data para poder adjuntar la foto.
        const envio = new FormData();
        for (const [clave, valor] of datos) {
          if (clave === "foto" || clave === "quitar_foto") continue;
          // Los números vacíos se omiten; el texto vacío se envía para poder borrar un dato.
          if (valor === "" && ["tarifa_diaria", "valor_reposicion", "horas_uso"].includes(clave)) continue;
          envio.append(clave, valor);
        }
        if (archivo.files[0]) envio.append("foto", archivo.files[0]);
        else if (datos.get("quitar_foto")) envio.append("foto", "");
        const guardada = await pedir(id ? `/api/v1/herramientas/${id}/` : "/api/v1/herramientas/", {
          metodo: id ? "PATCH" : "POST", formulario: envio,
        });
        avisar(id ? "Cambios guardados." : `Herramienta ${guardada.codigo} agregada.`);
        ir(`#/herramientas/${guardada.id}`);
      });
    },
  };
}

/* ------------------------------------------------------------ contratistas */

async function vistaContratistas() {
  const p = parametros();
  const pagina = Number(p.get("page") || 1);
  const consulta = new URLSearchParams({ ordering: "razon_social", page: pagina });
  if (p.get("q")) consulta.set("search", p.get("q"));
  const datos = await pedir(`/api/v1/contratistas/?${consulta}`);
  const base = `#/contratistas?${new URLSearchParams([...p].filter(([k]) => k !== "page"))}`;
  return {
    titulo: "Contratistas",
    html: html`
      <header class="cabecera"><h1>Contratistas</h1>
        ${puede("add_contratista") ? html`<a class="boton boton--principal" href="#/contratistas/nuevo">Agregar contratista</a>` : ""}</header>
      <section class="hoja">
        <form class="filtros" id="filtros"><label>Buscar<input type="search" name="q" value="${p.get("q") || ""}" placeholder="Razón social o RUT"></label>
          <button class="boton" type="submit">Filtrar</button></form>
        ${datos.results.length ? html`<div class="tabla-marco"><table class="apilable">
          <thead><tr><th>Contratista</th><th>RUT</th><th>Contacto</th><th>Situación</th><th class="numero">Abiertos</th><th class="numero">Vencidos</th><th></th></tr></thead>
          <tbody>${datos.results.map((c) => html`<tr>
            <td data-etiqueta="Contratista"><strong>${c.razon_social}</strong>${c.bloqueado ? html`<br><span class="chico silencio">${c.motivo_bloqueo}</span>` : ""}</td>
            <td data-etiqueta="RUT">${c.rut}</td>
            <td data-etiqueta="Contacto">${c.contacto}</td>
            <td data-etiqueta="Situación">${c.bloqueado ? html`<span class="estado estado--rojo">Bloqueado</span>` : c.activo ? html`<span class="estado estado--verde">Habilitado</span>` : html`<span class="estado estado--gris">Inactivo</span>`}</td>
            <td class="numero" data-etiqueta="Abiertos">${c.prestamos_activos}</td>
            <td class="numero" data-etiqueta="Vencidos">${c.prestamos_vencidos}</td>
            <td class="acciones-celda"><div class="pie-acciones">
              ${puede("change_contratista") ? html`<a class="boton boton--chico" href="#/contratistas/${c.id}/editar">Editar</a>` : ""}
              ${puede("gestionar_bloqueo") ? (c.bloqueado
                ? html`<button class="boton boton--chico" type="button" data-desbloquear="${c.id}">Desbloquear</button>`
                : html`<button class="boton boton--chico boton--peligro" type="button" data-bloquear="${c.id}">Bloquear</button>`) : ""}
              ${puede("delete_contratista") ? html`<button class="boton boton--chico boton--peligro" type="button" data-eliminar="${c.id}" data-nombre="${c.razon_social}">Eliminar</button>` : ""}
            </div></td></tr>`)}</tbody></table></div>${paginacion(datos, base, pagina)}`
          : html`<p class="vacio">Ningún contratista coincide con esta búsqueda.</p>`}
      </section>`,
    montar(nodo) {
      nodo.querySelector("#filtros").addEventListener("submit", (evento) => {
        evento.preventDefault();
        const q = new FormData(evento.target).get("q");
        ir(q ? `#/contratistas?q=${encodeURIComponent(q)}` : "#/contratistas");
      });
      nodo.addEventListener("click", async (evento) => {
        const boton = evento.target.closest("button");
        if (!boton) return;
        try {
          if (boton.dataset.bloquear) {
            const motivo = window.prompt("Motivo del bloqueo:");
            if (!motivo) return;
            await pedir(`/api/v1/contratistas/${boton.dataset.bloquear}/bloquear/`, { metodo: "POST", datos: { motivo } });
            avisar("Contratista bloqueado.");
          } else if (boton.dataset.desbloquear) {
            await pedir(`/api/v1/contratistas/${boton.dataset.desbloquear}/desbloquear/`, { metodo: "POST" });
            avisar("Contratista desbloqueado.");
          } else if (boton.dataset.eliminar) {
            if (!window.confirm(`¿Eliminar a ${boton.dataset.nombre}?`)) return;
            await pedir(`/api/v1/contratistas/${boton.dataset.eliminar}/`, { metodo: "DELETE" });
            avisar("Contratista eliminado.");
          } else {
            return;
          }
        } catch (error) {
          avisar(error.message, "error");
        }
        mostrarRuta();
      });
    },
  };
}

async function vistaFormContratista(id) {
  const c = id ? await pedir(`/api/v1/contratistas/${id}/`) : { activo: true };
  return {
    titulo: id ? "Editar contratista" : "Agregar contratista",
    html: html`
      <header class="cabecera"><div><a class="migas" href="#/contratistas">Contratistas</a>
        <h1>${id ? `Editar ${c.razon_social}` : "Agregar contratista"}</h1></div></header>
      <form class="hoja form-angosto" id="form-contratista" novalidate>
        <div class="bloque-error" data-errores hidden></div>
        <div class="campos">
          ${campo("razon_social", "Razón social", { valor: c.razon_social, requerido: true, ancho: true })}
          ${campo("rut", "RUT", { valor: c.rut, requerido: true, extra: 'placeholder="76.123.456-7"' })}
          ${campo("contacto", "Persona de contacto", { valor: c.contacto })}
          ${campo("telefono", "Teléfono", { valor: c.telefono, tipo: "tel" })}
          ${campo("email", "Correo", { valor: c.email, tipo: "email" })}
          <div class="campo campo--check campo--ancho"><input id="c-activo" name="activo" type="checkbox" ${c.activo ? new Seguro("checked") : ""}><label for="c-activo">Activo</label></div>
        </div>
        <div class="pie-form"><button class="boton boton--principal" type="submit">Guardar</button>
          <a class="boton" href="#/contratistas">Volver sin guardar</a></div>
      </form>`,
    montar(nodo) {
      enviarFormulario(nodo.querySelector("#form-contratista"), async (datos) => {
        const cuerpo = Object.fromEntries(datos);
        cuerpo.activo = datos.has("activo");
        await pedir(id ? `/api/v1/contratistas/${id}/` : "/api/v1/contratistas/", { metodo: id ? "PUT" : "POST", datos: cuerpo });
        avisar(id ? "Cambios guardados." : "Contratista agregado.");
        ir("#/contratistas");
      });
    },
  };
}

/* ------------------------------------------------------------ préstamos */

async function vistaPrestamos() {
  const p = parametros();
  const situacion = ["activos", "vencidos", "devueltos"].includes(p.get("situacion")) ? p.get("situacion") : "activos";
  const pagina = Number(p.get("page") || 1);
  const datos = await pedir(`/api/v1/prestamos/?situacion=${situacion}&page=${pagina}`);
  const pestanas = [["activos", "En préstamo"], ["vencidos", "Vencidos"], ["devueltos", "Historial"]];
  return {
    titulo: "Préstamos",
    html: html`
      <header class="cabecera"><h1>Préstamos</h1>
        ${puede("registrar_entrega") ? html`<a class="boton boton--principal" href="#/prestamos/entrega">Registrar entrega</a>` : ""}</header>
      <nav class="pestanas" aria-label="Vistas">${pestanas.map(([c, t]) => html`<a href="#/prestamos?situacion=${c}" ${c === situacion ? new Seguro('aria-current="true"') : ""}>${t}</a>`)}</nav>
      <section class="hoja">
        ${datos.results.length ? html`<div class="tabla-marco"><table class="apilable">
          <thead><tr><th>Préstamo</th><th>Herramienta</th><th>Contratista y obra</th><th>Límite</th><th>Situación</th><th class="numero">Cobro</th><th></th></tr></thead>
          <tbody>${datos.results.map((x) => html`<tr>
            <td data-etiqueta="Préstamo"><a href="#/prestamos/${x.id}">${x.numero}</a></td>
            <td data-etiqueta="Herramienta"><span class="codigo">${x.herramienta_codigo}</span></td>
            <td data-etiqueta="Contratista y obra"><span>${x.contratista_nombre}<br><span class="chico silencio">${x.obra_nombre}</span></span></td>
            <td data-etiqueta="Límite">${fecha(x.fecha_limite)}</td>
            <td data-etiqueta="Situación">${x.vencido ? html`<span class="estado estado--rojo">${plural(x.dias_atraso, "día", "días")} de atraso</span>`
              : x.fecha_devolucion ? html`<span class="estado estado--gris">Devuelto</span>` : html`<span class="estado estado--EN_USO">En préstamo</span>`}</td>
            <td class="numero" data-etiqueta="Cobro">${clp(x.cobro.monto_total)}</td>
            <td class="acciones-celda">${!x.fecha_devolucion && puede("registrar_devolucion") ? html`<a class="boton boton--chico boton--principal" href="#/prestamos/${x.id}/devolucion">Registrar devolución</a>` : ""}</td>
          </tr>`)}</tbody></table></div>${paginacion(datos, `#/prestamos?situacion=${situacion}`, pagina)}`
          : html`<p class="vacio">${situacion === "vencidos" ? "No hay devoluciones vencidas." : "No hay préstamos en esta vista."}</p>`}
      </section>`,
  };
}

async function vistaEntrega() {
  const [herramientas, contratistas, obras] = await Promise.all([
    todos("/api/v1/herramientas/?estado=DISPONIBLE&ordering=codigo"),
    todos("/api/v1/contratistas/?ordering=razon_social"),
    todos("/api/v1/obras/"),
  ]);
  const elegida = parametros().get("herramienta") || "";
  const activos = contratistas.filter((c) => c.activo);
  return {
    titulo: "Registrar entrega",
    html: html`
      <header class="cabecera"><div><h1>Registrar entrega</h1><p>La herramienta queda en uso cuando el responsable de obra firma.</p></div></header>
      <form class="hoja form-angosto" id="form-entrega" novalidate>
        <div class="bloque-error" data-errores hidden></div>
        <div class="campos">
          ${selector("herramienta", "Herramienta", herramientas.map((h) => [h.id, `${h.codigo} · ${h.nombre}`]), { valor: elegida, vacio: "Elige una herramienta disponible", ancho: true })}
          <div class="campo campo--ancho">
            ${selector("contratista", "Contratista", activos.map((c) => [c.id, c.razon_social]), { vacio: "Elige un contratista" })}
            <div id="estado-contratista" class="aviso-campo" role="status" hidden></div>
          </div>
          ${selector("obra", "Obra", obras.filter((o) => o.activa).map((o) => [o.id, o.nombre]), { vacio: "Elige una obra", ancho: true })}
          ${campo("responsable_nombre", "Nombre del responsable de obra", { requerido: true })}
          ${campo("responsable_rut", "RUT del responsable", { requerido: true, extra: 'placeholder="12.345.678-5"' })}
          ${campo("fecha_limite", "Fecha límite de devolución", { tipo: "date", valor: sumarDias(7), requerido: true, extra: `min="${hoyIso()}"` })}
          ${selector("condicion", "Condición de la herramienta", [["BUENA", "Buena"], ["DESGASTE", "Con desgaste"]])}
          ${campo("observaciones", "Observaciones", { ancho: true })}
          ${firmaHtml("Firma del responsable de obra")}
        </div>
        <div class="pie-form"><button class="boton boton--principal" type="submit">Registrar entrega firmada</button>
          <a class="boton" href="#/prestamos">Volver sin registrar</a></div>
      </form>`,
    montar(nodo) {
      const form = nodo.querySelector("#form-entrega");
      const firma = activarFirma(form.querySelector("[data-firma]"));
      const salida = form.querySelector("#estado-contratista");
      const boton = form.querySelector('button[type="submit"]');
      form.querySelector('[name="contratista"]').addEventListener("change", (evento) => {
        const c = activos.find((x) => String(x.id) === evento.target.value);
        salida.hidden = !c;
        boton.disabled = false;
        if (!c) return;
        salida.className = "aviso-campo";
        if (c.bloqueado) {
          salida.classList.add("aviso-campo--error");
          salida.textContent = `${c.razon_social} está bloqueado: ${c.motivo_bloqueo}. Registra sus devoluciones antes de entregarle herramientas.`;
          boton.disabled = true;
        } else {
          salida.classList.add("aviso-campo--ok");
          salida.textContent = `${c.razon_social} puede recibir herramientas. Préstamos abiertos: ${c.prestamos_activos}.`;
        }
      });
      enviarFormulario(form, async (datos) => {
        const trazo = firma.valor();
        if (!trazo) return;
        const cuerpo = Object.fromEntries(datos);
        cuerpo.firma = trazo;
        const prestamo = await pedir("/api/v1/prestamos/", { metodo: "POST", datos: cuerpo });
        avisar(`Entrega ${prestamo.numero} registrada con firma.`);
        ir(`#/prestamos/${prestamo.id}`);
      });
    },
  };
}

async function vistaDevolucion(id) {
  const p = await pedir(`/api/v1/prestamos/${id}/`);
  if (p.fecha_devolucion) {
    avisar(`El préstamo ${p.numero} ya fue devuelto.`, "info");
    return vistaActa(id);
  }
  return {
    titulo: "Registrar devolución",
    html: html`
      <header class="cabecera"><div><a class="migas" href="#/prestamos">Préstamos</a>
        <h1>Registrar devolución de ${p.herramienta_codigo}</h1><p>Entregada a ${p.contratista_nombre} para la obra ${p.obra_nombre}.</p></div></header>
      <div class="columnas">
        <form class="hoja" id="form-devolucion" novalidate>
          <div class="bloque-error" data-errores hidden></div>
          <div class="campos">
            ${selector("condicion", "Condición al devolver", CONDICIONES)}
            ${campo("horas_uso", "Horas de uso durante el préstamo", { tipo: "number", valor: 0, requerido: true, extra: 'min="0" step="0.1"' })}
            ${campo("cargo_danos", "Cargo por daño o extravío (CLP)", { tipo: "number", ancho: true, extra: 'min="0" step="1"', ayuda: "Si se extravió y lo dejas vacío, se cobra el valor de reposición." })}
            ${areaTexto("observaciones", "Observaciones", "", "Obligatorias si la herramienta vuelve dañada o se extravió.")}
            ${campo("responsable_nombre", "Quién firma la devolución", { valor: p.responsable_nombre, requerido: true })}
            ${campo("responsable_rut", "RUT de quien firma", { valor: p.responsable_rut, requerido: true })}
            ${firmaHtml("Firma de quien devuelve")}
          </div>
          <div class="pie-form"><button class="boton boton--principal" type="submit">Registrar devolución firmada</button>
            <a class="boton" href="#/prestamos">Volver sin registrar</a></div>
        </form>
        <aside class="hoja"><h2>Cobro si se devuelve hoy</h2>
          <table class="desglose"><tbody>
            <tr><td>${plural(p.cobro.dias_cobrados, "día", "días")} a ${clp(p.tarifa_pactada)}</td><td class="numero">${clp(p.cobro.monto_arriendo)}</td></tr>
            <tr><td>Recargo por ${plural(p.cobro.dias_mora, "día", "días")} de mora</td><td class="numero">${clp(p.cobro.monto_recargo)}</td></tr>
            <tr class="total"><td>Total sin cargo por daño</td><td class="numero">${clp(p.cobro.monto_total)}</td></tr>
          </tbody></table>
          <p class="chico silencio" data-sep="arriba">Plazo pactado hasta el ${fecha(p.fecha_limite)}.</p>
        </aside>
      </div>`,
    montar(nodo) {
      const form = nodo.querySelector("#form-devolucion");
      const firma = activarFirma(form.querySelector("[data-firma]"));
      enviarFormulario(form, async (datos) => {
        const trazo = firma.valor();
        if (!trazo) return;
        const cuerpo = Object.fromEntries(datos);
        if (cuerpo.cargo_danos === "") cuerpo.cargo_danos = null;
        cuerpo.firma = trazo;
        await pedir(`/api/v1/prestamos/${id}/devolver/`, { metodo: "POST", datos: cuerpo });
        avisar(`Devolución de ${p.numero} registrada con firma.`);
        ir(`#/prestamos/${id}`);
      });
    },
  };
}

async function vistaActa(id) {
  const p = await pedir(`/api/v1/prestamos/${id}/`);
  const firma = (tipo) => p.firmas.find((f) => f.tipo === tipo);
  const bloqueFirma = (f, titulo) => f ? html`<div class="firma-acta">
      <img src="${f.imagen}" alt="Firma de ${f.nombre}">
      <p><strong>${titulo}:</strong> ${f.nombre}, ${f.rut}, ${fechaHora(f.fecha)}</p>
      <p class="huella">SHA-256 ${f.huella} ${f.integra ? "(verificada)" : html`<strong class="texto-rojo">(no coincide con los datos)</strong>`}</p>
    </div>` : "";
  return {
    titulo: `Acta ${p.numero}`,
    html: html`
      <header class="cabecera no-imprimir"><div><a class="migas" href="#/prestamos">Préstamos</a><h1>Acta ${p.numero}</h1></div>
        <div class="acciones">${!p.fecha_devolucion && puede("registrar_devolucion") ? html`<a class="boton boton--principal" href="#/prestamos/${p.id}/devolucion">Registrar devolución</a>` : ""}</div></header>
      <article class="acta">
        <dl class="datos">
          <div><dt>Herramienta</dt><dd>${p.herramienta_codigo}</dd></div>
          <div><dt>Contratista</dt><dd>${p.contratista_nombre}</dd></div>
          <div><dt>Obra</dt><dd>${p.obra_nombre}</dd></div>
          <div><dt>Responsable de obra</dt><dd>${p.responsable_nombre} (${p.responsable_rut})</dd></div>
          <div><dt>Entrega</dt><dd>${fechaHora(p.fecha_entrega)}</dd></div>
          <div><dt>Fecha límite</dt><dd>${fecha(p.fecha_limite)}</dd></div>
          ${p.fecha_devolucion ? html`<div><dt>Devolución</dt><dd>${fechaHora(p.fecha_devolucion)}</dd></div>
            <div><dt>Horas de uso</dt><dd>${horas(p.horas_uso)}</dd></div>` : ""}
        </dl>
        <h2>${p.fecha_devolucion ? "Cobro" : "Cobro estimado a hoy"}</h2>
        <table class="desglose"><tbody>
          <tr><td>${plural(p.cobro.dias_cobrados, "día", "días")} a ${clp(p.tarifa_pactada)}</td><td class="numero">${clp(p.cobro.monto_arriendo)}</td></tr>
          <tr><td>Recargo por ${plural(p.cobro.dias_mora, "día", "días")} de mora</td><td class="numero">${clp(p.cobro.monto_recargo)}</td></tr>
          <tr><td>Cargo por daño o extravío</td><td class="numero">${clp(p.cobro.cargo_danos)}</td></tr>
          <tr class="total"><td>Total</td><td class="numero">${clp(p.cobro.monto_total)}</td></tr>
        </tbody></table>
        <h2>Firmas</h2>
        <div class="firmas">${bloqueFirma(firma("ENTREGA"), "Entrega")}${bloqueFirma(firma("DEVOLUCION"), "Devolución")}</div>
      </article>`,
  };
}

/* ------------------------------------------------------------ alertas */

async function vistaAlertas() {
  const datos = await pedir("/api/v1/alertas/?abiertas=1&page_size=100");
  return {
    titulo: "Alertas",
    html: html`
      <header class="cabecera"><div><h1>Alertas</h1><p>Una alerta se cierra sola cuando su causa desaparece, por ejemplo al registrar la devolución.</p></div>
        ${puede("atender_alerta") ? html`<button class="boton" type="button" data-procesar>Revisar ahora</button>` : ""}</header>
      <section class="hoja">
        ${datos.results.length ? html`<div class="tabla-marco"><table class="apilable">
          <thead><tr><th>Alerta</th><th>Nivel</th><th>Creada</th><th>Revisión</th><th></th></tr></thead>
          <tbody>${datos.results.map((a) => html`<tr>
            <td data-etiqueta="Alerta">${a.mensaje}</td>
            <td data-etiqueta="Nivel"><span class="estado ${a.nivel === "CRITICO" ? "estado--rojo" : "estado--ambar"}">${a.nivel === "CRITICO" ? "Crítico" : "Aviso"}</span></td>
            <td data-etiqueta="Creada">${fechaHora(a.creada)}</td>
            <td data-etiqueta="Revisión">${a.atendida_en ? "Revisada" : "Pendiente"}</td>
            <td class="acciones-celda">${!a.atendida_en && puede("atender_alerta") ? html`<button class="boton boton--chico" type="button" data-atender="${a.id}">Marcar revisada</button>` : ""}</td>
          </tr>`)}</tbody></table></div>`
          : html`<p class="vacio">No hay alertas abiertas.</p>`}
      </section>`,
    montar(nodo) {
      nodo.addEventListener("click", async (evento) => {
        const boton = evento.target.closest("button");
        if (!boton) return;
        try {
          if (boton.dataset.atender) {
            await pedir(`/api/v1/alertas/${boton.dataset.atender}/atender/`, { metodo: "POST" });
            avisar("Alerta marcada como revisada.");
          } else if (boton.hasAttribute("data-procesar")) {
            const r = await pedir("/api/v1/alertas/procesar/", { metodo: "POST" });
            avisar(`Revisión terminada: ${r.alertas_nuevas} alertas nuevas y ${r.contratistas_bloqueados} bloqueos.`);
          } else {
            return;
          }
        } catch (error) {
          avisar(error.message, "error");
        }
        mostrarRuta();
      });
    },
  };
}

mostrarRuta();
