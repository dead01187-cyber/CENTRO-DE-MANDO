# =====================================================================
# App del celular de mi papá (v1.116.0): ve el lead que Marki está marcando.
#
# Es OTRO servidor chiquito, aparte del control del celular del jefe (puerto 8767, su propio código y su propia llave).
# El jefe lo prende a propósito desde Marki. Solo sabe hacer tres cosas:
#   GET  /            la página (no trae ningún dato)
#   POST /emparejar   cambia el código de 6 dígitos que se ve en la Mac por la llave de este celular
#   GET  /llamada     el lead que Marki está marcando AHORA: nombre, domicilio, precio (Zillow), sus números y cuál se marca
# No recibe órdenes: el celular de mi papá solo mira. Nada del resto del puente se puede tocar desde aquí.
# El lead solo vive en la memoria del puente (nunca en disco), se borra al terminar la llamada, cuando Marki deja de
# mandar latidos (VIEJO_SEG) y al apagar.
#
# Seguridad (igual que el control del celular):
#   · Solo contesta a aparatos de la red local o de Tailscale (100.64.0.0/10). A cualquier otra IP: 403.
#   · /llamada pide la llave de este celular (cabecera X-Papa), comparada en tiempo constante.
#   · Código de 6 dígitos de un solo uso, 10 minutos; 5 códigos mal lo cancelan; 8 fallas de una IP la bloquean 5 min.
#   · La llave se guarda en ~/.navi/papa.json (permisos 600). "Desconectar" la cambia.
#   · Aquí sí viajan números completos: va por http dentro de tu WiFi (o cifrado por Tailscale). Nunca en red pública.
# =====================================================================
import hmac
import http.server
import json
import os
import re
import secrets
import threading
import time
from pathlib import Path

from control import CODIGO_SEG, VIEJO_SEG, _entero, _texto, direcciones, ip_local

PUERTO = int(os.environ.get("NAVI_PAPA_PUERTO", "8767"))
MAX_TELS = 8


def limpiar_llamada(ll):
    """Lo único del lead que puede llegar al celular de mi papá (todo recortado). {} si no hay llamada."""
    if not isinstance(ll, dict) or not _texto(ll.get("nombre"), 80).strip():
        return {}
    tels = []
    for t in (ll.get("tels") or [])[:MAX_TELS]:
        d = re.sub(r"\D", "", str(t))[-10:]
        if len(d) == 10 and d not in tels:
            tels.append(d)
    marcando = re.sub(r"\D", "", str(ll.get("marcando") or ""))[-10:]
    return {"nombre": " ".join(_texto(ll.get("nombre"), 80).split()), "domicilio": " ".join(_texto(ll.get("domicilio"), 160).split()),
            "precio": min(_entero(ll.get("precio")), 10**10), "venta": min(_entero(ll.get("venta")), 10**10), "renta": min(_entero(ll.get("renta")), 10**8),
            "precioTxt": " ".join(_texto(ll.get("precioTxt"), 80).split()), "etapa": " ".join(_texto(ll.get("etapa"), 40).split()),
            "tels": tels, "marcando": marcando if marcando in tels else "", "estado": " ".join(_texto(ll.get("estado"), 120).split())}


