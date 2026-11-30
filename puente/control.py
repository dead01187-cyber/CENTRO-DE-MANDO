# =====================================================================
# Control de Marki desde el celular (misma WiFi).
#
# El puente normal sigue escuchando SOLO en 127.0.0.1. Este es OTRO servidor, chiquito y aparte, que el jefe prende
# a propósito y que sí escucha en la red de la casa (puerto 8766). Solo sabe hacer tres cosas:
#   GET  /            la página con los botones (no trae ningún dato)
#   POST /emparejar   cambia el código de 6 dígitos que se ve en la Mac por la llave de este celular
#   GET  /estado      cómo va Marki (nombre del lead y avance; nunca teléfono ni domicilio)
#   POST /orden       una de CUATRO órdenes fijas: iniciar, parar, contesto, saltar
# Nada del resto del puente (llaves, recetas, Cerebro, Rayo) se puede tocar desde aquí.
#
# Seguridad:
#   · Solo contesta a aparatos de la red local (IP privada). A cualquier otra IP: 403.
#   · /estado y /orden piden la llave del celular (cabecera X-Control). Se compara en tiempo constante.
#   · El código de emparejar dura 10 minutos y sirve una sola vez. Con 5 códigos mal, se cancela el código;
#     con 8 intentos fallidos de una misma IP, esa IP queda bloqueada 5 minutos.
#   · La llave se guarda en ~/.navi/control.json (permisos 600). "Desconectar celulares" la cambia.
#   · Va por http (sin candado) dentro de tu WiFi: no lo prendas en una red pública.
# La extensión (Marki) le platica al puente por 127.0.0.1: manda su estado y recoge las órdenes ("latido").
# =====================================================================
import hmac
import http.server
import ipaddress
import json
import os
import secrets
import socket
import threading
import time
from pathlib import Path

PUERTO = int(os.environ.get("NAVI_CONTROL_PUERTO", "8766"))
ORDENES = ("iniciar", "parar", "contesto", "saltar")
CODIGO_SEG = 600
VIEJO_SEG = 12          # si Marki no manda su estado en este tiempo, el celular dice "sin conexión"
TEXTOS = {"nombre": 60, "estado": 140, "filtro": 60}
NUMEROS = ("hechos", "sms", "llamadas", "contestaron", "errores", "pendientes")


def ip_local(ip):
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
        return a.is_private or a.is_loopback or a.is_link_local
    except ValueError:
        return False


def direcciones(puerto):
    """Cómo se llega a esta Mac desde el celular: por su nombre (.local) y por su número de red."""
    salen = []
    try:
        nombre = socket.gethostname().split(".")[0]
        if nombre:
            salen.append(f"http://{nombre}.local:{puerto}")
    except OSError:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # no manda nada: solo averigua por qué tarjeta saldría
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127."):
            salen.append(f"http://{ip}:{puerto}")
    except OSError:
        pass
    return salen


