'use strict';
// Reserva de citas: ventana y calendario a la vista. Los datos salen de reserva.json, que el generador (templates/reserva.js) pone en el
// atributo data-config de la ventana.
// SIMULACIÓN si la ventana lleva data-reserva-simulada (la vista previa del panel): no envía nada, no guarda nada y no se conecta con Google.
// Sin esa marca habla con el programa de Google (reserva-google/) en la dirección de data-url.
(function () {
  // ---------- Cálculo de huecos (sin navegador: lo usa también scripts/probar-reserva.js) ----------
  // Las fechas se manejan como texto AAAA-MM-DD para que la zona horaria del visitante no las mueva de día.
  const aMin = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
  const aHora = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const sumar = (f, n) => new Date(Date.parse(f + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const diaSemana = (f) => new Date(f + 'T00:00:00Z').getUTCDay() || 7; // 1 = lunes … 7 = domingo

  // Fecha y hora actuales en la península, esté donde esté el visitante
  function ahoraMadrid(d) {
    const p = {};
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d || new Date()).forEach((x) => { p[x.type] = x.value; });
    return { fecha: p.year + '-' + p.month + '-' + p.day, min: Number(p.hour) * 60 + Number(p.minute) };
  }

  // Horas de inicio de un día. Hueco = llamada + margen; la llamada tiene que terminar dentro de la franja.
  function huecos(fecha, c, ahora) {
    if (c.periodosBloqueados.some((p) => fecha >= p.desde && fecha <= p.hasta)) return [];
    if (!c.dias.includes(diaSemana(fecha)) || c.diasBloqueados.includes(fecha) || fecha > sumar(ahora.fecha, c.semanasVista * 7)) return [];
    const paso = c.duracionLlamada + c.margen;
    if (!(c.duracionLlamada > 0) || !(c.margen >= 0)) return [];
    const desdeHoy = (Date.parse(fecha) - Date.parse(ahora.fecha)) / 6e4; // minutos entre hoy a las 00:00 y ese día
    const salida = [];
    for (const f of c.franjas) {
      for (let m = aMin(f.desde); m + c.duracionLlamada <= aMin(f.hasta); m += paso) {
        if (desdeHoy + m >= ahora.min + c.antelacionHoras * 60) salida.push(aHora(m));
      }
    }
    return salida.sort();
  }

  if (typeof module !== 'undefined') { module.exports = { huecos, ahoraMadrid, sumar }; return; }

  // ---------- Con quién se habla ----------
  const dlg = document.getElementById('reserva');
  const c = JSON.parse(dlg.dataset.config);
  const simulada = 'reservaSimulada' in dlg.dataset || !dlg.dataset.url;

  // Todas las horas que permiten las reglas de Paula, sin saber cuáles están ocupadas
  function horasDeLasReglas() {
    const ahora = ahoraMadrid(), horas = {};
    for (let i = 0; i <= c.semanasVista * 7; i++) { const f = sumar(ahora.fecha, i), hs = huecos(f, c, ahora); if (hs.length) horas[f] = hs; }
    return horas;
  }
  // Las mismas respuestas que el programa de Google, calculadas aquí con las reglas de la página
  const ficticio = {
    consultar: () => Promise.resolve({ ok: true, abierta: true, automatica: c.confirmacionAutomatica, horas: horasDeLasReglas(), testigo: '' }),
    reservar: () => Promise.resolve({ ok: true, estado: c.confirmacionAutomatica ? 'confirmada' : 'pendiente' }),
  };
  // Sin cookies y con el JSON como texto simple: así el navegador no hace una consulta previa que Google no contesta
  function pedir(segundos, opciones) {
    const corte = new AbortController(), reloj = setTimeout(() => corte.abort(), segundos * 1000);
    return fetch(dlg.dataset.url, Object.assign({ credentials: 'omit', referrerPolicy: 'no-referrer', signal: corte.signal }, opciones))
      .then((r) => { if (!r.ok) throw new Error('respuesta ' + r.status); return r.json(); }).finally(() => clearTimeout(reloj));
  }
  const google = {
    consultar: () => pedir(10),
    reservar: (d) => pedir(40, { method: 'POST', body: JSON.stringify(d) }),
  };
  const servicio = simulada ? ficticio : google;

  // ---------- Calendario ----------
  // Los textos los escribe Paula en el panel: se escapan siempre antes de pintarlos
  const escapar = (s) => String(s).replace(/[&<>"]/g, (y) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[y]));
  const x = (k) => escapar(c.textos[k]);
  // «política de privacidad» se enlaza cuando la página exista (data-privacidad)
  const legal = (k) => (dlg.dataset.privacidad ? x(k).replace(/política de privacidad/i, (y) => `<a href="${escapar(dlg.dataset.privacidad)}" target="_blank" rel="noopener">${y}</a>`) : x(k));
  const zona = (clase) => (x('zona') ? `<p${clase}>${x('zona')}</p>` : '');
  const wa = document.querySelector('[data-wa-flotante]');
  const formato = (f, o) => new Date(f + 'T00:00:00Z').toLocaleDateString('es-ES', Object.assign({ timeZone: 'UTC' }, o));
  const largo = (f) => formato(f, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

  // Un calendario dentro de «agenda». Hay uno en la ventana y otro por cada apartado «Calendario de reserva» de la página
  // (seccion): comparten reglas y textos, pero cada uno lleva su propio día, hora y formulario.
  function crearAgenda(agenda, { seccion = null, indicacion = null } = {}) {
    const tarifa = agenda.querySelector('.rc-tarifa'); // desplegable opcional del apartado
    // paso: buscando | sinConexion | cerrada | calendario | datos | hecha
    const idError = seccion ? 'rc-error-pagina' : 'rc-error'; // la ventana y el apartado pueden enseñar el formulario a la vez
    let comprobadas = !seccion, comprobando = false; // ¿las horas vienen ya de Google?
    let paso = 'buscando', horas = {}, meses = [], mes = 0, dia = '', hora = '', automatica = true, testigo = '', numero = '', aviso = '', enviando = false, error = null;
    const vacios = () => ({ nombre: '', correo: '', telefono: '', mayor: false });
    let datos = vacios();

    function ponerHoras(h) { horas = h; meses = [...new Set(Object.keys(h).sort().map((f) => f.slice(0, 7)))]; mes = 0; dia = ''; hora = ''; }
    function leer(r) {
      if (!r.ok) throw new Error(r.error);
      ponerHoras(r.abierta ? r.horas : {});
      automatica = r.automatica !== false; testigo = r.testigo;
      paso = r.abierta ? 'calendario' : 'cerrada';
    }
    function buscar(foco) {
      paso = 'buscando'; aviso = ''; pintar(foco);
      return servicio.consultar().then(leer).then(() => { comprobadas = true; }).catch(() => { paso = 'sinConexion'; }).then(() => pintar(foco));
    }
    // Apartado de la página: el calendario se pinta con las reglas de Paula, sin conectarse con nadie. A Google solo se le
    // pregunta cuando la persona pulsa un día: la política de cookies dice que no hay conexión si no se usa la reserva.
    function comprobar() {
      comprobando = true;
      return servicio.consultar().then((r) => {
        const d = dia, m = meses[mes];
        leer(r); comprobadas = true;
        if (horas[d]) dia = d; // si ese día se ha llenado, queda sin elegir y desactivado
        mes = Math.max(0, meses.indexOf(m));
      }).catch(() => { paso = 'sinConexion'; }).then(() => {
        comprobando = false;
        pintar(agenda.contains(document.activeElement) ? `[data-dia="${dia}"]` : '');
      });
    }
    // Número de la solicitud: si se corta la conexión y se reintenta con el mismo, Google no crea otra cita
    function numeroNuevo() { return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); }

    // Las mismas reglas que aplica el programa de Google (leerDatos_)
    const REGLAS = {
      nombre: (v) => /^[\p{L}][\p{L}\p{M} .'’-]{0,59}$/u.test(v) && !/\.[^ ]/.test(v),
      correo: (v) => v.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(v),
      telefono: (v) => !v || /^\+?[0-9 ()-]{6,20}$/.test(v),
    };
    function revisar() {
      for (const k of ['nombre', 'correo', 'telefono']) if (!REGLAS[k](datos[k].replace(/ +/g, ' ').trim())) return { campo: k, texto: { nombre: 'faltaNombre', correo: 'faltaCorreo', telefono: 'faltaTelefono' }[k] };
      return datos.mayor ? null : { campo: 'mayor', texto: 'faltaCasillas' };
    }

    async function enviar() {
      if (enviando) return;
      error = revisar();
      if (error) { pintar(`[name="${error.campo}"]`); return; }
      enviando = true; pintar('.rc-elegido');
      numero = numero || numeroNuevo();
      const mandar = () => servicio.reservar(Object.assign({ id: numero, fecha: dia, hora, web: agenda.querySelector('[name="web"]').value, testigo }, datos));
      let r;
      try {
        r = await mandar();
        if (r.error === 'repetir') { // el permiso de la página ha caducado o hay otra reserva en marcha: se pide otro y se reintenta una vez
          const n = await servicio.consultar();
          if (n.testigo) testigo = n.testigo;
          await esperar(4000); // Google no admite un permiso recién dado
          r = await mandar();
        }
      } catch (e) { r = { error: 'conexion' }; }
      enviando = false;
      let foco = '.rc-hecha';
      if (r.ok) { paso = 'hecha'; automatica = r.estado === 'confirmada'; numero = ''; datos = vacios(); }
      else if (r.error === 'ocupada') { ponerHoras(r.horas || {}); numero = ''; paso = 'calendario'; aviso = 'ocupada'; foco = '.rc-aviso'; }
      else if (r.error === 'noSePuede' || r.error === 'cerrada') { numero = ''; paso = 'cerrada'; foco = '.rc-vacio'; }
      else if (r.error === 'datos') { error = { campo: 'nombre', texto: 'faltaNombre' }; foco = '[name="nombre"]'; }
      else { if (r.error === 'fallo') numero = ''; error = { texto: 'sinConexion', wa: true }; foco = '.rc-error'; } // con la conexión cortada se conserva el número
      pintar(foco);
    }

    const botonHora = (h) => `<button type="button" data-hora="${h}" aria-pressed="${h === hora}">${h}</button>`;
    const whatsapp = () => (dlg.dataset.waTexto ? `<p><a class="rc-whatsapp" href="${escapar(dlg.dataset.wa)}" target="_blank" rel="noopener">${escapar(dlg.dataset.waTexto)}</a></p>` : '');
    const casilla = (k, texto) => `<label class="rc-casilla"><input type="checkbox" name="${k}" ${datos[k] ? 'checked' : ''} ${error && error.texto === 'faltaCasillas' && !datos[k] ? 'aria-invalid="true" aria-describedby="${idError}"' : ''}><span>${x(texto)}</span></label>`;
    const campo = (k, tipo, completar) => `<label class="rc-campo"><span>${x(k)}</span><input name="${k}" type="${tipo}" autocomplete="${completar}" maxlength="${k === 'nombre' ? 60 : k === 'telefono' ? 20 : 254}" value="${escapar(datos[k])}" ${k === 'telefono' ? '' : 'required'} ${error && error.campo === k ? 'aria-invalid="true" aria-describedby="${idError}"' : ''}></label>`;

    function pintarCalendario() {
      if (!meses.length) return `<p class="rc-vacio" tabindex="-1">${x('sinHoras')}</p>${whatsapp()}`;
      const m = meses[mes], primero = m + '-01', titulo = formato(primero, { month: 'long', year: 'numeric' });
      let h = `<div class="rc-mes"><button type="button" data-mes="-1" aria-label="Mes anterior" ${mes ? '' : 'disabled'}>‹</button>
        <strong aria-live="polite">${titulo[0].toUpperCase() + titulo.slice(1)}</strong>
        <button type="button" data-mes="1" aria-label="Mes siguiente" ${mes < meses.length - 1 ? '' : 'disabled'}>›</button></div>
        <div class="rc-dias">${[...'LMXJVSD'].map((d) => `<span aria-hidden="true">${d}</span>`).join('')}${'<i></i>'.repeat(diaSemana(primero) - 1)}`;
      for (let f = primero; f.slice(0, 7) === m; f = sumar(f, 1)) {
        h += `<button type="button" data-dia="${f}" aria-label="${largo(f)}" aria-pressed="${f === dia}" ${horas[f] ? '' : 'disabled'}>${Number(f.slice(8))}</button>`;
      }
      h += `</div>${zona(' class="rc-zona"')}
        <p class="rc-elegido" role="status">${dia ? largo(dia) + (hora ? ' · ' + hora : '') : x('seleccionaDia')}</p>`;
      if (dia && comprobando) h += `<p class="rc-buscando">${x('buscando')}</p>`;
      else if (dia) {
        const hs = horas[dia];
        for (const [nombre, lista] of [[x('manana'), hs.filter((y) => y < '14:00')], [x('tarde'), hs.filter((y) => y >= '14:00')]]) {
          if (lista.length) h += `<div class="rc-horas" role="group" aria-label="${nombre}"><span>${nombre}</span><div>${lista.map(botonHora).join('')}</div></div>`;
        }
      }
      return h + `<button type="button" class="btn btn-primary rc-confirmar" data-continuar ${hora ? '' : 'disabled'}>${seccion && seccion.dataset.boton ? escapar(seccion.dataset.boton) : x('continuar')}</button>`;
    }
    // «web» es una trampa para programas automáticos: las personas ni lo ven ni llegan con el teclado
    function pintarDatos() {
      return `<form class="rc-form" novalidate>
        <p class="rc-elegido" tabindex="-1">${largo(dia)} · ${hora}</p>
        <button type="button" class="rc-cambiar" data-cambiar ${enviando ? 'disabled' : ''}>${x('cambiarHora')}</button>
        <fieldset ${enviando ? 'disabled' : ''}>${campo('nombre', 'text', 'name')}${campo('correo', 'email', 'email')}${campo('telefono', 'tel', 'tel')}
        <div class="rc-trampa" aria-hidden="true"><input name="web" tabindex="-1" autocomplete="off"></div>
        ${casilla('mayor', 'casillaMayor')}</fieldset>
        <p class="rc-legal">${legal('privacidad')}</p>
        <div class="rc-error" id="${idError}" role="alert" tabindex="-1">${error ? x(error.texto) + (error.wa ? whatsapp() : '') : ''}</div>
        <button type="submit" class="btn btn-primary rc-confirmar" ${enviando ? 'disabled' : ''}>${enviando ? x('enviando') : automatica ? x('confirmar') : x('solicitar')}</button></form>`;
    }

    function pintar(foco) {
      let h = simulada ? '<p class="rc-sim">Simulación · No se crea ninguna reserva real</p>' : '';
      if (paso === 'buscando') h += `<p class="rc-vacio" role="status">${x('buscando')}</p>`;
      if (paso === 'sinConexion') h += `<p class="rc-vacio" role="alert" tabindex="-1">${x('sinConexion')}</p><p><button type="button" class="btn btn-secondary" data-reintentar>${x('reintentar')}</button></p>${whatsapp()}`;
      if (paso === 'cerrada') h += `<p class="rc-vacio" role="alert" tabindex="-1">${x('noSePuede')}</p>${whatsapp()}`;
      if (paso === 'calendario') h += (aviso ? `<p class="rc-aviso" role="alert" tabindex="-1">${x('ocupada')}</p>` : '') + pintarCalendario();
      if (paso === 'datos') h += pintarDatos();
      if (paso === 'hecha') {
        const texto = automatica ? x('hechaTexto') : x('pedidaTexto');
        h += `<div class="rc-hecha" tabindex="-1" role="status"><h3>${automatica ? x('hechaTitulo') : x('pedidaTitulo')}</h3><p><strong>${largo(dia)}<br>${hora}</strong></p>${zona('')}
          ${texto ? `<p>${texto}</p>` : ''}
          ${seccion ? '' : `<button type="button" class="btn btn-secondary" data-fin>${x('cerrar')}</button>`}</div>`;
      }
      agenda.innerHTML = h;
      const seguir = agenda.querySelector('[data-continuar]');
      if (tarifa && seguir) seguir.before(tarifa); // es siempre el mismo elemento: si estaba desplegado, sigue desplegado
      if (indicacion) indicacion.hidden = paso === 'hecha' || paso === 'cerrada'; // «Elige el día y la hora» ya no viene al caso
      if (!foco || (!seccion && !dlg.open)) return;
      const e = agenda.querySelector(foco + ':not(:disabled)') || agenda.querySelector('.rc-dias button:enabled') || agenda.querySelector('.rc-vacio');
      if (e) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest' }); }
      if (paso === 'calendario' && dia) {
        const hs = agenda.querySelectorAll('.rc-horas'), sig = seguir;
        if (hora) sig.scrollIntoView({ block: 'nearest' }); else if (hs.length) hs[hs.length - 1].scrollIntoView({ block: 'nearest' });
      }
    }

    agenda.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.type === 'submit') return;
      const d = b.dataset;
      let foco = '';
      if ('fin' in d) { dlg.close(); return; } // sin «reservar otra»: solo se admite una llamada pendiente por persona
      if ('reintentar' in d) { buscar('.rc-dias button'); return; }
      if (d.mes) { mes += Number(d.mes); dia = ''; hora = ''; foco = `[data-mes="${d.mes}"]`; }
      if (d.dia) { dia = d.dia; hora = ''; aviso = ''; foco = `[data-dia="${dia}"]`; }
      if (d.hora) { hora = d.hora; foco = `[data-hora="${hora}"]`; }
      if ('continuar' in d) { paso = 'datos'; error = null; foco = '[name="nombre"]'; }
      if ('cambiar' in d) { paso = 'calendario'; numero = ''; foco = `[data-hora="${hora}"]`; }
      if (d.dia && !comprobadas && !comprobando) comprobar();
      pintar(foco);
    });
    agenda.addEventListener('input', (e) => { const i = e.target; if (i.name in datos) datos[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
    agenda.addEventListener('submit', (e) => { e.preventDefault(); enviar(); });

    if (seccion) { ponerHoras(horasDeLasReglas()); automatica = c.confirmacionAutomatica; paso = 'calendario'; pintar(); }
    return { empezar() { if (!enviando) buscar(); } }; // si se cerró a mitad de un envío, se sigue viendo ese envío
  }

  document.querySelectorAll('[data-reserva-en-linea]').forEach((seccion) => crearAgenda(seccion.querySelector('.rc-agenda'), { seccion }));

  // ---------- Ventana ----------
  let origen;
  const ventana = crearAgenda(dlg.querySelector('.rc-agenda'), { indicacion: dlg.querySelector('.rc-indicacion') }); // sin indicación si Paula deja vacío ese texto
  function abrir(b) {
    if (dlg.open) return;
    origen = b;
    // Una ventana modal tapa e inutiliza todo lo de fuera. El botón de WhatsApp se mete dentro
    // mientras está abierta, para que siga visible y se pueda pulsar (petición de Paula).
    if (wa) dlg.append(wa);
    document.documentElement.classList.add('rc-abierta');
    dlg.showModal();
    dlg.scrollTop = 0;
    ventana.empezar();
  }
  document.querySelectorAll('[data-reservar]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); abrir(b); }));
  if (location.hash === '#reserva') abrir(null); // enlace directo: …/index.html#reserva (lo usa la página «Tu cita»)
  dlg.querySelector('[data-cerrar]').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  // Con la burbuja de WhatsApp abierta, Escape cierra solo la burbuja
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && wa && wa.querySelector('.wa-chat').getAttribute('aria-hidden') === 'false') e.preventDefault();
  }, true);
  dlg.addEventListener('close', () => {
    if (wa) document.body.append(wa);
    document.documentElement.classList.remove('rc-abierta');
    if (origen) origen.focus({ preventScroll: true });
  });
})();