class Papa:
    def __init__(self, home, reloj=time.time):
        self.archivo = Path(home) / "papa.json"
        self.reloj = reloj
        self.candado = threading.Lock()
        self.srv = None
        self.llamada, self.llamada_t, self.vista_t = {}, 0, 0
        self.codigo, self.codigo_t, self.codigo_fallas = "", 0, 0
        self.fallas = {}
        d = {}
        try:
            d = json.loads(self.archivo.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        self.activo = bool(d.get("activo"))
        self.clave = str(d.get("clave") or "")

    def _guardar(self):
        self.archivo.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.archivo.with_suffix(".tmp")
        tmp.write_text(json.dumps({"activo": self.activo, "clave": self.clave}), encoding="utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(self.archivo)

    # ---------- prender / apagar (desde la extensión, por 127.0.0.1) ----------
    def prender(self, puerto=None):
        with self.candado:
            if not self.clave:
                self.clave = secrets.token_urlsafe(24)
            if not self.srv:
                srv = http.server.ThreadingHTTPServer(("0.0.0.0", PUERTO if puerto is None else puerto), hacer_manejador(self))
                srv.daemon_threads = True
                threading.Thread(target=srv.serve_forever, name="papa-celular", daemon=True).start()
                self.srv = srv
            self.activo = True
            self._guardar()
            self._codigo_nuevo()
        return self.publico()

    def apagar(self):
        with self.candado:
            srv, self.srv = self.srv, None
            self.activo = False
            self.codigo, self.llamada, self.llamada_t = "", {}, 0
            self._guardar()
        if srv:
            srv.shutdown()
            srv.server_close()
        return self.publico()

    def desconectar(self):
        with self.candado:
            self.clave = secrets.token_urlsafe(24)
            self.vista_t = 0
            self._guardar()
            self._codigo_nuevo()
        return self.publico()

    def _codigo_nuevo(self):
        self.codigo = f"{secrets.randbelow(1000000):06d}"
        self.codigo_t, self.codigo_fallas = self.reloj(), 0

    def codigo_nuevo(self):
        with self.candado:
            if self.activo:
                self._codigo_nuevo()
        return self.publico()

    def puerto(self):
        return self.srv.server_address[1] if self.srv else PUERTO

    def publico(self):
        """Lo que ve la extensión. Nunca incluye la llave del celular."""
        vigente = self.activo and self.codigo and self.reloj() - self.codigo_t < CODIGO_SEG
        return {"activo": self.activo, "puerto": self.puerto(), "direcciones": direcciones(self.puerto()) if self.activo else [],
                "codigo": self.codigo if vigente else "", "codigo_seg": max(0, int(CODIGO_SEG - (self.reloj() - self.codigo_t))) if vigente else 0,
                "viendo": bool(self.vista_t) and self.reloj() - self.vista_t < 15}

    # ---------- lo que manda Marki ----------
    def latido(self, llamada):
        with self.candado:
            if not self.activo:
                return {"activo": False}
            self.llamada, self.llamada_t = limpiar_llamada(llamada), self.reloj()
        return {"activo": True, "viendo": bool(self.vista_t) and self.reloj() - self.vista_t < 15}

    # ---------- lo que usa el celular de mi papá ----------
    def bloqueada(self, ip):
        ahora = self.reloj()
        self.fallas[ip] = [t for t in self.fallas.get(ip, []) if ahora - t < 300]
        return len(self.fallas[ip]) >= 8

    def falla(self, ip):
        self.fallas.setdefault(ip, []).append(self.reloj())

    def clave_ok(self, valor):
        return bool(self.activo and self.clave and valor) and hmac.compare_digest(str(valor), self.clave)

    def emparejar(self, codigo, ip):
        with self.candado:
            vigente = self.activo and self.codigo and self.reloj() - self.codigo_t < CODIGO_SEG
            if vigente and hmac.compare_digest(str(codigo or ""), self.codigo):
                self.codigo = ""
                return self.clave
            self.falla(ip)
            if vigente:
                self.codigo_fallas += 1
                if self.codigo_fallas >= 5:
                    self.codigo = ""
            return ""

    def ver(self):
        with self.candado:
            self.vista_t = self.reloj()
            edad = self.reloj() - self.llamada_t if self.llamada_t else None
            vivo = edad is not None and edad < VIEJO_SEG
            if not vivo:
                self.llamada = {}  # Marki ya no manda: se borra
            return {"conectado": vivo, "llamada": self.llamada if vivo else {}}


PAGINA = """<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="theme-color" content="#4a4c53"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><title>Llamadas</title><style>
*{box-sizing:border-box}
:root{--vidrio:rgba(255,255,255,.62);--borde:rgba(255,255,255,.75);--texto:#1c1c1e;--gris:#6e6e73;--azul:#0a84ff;--verde:#30d158}
html{background:#4a4c53}
body{margin:0;min-height:100vh;font:18px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;letter-spacing:-.01em;color:var(--texto);
 padding:calc(14px + env(safe-area-inset-top)) 16px calc(22px + env(safe-area-inset-bottom));-webkit-tap-highlight-color:transparent;-webkit-font-smoothing:antialiased}
body::before{content:"";position:fixed;inset:-20%;z-index:-1;pointer-events:none;
 background:radial-gradient(38% 30% at 22% 12%,rgba(190,196,210,.55),transparent 70%),radial-gradient(36% 28% at 85% 30%,rgba(150,160,182,.5),transparent 72%),
 radial-gradient(40% 32% at 88% 88%,rgba(120,126,140,.5),transparent 70%),linear-gradient(160deg,#5a5d65 0%,#3f4147 48%,#53565e 100%)}
.card,input{background:var(--vidrio);-webkit-backdrop-filter:blur(26px) saturate(180%);backdrop-filter:blur(26px) saturate(180%);
 border:1px solid var(--borde);box-shadow:inset 0 1px 0 rgba(255,255,255,.9),0 10px 30px rgba(60,64,80,.14)}
h1{font-size:34px;font-weight:700;letter-spacing:-.025em;margin:4px 0 0;display:flex;align-items:center;color:#fff}.sub{color:rgba(255,255,255,.75);font-size:16px}
.punto{width:12px;height:12px;border-radius:50%;background:#8e8e93;margin-right:10px;flex:none}.punto.on{background:var(--verde);box-shadow:0 0 0 4px rgba(48,209,88,.25)}
.card{border-radius:26px;padding:20px;margin-top:16px}
.lbl{font-size:13px;font-weight:600;color:var(--gris);text-transform:uppercase;letter-spacing:.05em}
.nombre{font-size:32px;font-weight:700;letter-spacing:-.02em;line-height:1.15;margin-top:4px}.dom{color:var(--gris);font-size:17px;margin-top:6px}
.precio{font-size:40px;font-weight:700;letter-spacing:-.02em;margin-top:4px}.ptxt{color:var(--gris);font-size:15px;margin-top:2px}
.tel{display:flex;justify-content:space-between;align-items:center;font-size:26px;font-weight:600;font-variant-numeric:tabular-nums;padding:12px 0;border-top:1px solid rgba(60,64,80,.12);user-select:all}
.tel:first-of-type{border-top:0}.tel.ya{color:#0a7a2f}.tel small{font-size:13px;font-weight:700;color:#fff;background:var(--verde);padding:4px 10px;border-radius:999px;user-select:none}
.est{color:var(--gris);font-size:15px;margin-top:10px}
.vacio{text-align:center;color:var(--gris);font-size:18px;padding:30px 10px}
input{font:inherit;font-size:30px;font-weight:600;letter-spacing:8px;text-align:center;width:100%;padding:14px;border-radius:18px;color:var(--texto);outline:none;margin-top:12px}
button{font:inherit;font-weight:600;border:0;border-radius:22px;padding:18px;width:100%;margin-top:12px;color:#fff;background:linear-gradient(180deg,#3d9bff,#0a84ff)}
.aviso{color:#ffd27a;font-size:15px;margin-top:10px;min-height:20px}
</style></head><body>
<h1><span class="punto" id="punto"></span>Llamadas</h1><div class="sub" id="sub">Lo que está marcando Marki</div>
<div id="par" class="card" hidden><div>Escribe el <b>código de 6 dígitos</b> que te dan en la Mac (Marki, “Celular de mi papá”).</div>
<input id="cod" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000"><button id="conectar">Conectar</button><div class="aviso" id="parAviso"></div></div>
<div id="ver" hidden>
<div class="card" id="vacio"><div class="vacio" id="vacioTxt">Sin llamada en este momento.</div></div>
<div id="hay" hidden>
<div class="card"><div class="lbl" id="lblNombre">Llamando a</div><div class="nombre" id="nombre"></div><div class="dom" id="dom"></div></div>
<div class="card" id="cajaPrecio"><div class="lbl">Precio de la propiedad</div><div class="precio" id="precio"></div><div class="ptxt" id="ptxt"></div></div>
<div class="card"><div class="lbl">Sus números</div><div id="tels"></div><div class="est" id="est"></div></div>
</div></div>
<script>
const $=(i)=>document.getElementById(i);let clave="";try{clave=localStorage.getItem("papaClave")||""}catch(e){}
let ultimo="";const money=(n)=>"$"+Math.round(n).toLocaleString("en-US");
const fmt=(d)=>d.length===10?"("+d.slice(0,3)+") "+d.slice(3,6)+"-"+d.slice(6):d;
function ver(){$("par").hidden=!!clave;$("ver").hidden=!clave;if(!clave){$("punto").className="punto";$("sub").textContent="Falta conectar este celular"}}
async function pedir(ruta,cuerpo){const r=await fetch(ruta,{method:cuerpo?"POST":"GET",cache:"no-store",headers:{"X-Papa":clave,...(cuerpo?{"Content-Type":"application/json"}:{})},body:cuerpo?JSON.stringify(cuerpo):undefined});
 if(r.status===401){clave="";try{localStorage.removeItem("papaClave")}catch(e){}ver();throw new Error("Este celular ya no está conectado")}
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(r.status===429?"Demasiados intentos: espera 5 minutos":(j.error||("La Mac no contestó ("+r.status+")")));return j}
$("conectar").onclick=async()=>{const c=$("cod").value.replace(/[^0-9]/g,"");if(c.length!==6){$("parAviso").textContent="Son 6 dígitos";return}
 try{const j=await pedir("/emparejar",{codigo:c});if(j.clave){clave=j.clave;try{localStorage.setItem("papaClave",clave)}catch(e){}$("parAviso").textContent="";ver();tic()}else $("parAviso").textContent="Ese código no es o ya venció. Pide uno nuevo."}catch(e){$("parAviso").textContent=e.message}};
function pinta(j){const l=j.llamada||{},hay=!!(j.conectado&&l.nombre);$("punto").className="punto "+(j.conectado?"on":"");
 $("sub").textContent=j.conectado?(hay?"Marki está marcando":"Marki prendido, sin llamada"):"Marki no está trabajando ahora";
 $("vacio").hidden=hay;$("hay").hidden=!hay;$("vacioTxt").textContent=j.conectado?"Sin llamada en este momento.":"Cuando Marki empiece a marcar, aquí sale el cliente.";
 if(!hay){ultimo="";return}
 if(l.nombre!==ultimo){ultimo=l.nombre;if(navigator.vibrate)navigator.vibrate([80,60,80])}
 $("lblNombre").textContent=l.marcando?"Llamando a":"Cliente en turno";$("nombre").textContent=l.nombre;$("dom").textContent=l.domicilio||"Sin domicilio en Lofty";
 const p=l.precio||l.venta;$("cajaPrecio").hidden=!p&&!l.precioTxt;$("precio").textContent=p?money(p):"";
 $("ptxt").textContent=l.precioTxt||[l.venta?"En venta: "+money(l.venta):"",l.renta?"Renta "+money(l.renta)+"/mes":""].filter(Boolean).join(" · ");
 const T=$("tels");T.textContent="";for(const t of l.tels||[]){const d=document.createElement("div");d.className="tel"+(t===l.marcando?" ya":"");d.append(document.createTextNode(fmt(t)));
  if(t===l.marcando){const s=document.createElement("small");s.textContent="marcando";d.append(s)}T.append(d)}
 if(!(l.tels||[]).length){const d=document.createElement("div");d.className="est";d.textContent="Sin números en Lofty";T.append(d)}
 $("est").textContent=l.estado||""}
async function tic(){if(!clave)return;try{pinta(await pedir("/llamada"))}catch(e){$("punto").className="punto";$("sub").textContent=e.message}}
ver();tic();setInterval(tic,2000);
</script></body></html>"""


def hacer_manejador(papa):
    class CelularPapa(http.server.BaseHTTPRequestHandler):
        server_version = "Papa"
        sys_version = ""

        def log_message(self, fmt, *args):  # sin bitácora: la llave viaja en una cabecera
            pass

        def _responde(self, codigo, cuerpo, tipo="application/json; charset=utf-8"):
            datos = cuerpo if isinstance(cuerpo, bytes) else json.dumps(cuerpo, ensure_ascii=False).encode("utf-8")
            self.send_response(codigo)
            self.send_header("Content-Type", tipo)
            self.send_header("Content-Length", str(len(datos)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'")
            self.end_headers()
            self.wfile.write(datos)

        def _puerta(self):
            ip = self.client_address[0]
            if not papa.activo or not ip_local(ip):
                self._responde(403, {"error": "no"})
                return None
            if papa.bloqueada(ip):
                self._responde(429, {"error": "espera"})
                return None
            return ip

        def do_GET(self):
            ip = self._puerta()
            if not ip:
                return
            ruta = self.path.split("?")[0].rstrip("/") or "/"
            if ruta == "/":
                return self._responde(200, PAGINA.encode("utf-8"), "text/html; charset=utf-8")
            if ruta == "/llamada":
                if not papa.clave_ok(self.headers.get("X-Papa")):
                    papa.falla(ip)
                    return self._responde(401, {"error": "sin llave"})
                return self._responde(200, papa.ver())
            self._responde(404, {"error": "no existe"})

        def do_POST(self):
            ip = self._puerta()
            if not ip:
                return
            ruta = self.path.split("?")[0].rstrip("/")
            if ruta != "/emparejar":
                return self._responde(404, {"error": "no existe"})
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n < 0 or n > 200:
                    return self._responde(413, {"error": "muy largo"})
                j = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
                if not isinstance(j, dict):
                    raise ValueError
            except (ValueError, UnicodeDecodeError):
                return self._responde(400, {"error": "no entendí"})
            return self._responde(200, {"clave": papa.emparejar(str(j.get("codigo") or "")[:6], ip)})

        def do_PUT(self):
            self._responde(405, {"error": "no"})

        do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = do_PUT

    return CelularPapa
