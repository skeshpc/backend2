/* Recuadro de firma: captura el trazo con mouse, lápiz o dedo y lo entrega como PNG. */
export function activarFirma(zona) {
  const lienzo = zona.querySelector("canvas");
  const aviso = zona.querySelector("[data-firma-aviso]");
  const ctx = lienzo.getContext("2d");
  let dibujando = false;
  let trazos = 0;
  let anterior = null;

  function ajustar() {
    const caja = lienzo.getBoundingClientRect();
    const escala = Math.min(window.devicePixelRatio || 1, 2);
    lienzo.width = Math.round(caja.width * escala);
    lienzo.height = Math.round(caja.height * escala);
    ctx.setTransform(escala, 0, 0, escala, 0, 0);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#17231f";
    ctx.fillStyle = "#17231f";
    trazos = 0;
    zona.classList.remove("firma--con-trazo");
  }

  function posicion(evento) {
    const caja = lienzo.getBoundingClientRect();
    return { x: evento.clientX - caja.left, y: evento.clientY - caja.top };
  }

  lienzo.addEventListener("pointerdown", (evento) => {
    evento.preventDefault();
    lienzo.setPointerCapture(evento.pointerId);
    dibujando = true;
    anterior = posicion(evento);
    trazos += 1;
    zona.classList.add("firma--con-trazo");
    zona.classList.remove("firma--error");
    aviso.textContent = "";
    ctx.beginPath();
    ctx.arc(anterior.x, anterior.y, 1.2, 0, Math.PI * 2);
    ctx.fill();
  });
  lienzo.addEventListener("pointermove", (evento) => {
    if (!dibujando) return;
    evento.preventDefault();
    const actual = posicion(evento);
    ctx.beginPath();
    ctx.moveTo(anterior.x, anterior.y);
    ctx.lineTo(actual.x, actual.y);
    ctx.stroke();
    anterior = actual;
  });
  const terminar = () => { dibujando = false; };
  lienzo.addEventListener("pointerup", terminar);
  lienzo.addEventListener("pointercancel", terminar);
  zona.querySelector("[data-firma-limpiar]").addEventListener("click", ajustar);
  ajustar();

  return {
    valor() {
      if (!trazos) {
        zona.classList.add("firma--error");
        aviso.textContent = "Falta la firma. Pide al responsable que firme en el recuadro.";
        zona.scrollIntoView({ behavior: "smooth", block: "center" });
        return null;
      }
      return lienzo.toDataURL("image/png");
    },
  };
}
