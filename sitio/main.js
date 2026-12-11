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

  function initAnio() {
    var el = $("[data-anio]");
    if (el) el.textContent = String(new Date().getFullYear());
  }

  function boot() {
    safe(initWhatsapp, "whatsapp");
    safe(initEnlacesApp, "enlacesApp");
    safe(initNav, "nav");
    safe(initRevelar, "revelar");
    safe(initCuenta, "cuenta");
    safe(initCalculadora, "calculadora");
    safe(initFormulario, "formulario");
    safe(initAnio, "anio");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
