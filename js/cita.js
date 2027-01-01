'use strict';
// Página «Tu cita» (cita.html): la abren los enlaces de los correos de la reserva para aceptar, rechazar o cancelar.
// Está en la web y no en Google porque Google falla al abrir sus páginas en un navegador con varias cuentas iniciadas.
// El número de cita y su firma van detrás de «#»: el navegador no los envía a ningún servidor al abrir la página.
// Abrir el enlace NO cambia nada: solo actúa el botón. Con data-reserva-simulada no se conecta con nadie.
(function () {
  const seccion = document.querySelector('[data-cita]');
  const zona = seccion.querySelector('.rc-cita');
  const simulada = 'reservaSimulada' in seccion.dataset || !seccion.dataset.url;
  const BOTONES = { aceptar: 'Aceptar', rechazar: 'Rechazar', cancelar: 'Cancelar la llamada' };
  const NO_SIRVE = 'Este enlace ya no sirve: la cita ha pasado, se ha cancelado o el enlace no es correcto.';
  let cita = null, turno = 0;

  // Sin cookies ni cuentas: por eso no le afecta qué cuentas de Google tenga abiertas quien pulsa el enlace
  function pedir(accion) {
    const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), 40000);
    return fetch(seccion.dataset.url, { method: 'POST', body: JSON.stringify(Object.assign({}, cita, accion ? { accion } : {})), credentials: 'omit', referrerPolicy: 'no-referrer', signal: corte.signal })
      .then((r) => { if (!r.ok) throw new Error('respuesta ' + r.status); return r.json(); })
      .then((r) => { if (!r.ok) throw new Error(r.error); return r; }).finally(() => clearTimeout(reloj));
  }

  // Todo se pone como texto, nunca como HTML
  function pintar(mensaje, cuando, botones) {
    zona.textContent = '';
    if (cuando) { const p = document.createElement('p'), f = document.createElement('strong'); f.textContent = cuando; p.append(f, document.createElement('br'), 'Hora peninsular'); zona.append(p); }
    if (mensaje) { const p = document.createElement('p'); p.textContent = mensaje; zona.append(p); }
    if (botones) {
      const fila = document.createElement('div'); fila.className = 'btn-row';
      botones.forEach(([texto, alPulsar], i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + (i ? 'btn-secondary' : 'btn-primary'); b.textContent = texto; b.addEventListener('click', alPulsar); fila.append(b); });
      zona.append(fila);
    }
  }
  // Tras un corte se vuelve a preguntar cómo está la cita; la acción no se repite sola
  const sinConexion = () => pintar('No se ha podido conectar. Comprueba tu conexión y vuelve a intentarlo.', '', [['Volver a intentarlo', ver]]);

  function ver() {
    const m = /^#([0-9a-f]{32})\.(paula|persona)\.([0-9a-f]{40})$/.exec(location.hash), mio = ++turno;
    if (!m || simulada) { pintar(NO_SIRVE); return; }
    cita = { cita: m[1], rol: m[2], t: m[3] };
    pintar('Un momento…');
    pedir().then((r) => {
      if (mio !== turno) return; // mientras tanto se ha abierto otro enlace en la misma pestaña
      const lista = r.acciones.filter((a) => BOTONES[a]);
      if (!lista.length) { pintar(NO_SIRVE); return; }
      pintar('', r.cuando, lista.map((a) => [BOTONES[a], () => hacer(a, r.cuando)]));
    }).catch(() => { if (mio === turno) sinConexion(); });
  }
  function hacer(accion, cuando) {
    const mio = ++turno;
    pintar('Un momento…', cuando);
    pedir(accion).then((r) => { if (mio === turno) pintar(r.texto, cuando); }).catch(() => { if (mio === turno) sinConexion(); });
  }

  addEventListener('hashchange', ver); // otro enlace en la misma pestaña no recarga la página
  ver();
})();
