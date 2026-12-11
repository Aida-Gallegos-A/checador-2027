// Codiwork · sitio de venta. Todo el contenido está en el HTML; esto solo lo enriquece.
(function () {
  "use strict";

  var cfg = window.__CODIWORK__ || {};
  var app = String(cfg.app || "").replace(/\/$/, "");
  var whatsapp = String(cfg.whatsapp || "").replace(/\D/g, "");
  var REFORMA = new Date("2027-01-01T00:00:00-06:00");
  var UMA_MINIMA = 29000; // 250 UMA con la UMA de 2026, redondeado

  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var pesos = function (n) { return "$" + Math.round(n).toLocaleString("es-MX"); };
  function safe(fn, nombre) { try { fn(); } catch (e) { console.warn("[" + nombre + "]", e); } }

  document.documentElement.classList.add("js");

  /** Botones de WhatsApp: si hay número configurado, abren el chat con un mensaje listo. */
  function initWhatsapp() {
    if (!whatsapp) return;
    $$("[data-wa]").forEach(function (a) {
      a.href = "https://wa.me/" + whatsapp + "?text=" + encodeURIComponent(a.getAttribute("data-wa"));
      a.target = "_blank";
      a.rel = "noopener";
    });
    $$("[data-sin-wa]").forEach(function (el) { el.classList.remove("oculto"); });
  }

  /** Enlaces a la app (aviso de privacidad, entrar). Sin dirección configurada se ocultan. */
  function initEnlacesApp() {
    $$("[data-app-href]").forEach(function (a) {
      if (app) a.href = app + a.getAttribute("data-app-href");
      else if (!a.closest(".acepto")) a.parentElement.classList.add("oculto");
    });
  }

  function initNav() {
    var nav = $("[data-nav]");
    if (!nav) return;
    var revisar = function () { nav.classList.toggle("solida", window.scrollY > 40); };
    revisar();
    window.addEventListener("scroll", revisar, { passive: true });
  }

  /** Aparición al hacer scroll, con red de seguridad: a los 2.5 s todo se muestra. */
  function initRevelar() {
    var els = $$(".revelar");
    var mostrar = function (el) { el.classList.add("visible"); };
    if (!("IntersectionObserver" in window)) { els.forEach(mostrar); return; }
    var io = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (e) { if (e.isIntersecting) { mostrar(e.target); io.unobserve(e.target); } });
    }, { threshold: 0.05, rootMargin: "0px 0px -5% 0px" });
    els.forEach(function (el) { io.observe(el); });
    setTimeout(function () { els.forEach(mostrar); }, 2500);
  }

  /** Cuenta regresiva al 1 de enero de 2027; después dice que ya es obligatorio. */
  function initCuenta() {
    var el = $("[data-cuenta]");
    if (!el) return;
    function pintar() {
      var ms = REFORMA - new Date();
      if (ms <= 0) {
        el.innerHTML = "El registro electrónico de jornada <strong>ya es obligatorio</strong> desde el 1 de enero de 2027.";
        return false;
      }
      var dias = Math.floor(ms / 864e5);
      var horas = Math.floor((ms % 864e5) / 36e5);
      el.innerHTML = "Faltan <span class=\"num\">" + dias + "</span> " + (dias === 1 ? "día" : "días") +
        " y <span class=\"num\">" + horas + "</span> " + (horas === 1 ? "hora" : "horas") +
        " para que el registro electrónico sea obligatorio (<strong>1 de enero de 2027</strong>).";
      return true;
    }
    if (pintar()) setInterval(pintar, 60000);
  }

  /** Plan y costo según el número de personas. */
  function plan(n) {
    if (n <= 10) return { nombre: "Esencial", mes: 690, anio: 6900 };
    if (n <= 30) return { nombre: "Negocio", mes: 1490, anio: 14900 };
    if (n <= 100) { var mes = 1490 + 39 * (n - 30); return { nombre: "Empresa", mes: mes, anio: mes * 10 }; }
    return null;
  }

  function initCalculadora() {
    var input = $("#calc-empleados");
    var salida = $("[data-calc-resultado]");
    if (!input || !salida) return;
    function calcular() {
      var n = Math.floor(Number(input.value));
      if (!n || n < 1) { salida.innerHTML = "<p>Escribe cuántas personas trabajan en tu empresa.</p>"; return; }
      var p = plan(n);
      var personas = n === 1 ? "1 persona" : n.toLocaleString("es-MX") + " personas";
      var referencia = "<p class=\"tenue\">Como referencia, la multa mínima por no cumplir es de 250 UMA, unos " + pesos(UMA_MINIMA) + ".</p>";
      if (!p) {
        salida.innerHTML = "<p>Con " + personas + " te corresponde el plan <strong>Corporativo</strong>: te preparamos una cotización a tu medida.</p>" + referencia;
        return;
      }
      salida.innerHTML = "<p>Con " + personas + " te corresponde el plan <strong>" + p.nombre + "</strong>: " + pesos(p.mes) +
        " al mes, o " + pesos(p.anio) + " al año pagando anual (más IVA).</p>" + referencia;
    }
    input.addEventListener("input", calcular);
    calcular();
  }

  /** Formulario del checklist: guarda el contacto en Codiwork y entrega el PDF. */
  function initFormulario() {
    var form = $("[data-formulario]");
    if (!form) return;
    var mensaje = $("[data-form-mensaje]", form);
    var descarga = $("[data-descarga]", form);
    var boton = $("button[type=submit]", form);
    var decir = function (texto, ok) { mensaje.textContent = texto; mensaje.classList.toggle("ok", !!ok); };

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var d = {
        nombre: form.nombre.value.trim(),
        empresa: form.empresa.value.trim(),
        empleados: form.empleados.value ? Number(form.empleados.value) : null,
        telefono: form.telefono.value.trim(),
        correo: form.correo.value.trim(),
        sitio_web: form.sitio_web.value,
        acepta: form.acepta.checked,
        origen: form.origen.value
      };
      if (!d.nombre || !d.empresa) return decir("Escribe tu nombre y el de tu empresa.");
      if (!d.telefono && !d.correo) return decir("Déjanos un WhatsApp o un correo para contactarte.");
      if (d.telefono && d.telefono.replace(/\D/g, "").length < 10) return decir("Revisa el número de WhatsApp: deben ser 10 dígitos.");
      if (!d.acepta) return decir("Para continuar, acepta el aviso de privacidad.");
      if (!app) return decir("El formulario aún no está conectado. Escríbenos a soporte@pragassi.com.");

      boton.disabled = true;
      decir("");
      fetch(app + "/api/publico/prospecto", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(d)
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; });
      }).then(function (res) {
        if (!res.ok) throw new Error(res.j.error || "No pudimos enviar tus datos.");
        decir("¡Listo, " + d.nombre.split(" ")[0] + "! Aquí está tu checklist. Te contactaremos pronto.", true);
        $$(".campo, .acepto, button[type=submit]", form).forEach(function (el) { el.classList.add("oculto"); });
        descarga.classList.remove("oculto");
        descarga.focus();
      }).catch(function (e) {
        decir((e && e.message && e.message !== "Failed to fetch") ? e.message : "No pudimos enviar tus datos. Revisa tu conexión e inténtalo de nuevo.");
        boton.disabled = false;
      });
    });
  }

  /* ---------- Demo de la portada: checar con PIN y bitácora encadenada ---------- */

  /** Huella corta de demostración (no es la de la app): 16 caracteres hexadecimales. */
  function huella(texto) {
    var a = 0x811c9dc5, b = 0x9747b28c;
    for (var i = 0; i < texto.length; i++) {
      var c = texto.charCodeAt(i);
      a = Math.imul(a ^ c, 16777619);
      b = Math.imul(b ^ c, 2246822507) ^ (b >>> 13);
    }
    var hex = function (n) { return ("0000000" + (n >>> 0).toString(16)).slice(-8); };
    return hex(a) + hex(b);
  }
  var corta = function (h) { return h.slice(0, 4) + "·" + h.slice(4, 8); };
  var dos = function (n) { return (n < 10 ? "0" : "") + n; };
  var horaDe = function (d) { return dos(d.getHours()) + ":" + dos(d.getMinutes()) + ":" + dos(d.getSeconds()); };

  function initDemo() {
    var tablet = $("[data-demo]");
    var lista = $("[data-cadena]");
    if (!tablet || !lista) return;
    var escena = $("[data-escena]");
    var estado = $("[data-estado]");
    var puntos = $$("[data-puntos] span");
    var btnAlterar = $("[data-alterar]");
    var btnRestaurar = $("[data-restaurar]");
    var pin = "";
    var ocupado = false;

    // Bitácora: cada registro guarda su huella y la del anterior.
    var semillas = [["Ana López", "08:27:14"], ["Luis Navarro", "08:31:02"], ["María Torres", "08:44:37"]];
    var cadena = [];
    function agregar(nombre, hora, tuyo) {
      var prev = cadena.length ? cadena[cadena.length - 1].huella : "0000000000000000";
      var reg = { nombre: nombre, hora: hora, prev: prev, tuyo: !!tuyo };
      reg.huella = huella(prev + "|" + nombre + "|" + hora);
      reg.original = hora;
      cadena.push(reg);
      return reg;
    }
    semillas.forEach(function (s) { agregar(s[0], s[1]); });

    function pintarBloque(reg, i) {
      var li = document.createElement("li");
      li.className = "bloque" + (reg.tuyo ? " tuyo" : "");
      li.innerHTML =
        "<span class=\"b-sello\"></span>" +
        "<span class=\"b-num\">#" + (i + 1) + "</span>" +
        "<strong class=\"b-nombre\"></strong>" +
        "<span class=\"b-hora\">Entrada " + reg.hora + "</span>" +
        "<span class=\"b-huella mono\">huella " + corta(reg.huella) + "</span>" +
        "<span class=\"b-prev mono\">anterior " + corta(reg.prev) + "</span>";
      li.querySelector(".b-nombre").textContent = reg.nombre;
      li.dataset.i = String(i);
      return li;
    }
    function pintarCadena() {
      lista.innerHTML = "";
      cadena.forEach(function (reg, i) { lista.appendChild(pintarBloque(reg, i)); });
    }
    pintarCadena();

    // Reloj real en la barra de la tablet.
    var reloj = $("[data-reloj]", tablet);
    var tic = function () { var d = new Date(); reloj.textContent = dos(d.getHours()) + ":" + dos(d.getMinutes()); };
    tic(); setInterval(tic, 15000);

    // Teclado del PIN (botones y teclado físico cuando la tablet tiene el foco).
    function pintarPuntos() { puntos.forEach(function (p, i) { p.classList.toggle("lleno", i < pin.length); }); }
    function tecla(t) {
      if (ocupado || tablet.classList.contains("registrada")) return;
      if (t === "borrar") pin = pin.slice(0, -1);
      else if (t === "ok") { if (pin.length === 4) registrar(); else { var c = $("[data-puntos]", tablet); c.classList.remove("error"); void c.offsetWidth; c.classList.add("error"); } return; }
      else if (pin.length < 4) pin += t;
      pintarPuntos();
      if (pin.length === 4) setTimeout(registrar, 180);
    }
    $$("[data-tecla]", tablet).forEach(function (b) { b.addEventListener("click", function () { tecla(b.getAttribute("data-tecla")); }); });
    tablet.addEventListener("keydown", function (e) {
      if (/^[0-9]$/.test(e.key)) { tecla(e.key); e.preventDefault(); }
      else if (e.key === "Backspace") { tecla("borrar"); e.preventDefault(); }
      else if (e.key === "Enter" && !e.target.closest("button")) tecla("ok");
    });

    function registrar() {
      if (ocupado || pin.length !== 4) return;
      ocupado = true;
      // Si la cadena quedó «alterada» o a medio elegir, primero vuelve a su estado original.
      if (!btnRestaurar.classList.contains("oculto") || eligiendo) {
        modoElegir(false);
        cadena.forEach(function (r) { r.hora = r.original; });
        pintarCadena();
        btnRestaurar.classList.add("oculto");
        btnAlterar.classList.remove("oculto");
      }
      var flash = $(".flash", tablet);
      flash.classList.remove("activo"); void flash.offsetWidth; flash.classList.add("activo");
      var ahora = horaDe(new Date());
      var reg = agregar("Visitante", ahora, true);
      setTimeout(function () {
        $("[data-hola]", tablet).textContent = "¡Listo! Ya checaste";
        $("[data-hora]", tablet).textContent = ahora;
        $("[data-huella]", tablet).textContent = corta(reg.huella);
        tablet.classList.add("registrada");
        $("[data-otra]", tablet).focus({ preventScroll: true });
        // El nuevo eslabón cae en la cadena.
        quitarVerificacion();
        var li = pintarBloque(reg, cadena.length - 1);
        li.classList.add("nuevo");
        li.addEventListener("animationend", function () { li.classList.remove("nuevo"); }, { once: true });
        lista.appendChild(li);
        escena.scrollLeft = escena.scrollWidth;
        decir("Tu checada quedó en el eslabón <strong>#" + cadena.length + "</strong> y guarda la huella del anterior (" + corta(reg.prev) + "). Ahora intenta alterar un registro.", "bien");
        ocupado = false;
      }, 260);
    }
    $("[data-otra]", tablet).addEventListener("click", function () {
      pin = ""; pintarPuntos();
      tablet.classList.remove("registrada");
      var primera = $("[data-tecla='1']", tablet);
      if (primera) primera.focus({ preventScroll: true });
    });

    function decir(html, tono) {
      estado.innerHTML = html;
      estado.className = "bitacora-estado" + (tono ? " " + tono : "");
    }
    function quitarVerificacion() {
      $$(".bloque", lista).forEach(function (b) { b.classList.remove("ok", "mal", "roto", "despues"); var s = $(".b-sello", b); if (s) s.textContent = ""; });
    }

    // Alterar: se elige un bloque, se le cambia la hora sin poder recalcular su huella y se verifica la cadena.
    var eligiendo = false;
    function modoElegir(si) {
      eligiendo = si;
      lista.classList.toggle("eligiendo", si);
      $$(".bloque", lista).forEach(function (b) { if (si) { b.tabIndex = 0; b.setAttribute("role", "button"); } else { b.removeAttribute("tabindex"); b.removeAttribute("role"); } });
    }
    btnAlterar.addEventListener("click", function () {
      if (ocupado) return;
      quitarVerificacion();
      modoElegir(true);
      decir("Elige un registro de la cadena: le vamos a cambiar la hora de entrada para «quitarle» el retardo.");
      var primero = $(".bloque", lista);
      if (primero) primero.focus({ preventScroll: true });
    });
    function elegir(e) {
      if (!eligiendo) return;
      var b = e.target.closest(".bloque");
      if (!b) return;
      if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      modoElegir(false);
      alterar(Number(b.dataset.i));
    }
    lista.addEventListener("click", elegir);
    lista.addEventListener("keydown", elegir);

    function alterar(i) {
      ocupado = true;
      var reg = cadena[i];
      var p = reg.hora.split(":");
      reg.hora = "07:" + dos(Math.max(30, Number(p[1]) % 60)) + ":" + p[2]; // ahora parece que llegó temprano
      var bloque = $$(".bloque", lista)[i];
      $(".b-hora", bloque).textContent = "Entrada " + reg.hora;
      btnAlterar.classList.add("oculto");
      decir("Cambiaste la entrada de <strong>" + escapar(reg.nombre) + "</strong> de " + reg.original + " a " + reg.hora + ". Verificando la cadena…");
      // Verificación eslabón por eslabón.
      var bloques = $$(".bloque", lista);
      var k = 0;
      (function siguiente() {
        if (k >= cadena.length) return terminar(i);
        var r = cadena[k];
        var prevBien = k === 0 ? r.prev === "0000000000000000" : r.prev === cadena[k - 1].huella;
        var propiaBien = huella(r.prev + "|" + r.nombre + "|" + r.hora) === r.huella;
        var b = bloques[k];
        if (prevBien && propiaBien) {
          b.classList.add("ok"); $(".b-sello", b).textContent = "✓";
          k += 1;
          setTimeout(siguiente, 280);
        } else {
          b.classList.add("mal"); $(".b-sello", b).textContent = "✗";
          if (bloques[k + 1]) bloques[k + 1].classList.add("roto");
          for (var j = k + 1; j < bloques.length; j++) bloques[j].classList.add("despues");
          setTimeout(function () { terminar(i); }, 450);
        }
      })();
    }
    function terminar(i) {
      var reg = cadena[i];
      decir("<strong>✗ Alteración detectada en el registro #" + (i + 1) + ".</strong> Su huella guardada (" + corta(reg.huella) +
        ") ya no coincide con lo que dice (" + corta(huella(reg.prev + "|" + reg.nombre + "|" + reg.hora)) +
        "). En Codiwork nadie edita una checada: las correcciones se agregan encima, con su motivo, y el original se conserva.", "alerta");
      btnRestaurar.classList.remove("oculto");
      ocupado = false;
    }
    btnRestaurar.addEventListener("click", function () {
      cadena.forEach(function (r) { r.hora = r.original; });
      pintarCadena();
      btnRestaurar.classList.add("oculto");
      btnAlterar.classList.remove("oculto");
      decir("La bitácora volvió a su estado original: todas las huellas coinciden.", "bien");
      btnAlterar.focus({ preventScroll: true });
    });

    // Inclinación 3D siguiendo el mouse (solo con mouse; en celular queda fija).
    if (matchMedia("(hover: hover) and (pointer: fine)").matches) {
      var hero = $(".hero");
      var cuadro = 0;
      hero.addEventListener("pointermove", function (e) {
        if (cuadro) return;
        cuadro = requestAnimationFrame(function () {
          cuadro = 0;
          var x = e.clientX / window.innerWidth - 0.5;
          var y = e.clientY / window.innerHeight - 0.5;
          lista.style.setProperty("--ry", (-10 + x * 18).toFixed(2) + "deg");
          lista.style.setProperty("--rx", (16 - y * 14).toFixed(2) + "deg");
          tablet.style.setProperty("--ty", (-8 + x * 12).toFixed(2) + "deg");
          tablet.style.setProperty("--tx", (4 - y * 8).toFixed(2) + "deg");
        });
      });
      hero.addEventListener("pointerleave", function () {
        ["--ry", "--rx"].forEach(function (v) { lista.style.removeProperty(v); });
        ["--ty", "--tx"].forEach(function (v) { tablet.style.removeProperty(v); });
      });
    }
  }
  var escapar = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; }); };

  function initAnio() {
    var el = $("[data-anio]");
    if (el) el.textContent = String(new Date().getFullYear());
  }

  function boot() {
    safe(initWhatsapp, "whatsapp");
    safe(initEnlacesApp, "enlacesApp");
    safe(initNav, "nav");
    safe(initDemo, "demo");
    safe(initRevelar, "revelar");
    safe(initCuenta, "cuenta");
    safe(initCalculadora, "calculadora");
    safe(initFormulario, "formulario");
    safe(initAnio, "anio");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
