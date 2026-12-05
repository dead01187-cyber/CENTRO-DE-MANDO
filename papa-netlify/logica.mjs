// =====================================================================
// App de mi papá en Netlify (v1.118.0): un "buzón" entre la Mac y el celular de tu papá.
//   POST /api/subir      solo la Mac (cabecera X-Subir = PAPA_LLAVE): el lead en turno y el código de emparejar
//   POST /api/emparejar  el celular de tu papá cambia el código de 6 dígitos por su llave (un solo uso, 10 min)
//   GET  /api/llamada    el celular de tu papá (cabecera X-Papa) ve el lead que Marki está marcando
// No hay órdenes: nadie puede mover nada en Lofty ni en la Mac desde aquí.
// Se guarda UN solo registro (lo de ahorita). Si la Mac deja de mandar VIEJO_MS, la llamada ya no se enseña;
// al apagar en la Mac se borra. De las llaves de los celulares solo se guarda su huella (sha256).
// =====================================================================
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const CODIGO_MS = 600e3, VIEJO_MS = 60e3, VISTA_MS = 15e3, MAX_CUERPO = 6000, MAX_TELS = 8, MAX_CELS = 5;
const huella = (t) => createHash("sha256").update(String(t)).digest();
const igual = (a, b) => timingSafeEqual(huella(a), huella(b));
const txt = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const ent = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0; };
const CABECERAS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const resp = (codigo, cuerpo) => new Response(JSON.stringify(cuerpo), { status: codigo, headers: CABECERAS });

export function limpiarLlamada(ll) {
  if (!ll || typeof ll !== "object" || !txt(ll.nombre, 80)) return {};
  const tels = [];
  for (const t of Array.isArray(ll.tels) ? ll.tels.slice(0, MAX_TELS) : []) { const d = String(t).replace(/\D/g, "").slice(-10); if (d.length === 10 && !tels.includes(d)) tels.push(d); }
  const marcando = String(ll.marcando ?? "").replace(/\D/g, "").slice(-10);
  return { nombre: txt(ll.nombre, 80), domicilio: txt(ll.domicilio, 160), precio: ent(ll.precio, 1e10), venta: ent(ll.venta, 1e10), renta: ent(ll.renta, 1e8),
    precioTxt: txt(ll.precioTxt, 80), etapa: txt(ll.etapa, 40), tels, marcando: tels.includes(marcando) ? marcando : "", estado: txt(ll.estado, 120) };
}

const VACIO = { activo: false, gen: 0, t: 0, llamada: {}, codigo: "", codigoId: 0, codigoHasta: 0, fallas: 0, usado: 0, cels: [], vista: 0 };

async function cuerpo(req) {
  const t = await req.text();
  if (t.length > MAX_CUERPO) throw Object.assign(new Error("muy largo"), { codigo: 413 });
  try { const j = JSON.parse(t || "{}"); if (j && typeof j === "object" && !Array.isArray(j)) return j; } catch (e) {}
  throw Object.assign(new Error("no entendí"), { codigo: 400 });
}

export async function manejar(req, { store, llave, ahora = Date.now }) {
  const ruta = new URL(req.url).pathname.replace(/\/+$/, "");
  const leer = async () => ({ ...VACIO, ...((await store.get("estado", { type: "json" })) || {}) });
  const guardar = (e) => store.setJSON("estado", e);
  try {
    if (ruta === "/api/subir" && req.method === "POST") {
      if (!llave || String(llave).length < 24) return resp(503, { error: "Falta PAPA_LLAVE en la configuración de Netlify" });
      if (!igual(req.headers.get("x-subir") || "", llave)) return resp(401, { error: "llave mala" });
      const j = await cuerpo(req), e = await leer(), t = ahora();
      const gen = ent(j.gen, 1e9);
      if (gen !== e.gen) { e.cels = []; e.gen = gen; }
      e.activo = j.activo === true; e.t = t;
      e.llamada = e.activo ? limpiarLlamada(j.llamada) : {};
      const cid = ent(j.codigoId ?? j.codigo_id, 1e15), cod = String(j.codigo ?? "");
      if (!e.activo || !/^\d{6}$/.test(cod)) { e.codigo = ""; }
      else if (cid !== e.codigoId && cid !== e.usado) { e.codigo = cod; e.codigoId = cid; e.codigoHasta = t + Math.min(ent(j.codigo_seg, 600) * 1000, CODIGO_MS); e.fallas = 0; }
      await guardar(e);
      return resp(200, { ok: true, viendo: t - e.vista < VISTA_MS, codigo_usado: e.usado || 0 });
    }
    if (ruta === "/api/emparejar" && req.method === "POST") {
      const j = await cuerpo(req), e = await leer(), t = ahora(), c = String(j.codigo ?? "").slice(0, 6);
      const vigente = e.activo && /^\d{6}$/.test(e.codigo) && t < e.codigoHasta;
      if (vigente && /^\d{6}$/.test(c) && igual(c, e.codigo)) {
        const clave = randomBytes(24).toString("base64url");
        e.cels = [...e.cels, { h: huella(clave).toString("hex"), gen: e.gen }].slice(-MAX_CELS);
        e.usado = e.codigoId; e.codigo = ""; e.vista = t;
        await guardar(e);
        return resp(200, { clave });
      }
      if (vigente) { e.fallas = (e.fallas || 0) + 1; if (e.fallas >= 5) e.codigo = ""; await guardar(e); }  // 5 mal: hay que pedir otro código
      return resp(200, { clave: "" });
    }
    if (ruta === "/api/llamada" && req.method === "GET") {
      const k = req.headers.get("x-papa") || "", e = await leer(), t = ahora();
      const h = huella(k).toString("hex");
      if (!k || !e.cels.some((c) => c.gen === e.gen && timingSafeEqual(Buffer.from(c.h, "hex"), Buffer.from(h, "hex")))) return resp(401, { error: "sin llave" });
      if (t - e.vista > 10e3) { e.vista = t; await guardar(e); }
      const vivo = e.activo && t - e.t < VIEJO_MS;
      return resp(200, { conectado: vivo, llamada: vivo ? e.llamada : {} });
    }
    return resp(ruta.startsWith("/api/") && ["/api/subir", "/api/emparejar", "/api/llamada"].includes(ruta) ? 405 : 404, { error: "no" });
  } catch (err) { return resp(err.codigo || 500, { error: err.codigo ? err.message : "falló" }); }
}