class Control:
    def __init__(self, home, reloj=time.time):
        self.archivo = Path(home) / "control.json"
        self.reloj = reloj
        self.candado = threading.Lock()
        self.srv = None
        self.estado, self.estado_t = {}, 0
        self.cola = []
        self.codigo, self.codigo_t, self.codigo_fallas = "", 0, 0
        self.fallas = {}       # ip -> [tiempos de intentos fallidos]
        d = {}
        try:
            d = json.loads(self.archivo.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        self.activo = bool(d.get("activo"))
        self.clave = str(d.get("clave") or "")

    # ---------- guardar ----------
    def _guardar(self):
        self.archivo.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.archivo.with_suffix(".tmp")
        tmp.write_text(json.dumps({"activo": self.activo, "clave": self.clave}), encoding="utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(self.archivo)

    # ---------- prender / apagar ----------
    def prender(self, puerto=None):
        with self.candado:
            if not self.clave:
                self.clave = secrets.token_urlsafe(24)
            if not self.srv:
                srv = http.server.ThreadingHTTPServer(("0.0.0.0", PUERTO if puerto is None else puerto), hacer_manejador(self))
                srv.daemon_threads = True
                threading.Thread(target=srv.serve_forever, name="control-celular", daemon=True).start()
                self.srv = srv
            self.activo = True
            self._guardar()
            self._codigo_nuevo()
        return self.publico()

    def apagar(self):
        with self.candado:
            srv, self.srv = self.srv, None
            self.activo = False
            self.codigo, self.cola = "", []
            self._guardar()
        if srv:
            srv.shutdown()
            srv.server_close()
        return self.publico()

    def desconectar(self):
        """Cambia la llave: todos los celulares emparejados dejan de servir."""
        with self.candado:
            self.clave = secrets.token_urlsafe(24)
            self.cola = []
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
        """Lo que ve la extensión (por 127.0.0.1 y con el token del puente). Nunca incluye la llave del celular."""
        vigente = self.activo and self.codigo and self.reloj() - self.codigo_t < CODIGO_SEG
        return {"activo": self.activo, "puerto": self.puerto(), "direcciones": direcciones(self.puerto()) if self.activo else [],
                "codigo": self.codigo if vigente else "", "codigo_seg": max(0, int(CODIGO_SEG - (self.reloj() - self.codigo_t))) if vigente else 0,
                "pendientes": len(self.cola)}

    # ---------- lo que usa el celular ----------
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
                self.codigo = ""  # una sola vez
                return self.clave
            self.falla(ip)
            if vigente:
                self.codigo_fallas += 1
                if self.codigo_fallas >= 5:
                    self.codigo = ""  # demasiados intentos: hay que pedir otro código en la Mac
            return ""

    def ordenar(self, orden):
        if orden not in ORDENES:
            return False
        with self.candado:
            if orden not in self.cola:
                self.cola.append(orden)
            self.cola = self.cola[-6:]
        return True

    def ver(self):
        edad = self.reloj() - self.estado_t if self.estado_t else None
        return {"conectado": edad is not None and edad < VIEJO_SEG, "estado": self.estado if edad is not None and edad < VIEJO_SEG else {}, "en_cola": list(self.cola)}

    # ---------- lo que usa Marki (extensión) ----------
    def latido(self, estado):
        limpio = {"corriendo": bool((estado or {}).get("corriendo")), "doSms": bool((estado or {}).get("doSms"))}
        for k, n in TEXTOS.items():
            limpio[k] = str((estado or {}).get(k) or "")[:n]
        for k in NUMEROS:
            try:
                limpio[k] = max(0, min(10**7, int((estado or {}).get(k) or 0)))
            except (TypeError, ValueError):
                limpio[k] = 0
        with self.candado:
            self.estado, self.estado_t = limpio, self.reloj()
            ordenes, self.cola = self.cola, []
        return {"ordenes": ordenes if self.activo else [], "activo": self.activo}


PAGINA = """<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="theme-color" content="#0b1220"><title>Marki</title><style>
*{box-sizing:border-box}body{margin:0;font:17px/1.35 -apple-system,system-ui,sans-serif;background:#0b1220;color:#e5e7eb;padding:18px 16px calc(18px + env(safe-area-inset-bottom));-webkit-tap-highlight-color:transparent}
h1{font-size:20px;margin:0 0 2px}.sub{color:#94a3b8;font-size:14px}.card{background:#111a2e;border:1px solid #1f2a44;border-radius:16px;padding:14px;margin-top:14px}
.nombre{font-size:26px;font-weight:700;line-height:1.15;min-height:30px}.est{color:#cbd5e1;font-size:15px;margin-top:4px;min-height:20px}
.nums{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;text-align:center;margin-top:12px}.nums b{display:block;font-size:22px}.nums span{font-size:11px;color:#94a3b8}
.bot{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:16px}button{font:inherit;font-weight:700;border:0;border-radius:16px;padding:22px 8px;color:#fff;background:#334155}
button:disabled{opacity:.35}button:active{transform:scale(.97)}#iniciar{background:#16a34a}#parar{background:#dc2626}#contesto{background:#2563eb}#saltar{background:#b45309}
.aviso{margin-top:12px;font-size:14px;color:#fbbf24;min-height:18px;text-align:center}input{font:inherit;font-size:28px;letter-spacing:6px;text-align:center;width:100%;padding:14px;border-radius:14px;border:1px solid #334155;background:#0b1220;color:#fff}
.punto{display:inline-block;width:10px;height:10px;border-radius:50%;background:#64748b;margin-right:6px}.punto.on{background:#22c55e}.punto.off{background:#ef4444}
</style></head><body>
<h1><span class="punto" id="punto"></span>Marki</h1><div class="sub" id="sub">Control desde tu celular</div>
<div id="par" class="card" hidden><div>Escribe el <b>código de 6 dígitos</b> que aparece en Marki, en tu Mac.</div><div style="margin-top:12px"><input id="cod" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000"></div>
<div class="bot" style="grid-template-columns:1fr"><button id="conectar" style="background:#2563eb">Conectar</button></div><div class="aviso" id="parAviso"></div></div>
<div id="ctl" hidden><div class="card"><div class="sub" id="filtro"></div><div class="nombre" id="nombre">—</div><div class="est" id="est"></div>
<div class="nums"><div><b id="n1">0</b><span>terminados</span></div><div><b id="n2">0</b><span>SMS</span></div><div><b id="n3">0</b><span>llamadas</span></div><div><b id="n4">0</b><span>contestaron</span></div></div></div>
<div class="bot"><button id="iniciar">▶ Iniciar</button><button id="parar">■ Parar</button><button id="contesto">Contestó</button><button id="saltar">Saltar lead</button></div><div class="aviso" id="aviso"></div></div>
<script>
const $=(i)=>document.getElementById(i);let clave="";try{clave=localStorage.getItem("markiClave")||""}catch(e){}
let ultimo={},ocupado=false;
function ver(){$("par").hidden=!!clave;$("ctl").hidden=!clave;if(!clave){$("punto").className="punto";$("sub").textContent="Falta conectar este celular"}}
async function pedir(ruta,cuerpo){const r=await fetch(ruta,{method:cuerpo?"POST":"GET",cache:"no-store",headers:{"X-Control":clave,...(cuerpo?{"Content-Type":"application/json"}:{})},body:cuerpo?JSON.stringify(cuerpo):undefined});
 if(r.status===401){clave="";try{localStorage.removeItem("markiClave")}catch(e){}ver();throw new Error("Este celular ya no está conectado")}
 if(!r.ok)throw new Error(r.status===429?"Demasiados intentos: espera 5 minutos":"La Mac no contestó ("+r.status+")");return r.json()}
$("conectar").onclick=async()=>{const c=$("cod").value.replace(/\\D/g,"");if(c.length!==6){$("parAviso").textContent="Son 6 dígitos";return}
 try{const j=await pedir("/emparejar",{codigo:c});if(j.clave){clave=j.clave;try{localStorage.setItem("markiClave",clave)}catch(e){}$("parAviso").textContent="";ver();tic()}else $("parAviso").textContent="Ese código no es o ya venció. Pide uno nuevo en la Mac."}catch(e){$("parAviso").textContent=e.message}};
function pinta(j){const e=j.estado||{};ultimo=e;$("punto").className="punto "+(j.conectado?"on":"off");
 $("sub").textContent=j.conectado?(e.corriendo?"Trabajando":"En espera"):"Marki no contesta: abre el Centro de Mando en tu Mac";
 $("filtro").textContent=e.filtro||"";$("nombre").textContent=j.conectado?(e.nombre||(e.corriendo?"Buscando lead…":"Sin lead")):"—";$("est").textContent=e.estado||"";
 $("n1").textContent=e.hechos||0;$("n2").textContent=e.sms||0;$("n3").textContent=e.llamadas||0;$("n4").textContent=e.contestaron||0;
 const c=j.conectado&&!ocupado;$("iniciar").disabled=!c||e.corriendo;$("parar").disabled=!c||!e.corriendo;$("contesto").disabled=!c||!e.corriendo;$("saltar").disabled=!c||!e.corriendo;
 if(j.en_cola&&j.en_cola.length)$("aviso").textContent="Enviando orden…";else if(!ocupado&&/Enviando/.test($("aviso").textContent))$("aviso").textContent=""}
async function tic(){if(!clave)return;try{pinta(await pedir("/estado"))}catch(e){$("punto").className="punto off";$("sub").textContent=e.message}}
async function orden(o,txt){if(ocupado)return;ocupado=true;$("aviso").textContent="Enviando orden…";try{await pedir("/orden",{orden:o});$("aviso").textContent=txt;if(navigator.vibrate)navigator.vibrate(30)}catch(e){$("aviso").textContent=e.message}
 setTimeout(()=>{ocupado=false;tic()},900)}
$("iniciar").onclick=()=>{if(confirm(ultimo.doSms?"Marki va a marcar y a MANDAR SMS, lead por lead. ¿Empezar?":"Marki va a empezar a trabajar los leads. ¿Empezar?"))orden("iniciar","Iniciando…")};
$("parar").onclick=()=>orden("parar","Parando…");$("contesto").onclick=()=>orden("contesto","Anotado: contestó");$("saltar").onclick=()=>orden("saltar","Saltando este lead…");
ver();tic();setInterval(tic,2000);
</script></body></html>"""


def hacer_manejador(control):
    class Celular(http.server.BaseHTTPRequestHandler):
        server_version = "Marki"
        sys_version = ""

        def log_message(self, fmt, *args):  # sin bitácora: la llave viaja en una cabecera y no debe quedar escrita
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
            self.end_headers()
            self.wfile.write(datos)

        def _puerta(self):
            ip = self.client_address[0]
            if not control.activo or not ip_local(ip):
                self._responde(403, {"error": "no"})
                return None
            if control.bloqueada(ip):
                self._responde(429, {"error": "espera"})
                return None
            return ip

        def _con_clave(self, ip):
            if control.clave_ok(self.headers.get("X-Control")):
                return True
            control.falla(ip)
            self._responde(401, {"error": "sin llave"})
            return False

        def do_GET(self):
            ip = self._puerta()
            if not ip:
                return
            ruta = self.path.split("?")[0].rstrip("/") or "/"
            if ruta == "/":
                return self._responde(200, PAGINA.encode("utf-8"), "text/html; charset=utf-8")
            if ruta == "/estado":
                return self._con_clave(ip) and self._responde(200, control.ver())
            self._responde(404, {"error": "no existe"})

        def do_POST(self):
            ip = self._puerta()
            if not ip:
                return
            ruta = self.path.split("?")[0].rstrip("/")
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n < 0 or n > 200:
                    return self._responde(413, {"error": "muy largo"})
                j = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
                if not isinstance(j, dict):
                    raise ValueError
            except (ValueError, UnicodeDecodeError):
                return self._responde(400, {"error": "no entendí"})
            if ruta == "/emparejar":
                return self._responde(200, {"clave": control.emparejar(str(j.get("codigo") or "")[:6], ip)})
            if ruta == "/orden":
                if not self._con_clave(ip):
                    return
                return self._responde(200, {"ok": True}) if control.ordenar(j.get("orden")) else self._responde(400, {"error": "orden desconocida"})
            self._responde(404, {"error": "no existe"})

        def do_PUT(self):
            self._responde(405, {"error": "no"})

        do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = do_PUT

    return Celular
