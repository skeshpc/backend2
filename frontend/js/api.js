/* Cliente de la API: JSON sobre HTTP con autenticación JWT.
 *
 * El token de acceso (15 min) vive solo en memoria, así no queda en el disco ni lo puede leer
 * otra pestaña. El de renovación (8 h) va en sessionStorage, que se borra al cerrar la pestaña.
 * Cuando el acceso vence, se renueva una sola vez y se repite la solicitud.
 */
const API = ((window.BUILDCORP_CONFIG && window.BUILDCORP_CONFIG.API_URL) || "").replace(/\/$/, "");
const CLAVE_RENOVACION = "buildcorp.renovacion";

let acceso = null;
let renovando = null;

export const urlApi = API;

export class ErrorApi extends Error {
  constructor(estado, datos) {
    super(mensajeDeError(estado, datos));
    this.estado = estado;
    this.datos = datos || {};
  }
}

function mensajeDeError(estado, datos) {
  if (estado === 0) return "No se pudo conectar con la API. Si enviaste muchas solicitudes seguidas, espera unos segundos e inténtalo de nuevo.";
  if (estado === 429) return "Demasiadas solicitudes seguidas. Espera unos segundos e inténtalo de nuevo.";
  if (datos && typeof datos.detail === "string") return datos.detail;
  if (datos && datos.non_field_errors) return datos.non_field_errors.join(" ");
  if (estado === 403) return "Tu rol no permite esta acción.";
  if (estado === 404) return "El registro no existe.";
  if (estado >= 500) return "El servidor no pudo completar la acción. Inténtalo de nuevo.";
  return "Revisa los datos marcados.";
}

function leerRenovacion() {
  try { return sessionStorage.getItem(CLAVE_RENOVACION); } catch (e) { return null; }
}

function guardarRenovacion(valor) {
  try {
    if (valor) sessionStorage.setItem(CLAVE_RENOVACION, valor);
    else sessionStorage.removeItem(CLAVE_RENOVACION);
  } catch (e) { /* sin almacenamiento: la sesión dura lo que dure la página */ }
}

export function haySesion() {
  return Boolean(acceso || leerRenovacion());
}

function olvidarSesion() {
  acceso = null;
  guardarRenovacion(null);
}

async function enviar(ruta, opciones) {
  try {
    return await fetch(API + ruta, opciones);
  } catch (e) {
    // Error de red o respuesta sin permiso CORS, como el 429 que genera API Gateway.
    throw new ErrorApi(0, null);
  }
}

async function leerCuerpo(respuesta) {
  const texto = await respuesta.text();
  if (!texto) return null;
  try { return JSON.parse(texto); } catch (e) { return { detail: texto.slice(0, 200) }; }
}

function renovarAcceso() {
  // Una sola renovación a la vez: el token usado queda en lista negra, repetirlo cerraría la sesión.
  if (!renovando) {
    renovando = (async () => {
      const renovacion = leerRenovacion();
      if (!renovacion) return false;
      const respuesta = await enviar("/api/v1/auth/token/refresh/", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ refresh: renovacion }),
      });
      if (!respuesta.ok) { olvidarSesion(); return false; }
      const datos = await respuesta.json();
      acceso = datos.access;
      if (datos.refresh) guardarRenovacion(datos.refresh);
      return true;
    })().finally(() => { renovando = null; });
  }
  return renovando;
}

export async function ingresar(usuario, clave) {
  // Sin barra final: es la ruta de API Gateway con el límite más estricto (2 por segundo).
  const respuesta = await enviar("/api/v1/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ username: usuario, password: clave }),
  });
  const datos = await leerCuerpo(respuesta);
  if (!respuesta.ok) {
    if (respuesta.status === 401) throw new ErrorApi(401, { detail: "El usuario o la contraseña no coinciden." });
    throw new ErrorApi(respuesta.status, datos);
  }
  acceso = datos.access;
  guardarRenovacion(datos.refresh);
}

export async function salir() {
  const renovacion = leerRenovacion();
  if (renovacion && acceso) {
    try { await pedir("/api/v1/auth/logout/", { metodo: "POST", datos: { refresh: renovacion } }); } catch (e) { /* se cierra igual */ }
  }
  olvidarSesion();
}

/* pedir("/api/v1/herramientas/", { metodo: "POST", datos: {...} }) o { formulario: FormData } */
export async function pedir(ruta, { metodo = "GET", datos, formulario } = {}, reintentar = true) {
  if (!acceso && leerRenovacion()) await renovarAcceso();
  const cabeceras = { Accept: "application/json" };
  if (acceso) cabeceras.Authorization = `Bearer ${acceso}`;
  let cuerpo;
  if (formulario) {
    cuerpo = formulario;
  } else if (datos !== undefined) {
    cabeceras["Content-Type"] = "application/json";
    cuerpo = JSON.stringify(datos);
  }
  const respuesta = await enviar(ruta, { method: metodo, headers: cabeceras, body: cuerpo });
  if (respuesta.status === 401 && reintentar && leerRenovacion()) {
    acceso = null;
    if (await renovarAcceso()) return pedir(ruta, { metodo, datos, formulario }, false);
  }
  if (respuesta.status === 401) {
    olvidarSesion();
    window.dispatchEvent(new Event("buildcorp:sesion-vencida"));
  }
  const resultado = await leerCuerpo(respuesta);
  if (!respuesta.ok) throw new ErrorApi(respuesta.status, resultado);
  return resultado;
}

export async function todos(ruta) {
  const separador = ruta.includes("?") ? "&" : "?";
  const datos = await pedir(`${ruta}${separador}page_size=100`);
  return Array.isArray(datos) ? datos : datos.results;
}
