# =====================================================================
# Control de Marki desde el celular (misma WiFi).
#
# El puente normal sigue escuchando SOLO en 127.0.0.1. Este es OTRO servidor, chiquito y aparte, que el jefe prende
# a propósito y que sí escucha en la red de la casa (puerto 8766). Solo sabe hacer tres cosas:
#   GET  /            la página con los botones (no trae ningún dato)
#   POST /emparejar   cambia el código de 6 dígitos que se ve en la Mac por la llave de este celular
#   GET  /estado      cómo va Marki (nombre del lead y avance; nunca teléfono ni domicilio)
#   POST /orden       una de CUATRO órdenes fijas: iniciar, parar, contesto, saltar
#   GET  /resi        (v1.109.0) los clientes que contestaron a Resi y Resi 2 y están "por atender": nombre, plática,
#                     borrador y los últimos 4 dígitos de sus números (nunca el número completo ni el domicilio)
#   POST /resi/orden  una de DOS órdenes fijas sobre un caso: "mandar" (contestarle; la extensión pasa el SMS por las
#                     mismas reglas de siempre: horario, bajas, Cerebro, turno) o "cerrar" (Ya lo atendí)
# Nada del resto del puente (llaves, recetas, Cerebro, Rayo) se puede tocar desde aquí. Lo de Resi solo vive en la
# memoria del puente (no se escribe en disco) y se borra al apagar el control.
#
# Seguridad:
#   · Solo contesta a aparatos de la red local (IP privada) o de tu red privada de Tailscale (100.64.0.0/10, cifrada y
#     solo con tus aparatos: así funciona en la calle con datos). A cualquier otra IP: 403.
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
CUENTAS_RESI = ("rs", "rc")          # Resi (Sellers) y Resi 2 (Buyers)
ORDENES_RESI = ("mandar", "cerrar")
MAX_CASOS, MAX_CONV, MAX_SMS = 60, 6, 480
TAILSCALE = ipaddress.ip_network("100.64.0.0/10")
TAILSCALE6 = ipaddress.ip_network("fd7a:115c:a1e0::/48")


def ip_local(ip):
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
        if getattr(a, "ipv4_mapped", None):
            a = a.ipv4_mapped
        tailscale = a in TAILSCALE if a.version == 4 else a in TAILSCALE6
        return a.is_private or a.is_loopback or a.is_link_local or tailscale
    except ValueError:
        return False


def ip_tailscale():
    """La IP de esta Mac en Tailscale (100.x), si Tailscale está prendido. No manda nada a la red."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("100.100.100.100", 53))  # el DNS de Tailscale: solo averigua por qué tarjeta saldría
        ip = s.getsockname()[0]
        s.close()
        return ip if ipaddress.ip_address(ip) in TAILSCALE else ""
    except (OSError, ValueError):
        return ""


def _texto(v, n):
    t = "".join(ch for ch in str(v or "") if ch == "\n" or ch >= " ")
    return t[:n]


def _entero(v):
    try:
        return max(0, min(10**13, int(v or 0)))
    except (TypeError, ValueError):
        return 0


def limpiar_caso(c):
    """Lo único de un caso que puede llegar al celular (todo recortado). None si no sirve."""
    if not isinstance(c, dict):
        return None
    lead = str(c.get("id") or "")
    if not lead.isdigit() or len(lead) > 15:
        return None
    tels = []
    for t in (c.get("tels") or [])[:6]:
        d = "".join(ch for ch in str(t) if ch.isdigit())[-4:]
        tels.append("•••" + d if d else "•••")
    conv = []
    for m in (c.get("conv") or [])[-MAX_CONV:]:
        if isinstance(m, dict):
            conv.append({"dir": "in" if m.get("dir") == "in" else "out", "texto": _texto(m.get("texto"), 400), "t": _entero(m.get("t"))})
    return {"id": lead, "nombre": _texto(c.get("nombre"), 60), "cat": _texto(c.get("cat"), 20), "catTxt": _texto(c.get("catTxt"), 30),
            "urgente": bool(c.get("urgente")), "t": _entero(c.get("t")), "resumen": _texto(c.get("resumen"), 240),
            "borrador": _texto(c.get("borrador"), MAX_SMS), "etapa": _texto(c.get("etapa"), 40), "tels": tels, "conv": conv}


def direcciones(puerto):
    """Cómo se llega a esta Mac desde el celular: por su nombre (.local) y por su número de red."""
    salen = []
    try:
        nombre = socket.gethostname().split(".")[0]
        if nombre:
            salen.append(f"http://{nombre}.local:{puerto}")
    except OSError:
        pass
    ts = ip_tailscale()
    if ts:
        salen.append(f"http://{ts}:{puerto}")  # Tailscale: sirve fuera de casa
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
        self._resi_vacio()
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
            self._resi_vacio()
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
            self.resi_cola = {k: [] for k in CUENTAS_RESI}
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
                "pendientes": len(self.cola), "resi": True}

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

    # ---------- Resi y Resi 2 en el celular (v1.109.0) ----------
    def _resi_vacio(self):
        self.resi = {k: {"t": 0, "casos": []} for k in CUENTAS_RESI}
        self.resi_cola = {k: [] for k in CUENTAS_RESI}
        self.resi_res = []   # cómo salieron las órdenes: [{id, ok, msg, t}]

    def resi_latido(self, cuenta, casos, resultados=None):
        """Lo llama la extensión (Resi / Resi 2) cada pocos segundos: sube sus casos y recoge las órdenes del celular."""
        if cuenta not in CUENTAS_RESI:
            return {"error": "cuenta desconocida"}
        if not self.activo:
            return {"activo": False, "ordenes": []}
        limpios = [x for x in (limpiar_caso(c) for c in (casos or [])[:MAX_CASOS]) if x]
        with self.candado:
            self.resi[cuenta] = {"t": self.reloj(), "casos": limpios}
            for r in (resultados or [])[:20]:
                if isinstance(r, dict) and r.get("id"):
                    self.resi_res.append({"id": _texto(r.get("id"), 20), "ok": bool(r.get("ok")), "msg": _texto(r.get("msg"), 200), "t": self.reloj()})
            self.resi_res = self.resi_res[-20:]
            ordenes, self.resi_cola[cuenta] = self.resi_cola[cuenta], []
        return {"activo": True, "ordenes": ordenes}

    def resi_ver(self):
        ahora = self.reloj()
        cuentas = {}
        for k in CUENTAS_RESI:
            d = self.resi[k]
            vivo = bool(d["t"]) and ahora - d["t"] < VIEJO_SEG
            cuentas[k] = {"conectado": vivo, "casos": d["casos"] if vivo else [], "en_cola": len(self.resi_cola[k])}
        return {"cuentas": cuentas, "resultados": [r for r in self.resi_res if ahora - r["t"] < 600]}

    def resi_ordenar(self, j):
        """Valida una orden del celular. Regresa su id o "" si no sirve."""
        cuenta, tipo, caso = j.get("cuenta"), j.get("tipo"), str(j.get("caso") or "")
        if cuenta not in CUENTAS_RESI or tipo not in ORDENES_RESI or not caso.isdigit() or len(caso) > 15:
            return ""
        o = {"id": secrets.token_hex(4), "tipo": tipo, "caso": caso}
        if tipo == "mandar":
            texto = _texto(j.get("texto"), MAX_SMS + 1).strip()
            if not texto or len(texto) > MAX_SMS:
                return ""
            try:
                tel = int(j.get("tel") or 0)
            except (TypeError, ValueError):
                return ""
            if not 0 <= tel < 6:
                return ""
            o.update({"texto": texto, "tel": tel})
        with self.candado:
            if not any(c["id"] == caso for c in self.resi[cuenta]["casos"]):
                return ""  # ese caso ya no está "por atender"
            if len(self.resi_cola[cuenta]) >= 10:
                return ""
            self.resi_cola[cuenta].append(o)
        return o["id"]


PAGINA = """<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="theme-color" content="#0b1220"><title>Centro de Mando</title><style>
*{box-sizing:border-box}body{margin:0;font:17px/1.35 -apple-system,system-ui,sans-serif;background:#0b1220;color:#e5e7eb;padding:14px 14px calc(18px + env(safe-area-inset-bottom));-webkit-tap-highlight-color:transparent}
h1{font-size:20px;margin:0 0 2px}.sub{color:#94a3b8;font-size:14px}.card{background:#111a2e;border:1px solid #1f2a44;border-radius:16px;padding:14px;margin-top:14px}
.nombre{font-size:26px;font-weight:700;line-height:1.15;min-height:30px}.est{color:#cbd5e1;font-size:15px;margin-top:4px;min-height:20px}
.nums{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;text-align:center;margin-top:12px}.nums b{display:block;font-size:22px}.nums span{font-size:11px;color:#94a3b8}
.bot{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:16px}button{font:inherit;font-weight:700;border:0;border-radius:16px;padding:22px 8px;color:#fff;background:#334155}
button:disabled{opacity:.35}button:active{transform:scale(.97)}#iniciar{background:#16a34a}#parar{background:#dc2626}#contesto{background:#2563eb}#saltar{background:#b45309}
.aviso{margin-top:12px;font-size:14px;color:#fbbf24;min-height:18px;text-align:center}input{font:inherit;font-size:28px;letter-spacing:6px;text-align:center;width:100%;padding:14px;border-radius:14px;border:1px solid #334155;background:#0b1220;color:#fff}
.punto{display:inline-block;width:10px;height:10px;border-radius:50%;background:#64748b;margin-right:6px}.punto.on{background:#22c55e}.punto.off{background:#ef4444}
#tabs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}#tabs button{padding:12px 8px;border-radius:12px;background:#1e293b;font-size:16px}#tabs button.on{background:#2563eb}
.badge{display:inline-block;min-width:22px;padding:1px 7px;border-radius:999px;background:#ef4444;font-size:13px;margin-left:6px}.badge:empty{display:none}
.cta{font-size:13px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:.06em;margin:18px 2px 0}
.caso{background:#111a2e;border:1px solid #1f2a44;border-radius:16px;padding:12px;margin-top:10px}.caso.urg{border-color:#f59e0b}
.cab{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.cab b{font-size:18px}.hace{font-size:12px;color:#94a3b8;white-space:nowrap}
.tag{display:inline-block;font-size:12px;padding:1px 8px;border-radius:999px;background:#334155;margin:4px 6px 0 0}.tag.hot{background:#b91c1c}.tag.int{background:#15803d}
.res{font-size:14px;color:#cbd5e1;margin-top:6px}.msg{font-size:15px;padding:8px 10px;border-radius:12px;margin-top:6px;max-width:88%;white-space:pre-wrap;word-wrap:break-word}
.msg.in{background:#1e293b}.msg.out{background:#1d4ed8;margin-left:auto}.msg small{display:block;font-size:11px;color:#94a3b8;margin-top:2px}.msg.out small{color:#bfdbfe}
textarea{width:100%;min-height:92px;margin-top:10px;font:inherit;font-size:16px;padding:10px;border-radius:12px;border:1px solid #334155;background:#0b1220;color:#fff}
select{width:100%;margin-top:8px;font:inherit;padding:10px;border-radius:12px;background:#0b1220;color:#fff;border:1px solid #334155}
.acc{display:grid;grid-template-columns:2fr 1fr;gap:8px;margin-top:10px}.acc button{padding:14px 6px;font-size:16px}.mandar{background:#16a34a}.cerrar{background:#475569}
.lofty{display:block;margin-top:10px;font-size:14px;color:#93c5fd;text-align:center}.cuenta{font-size:12px;color:#94a3b8;text-align:right;margin-top:4px}
.vacio{color:#94a3b8;font-size:15px;text-align:center;padding:18px 8px}
</style></head><body>
<h1><span class="punto" id="punto"></span><span id="titulo">Marki</span></h1><div class="sub" id="sub">Control desde tu celular</div>
<div id="par" class="card" hidden><div>Escribe el <b>código de 6 dígitos</b> que aparece en Marki, en tu Mac.</div><div style="margin-top:12px"><input id="cod" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000"></div>
<div class="bot" style="grid-template-columns:1fr"><button id="conectar" style="background:#2563eb">Conectar</button></div><div class="aviso" id="parAviso"></div></div>
<nav id="tabs" hidden><button data-t="marki" class="on">Marki</button><button data-t="resi">Resi<span class="badge" id="badge"></span></button></nav>
<div id="ctl" hidden><div class="card"><div class="sub" id="filtro"></div><div class="nombre" id="nombre">—</div><div class="est" id="est"></div>
<div class="nums"><div><b id="n1">0</b><span>terminados</span></div><div><b id="n2">0</b><span>SMS</span></div><div><b id="n3">0</b><span>llamadas</span></div><div><b id="n4">0</b><span>contestaron</span></div></div></div>
<div class="bot"><button id="iniciar">▶ Iniciar</button><button id="parar">■ Parar</button><button id="contesto">Contestó</button><button id="saltar">Saltar lead</button></div><div class="aviso" id="aviso"></div></div>
<div id="resi" hidden><div class="aviso" id="resiAviso"></div><div id="resiLista"></div></div>
<script>
const $=(i)=>document.getElementById(i);let clave="";try{clave=localStorage.getItem("markiClave")||""}catch(e){}
const NL=String.fromCharCode(10);let ultimo={},ocupado=false,tab="marki";try{tab=localStorage.getItem("ctlTab")||"marki"}catch(e){}
function ver(){$("par").hidden=!!clave;$("tabs").hidden=!clave;$("ctl").hidden=!clave||tab!=="marki";$("resi").hidden=!clave||tab!=="resi";
 document.querySelectorAll("#tabs button").forEach((b)=>b.classList.toggle("on",b.dataset.t===tab));$("titulo").textContent=tab==="resi"?"Resi":"Marki";
 if(!clave){$("punto").className="punto";$("sub").textContent="Falta conectar este celular"}}
document.querySelectorAll("#tabs button").forEach((b)=>b.onclick=()=>{tab=b.dataset.t;try{localStorage.setItem("ctlTab",tab)}catch(e){}ver();tic()});
async function pedir(ruta,cuerpo){const r=await fetch(ruta,{method:cuerpo?"POST":"GET",cache:"no-store",headers:{"X-Control":clave,...(cuerpo?{"Content-Type":"application/json"}:{})},body:cuerpo?JSON.stringify(cuerpo):undefined});
 if(r.status===401){clave="";try{localStorage.removeItem("markiClave")}catch(e){}ver();throw new Error("Este celular ya no está conectado")}
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(r.status===429?"Demasiados intentos: espera 5 minutos":(j.error||("La Mac no contestó ("+r.status+")")));return j}
$("conectar").onclick=async()=>{const c=$("cod").value.replace(/[^0-9]/g,"");if(c.length!==6){$("parAviso").textContent="Son 6 dígitos";return}
 try{const j=await pedir("/emparejar",{codigo:c});if(j.clave){clave=j.clave;try{localStorage.setItem("markiClave",clave)}catch(e){}$("parAviso").textContent="";ver();tic()}else $("parAviso").textContent="Ese código no es o ya venció. Pide uno nuevo en la Mac."}catch(e){$("parAviso").textContent=e.message}};
function pinta(j){const e=j.estado||{};ultimo=e;if(tab==="marki"){$("punto").className="punto "+(j.conectado?"on":"off");
 $("sub").textContent=j.conectado?(e.corriendo?"Trabajando":"En espera"):"Marki no contesta: abre el Centro de Mando en tu Mac"}
 $("filtro").textContent=e.filtro||"";$("nombre").textContent=j.conectado?(e.nombre||(e.corriendo?"Buscando lead…":"Sin lead")):"—";$("est").textContent=e.estado||"";
 $("n1").textContent=e.hechos||0;$("n2").textContent=e.sms||0;$("n3").textContent=e.llamadas||0;$("n4").textContent=e.contestaron||0;
 const c=j.conectado&&!ocupado;$("iniciar").disabled=!c||e.corriendo;$("parar").disabled=!c||!e.corriendo;$("contesto").disabled=!c||!e.corriendo;$("saltar").disabled=!c||!e.corriendo;
 if(j.en_cola&&j.en_cola.length)$("aviso").textContent="Enviando orden…";else if(!ocupado&&/Enviando/.test($("aviso").textContent))$("aviso").textContent=""}
// ---------- Resi y Resi 2 ----------
const borr={},mias={},vistos=new Set();let huella="",primera=true;
const el=(t,cls,txt)=>{const e=document.createElement(t);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
const hace=(t)=>{if(!t)return"";const m=Math.round((Date.now()-t)/60000);return m<1?"ahora":m<60?"hace "+m+" min":m<1440?"hace "+Math.round(m/60)+" h":"hace "+Math.round(m/1440)+" d"};
function caso(cuenta,c){const k=cuenta+":"+c.id,d=el("div","caso"+(c.urgente||c.cat==="caliente"?" urg":""));
 const cab=el("div","cab");cab.append(el("b",null,c.nombre||"(sin nombre)"),el("span","hace",hace(c.t)));d.append(cab);
 const tags=el("div");tags.append(el("span","tag"+(c.cat==="caliente"?" hot":c.cat==="interesado"?" int":""),c.catTxt||c.cat||""));if(c.urgente)tags.append(el("span","tag hot","urgente"));if(c.etapa)tags.append(el("span","tag",c.etapa));d.append(tags);
 if(c.resumen)d.append(el("div","res",c.resumen));
 for(const m of c.conv||[]){const b=el("div","msg "+m.dir,m.texto||"(sin texto)");b.append(el("small",null,(m.dir==="in"?"Cliente · ":"Tú · ")+hace(m.t)));d.append(b)}
 const ta=el("textarea");ta.value=borr[k]!=null?borr[k]:(c.borrador||"");ta.placeholder="Escribe tu respuesta…";ta.oninput=()=>{borr[k]=ta.value};d.append(ta);
 let sel=null;if((c.tels||[]).length>1){sel=el("select");c.tels.forEach((t,i)=>{const o=el("option",null,"Al número "+t);o.value=String(i);sel.append(o)});d.append(sel)}
 const acc=el("div","acc"),bm=el("button","mandar","Mandar"),bc=el("button","cerrar","Ya lo atendí");acc.append(bm,bc);d.append(acc);
 bm.onclick=async()=>{const texto=ta.value.trim();if(!texto){aviso("El mensaje está vacío.");return}const tel=sel?Number(sel.value):0;
  if(!confirm("Mandar a "+(c.nombre||"este cliente")+" ("+((c.tels||[])[tel]||"")+"):"+NL+NL+texto+NL+NL+"Un SMS mandado ya no se puede borrar."))return;
  await orden(cuenta,{tipo:"mandar",caso:c.id,texto,tel},bm,"Enviando… lo manda tu Mac con las reglas de siempre.")};
 bc.onclick=()=>orden(cuenta,{tipo:"cerrar",caso:c.id},bc,"Listo: lo quito de por atender.");
 const a=el("a","lofty","Abrir en Lofty ↗");a.href="https://crm.lofty.com/admin/home/detail?leadId="+encodeURIComponent(c.id);a.target="_blank";a.rel="noopener noreferrer";d.append(a);
 return d}
function aviso(t){$("resiAviso").textContent=t||""}
async function orden(cuenta,o,b,txt){b.disabled=true;try{const j=await pedir("/resi/orden",{cuenta,...o});mias[j.id]=Date.now();aviso(txt);if(navigator.vibrate)navigator.vibrate(30)}catch(e){aviso(e.message);b.disabled=false}}
function pintaResi(j){const cs=j.cuentas||{},rs=cs.rs||{},rc=cs.rc||{};const n=(rs.casos||[]).length+(rc.casos||[]).length;$("badge").textContent=n?String(n):"";
 for(const r of j.resultados||[])if(mias[r.id]){delete mias[r.id];aviso((r.ok?"✓ ":"✗ ")+r.msg)}
 let nuevos=0;for(const [k,d] of [["rs",rs],["rc",rc]])for(const c of d.casos||[]){const id=k+":"+c.id+":"+(c.conv||[]).length;if(!vistos.has(id)){vistos.add(id);nuevos++}}
 if(nuevos&&!primera&&navigator.vibrate)navigator.vibrate([60,60,60]);primera=false;
 if(tab!=="resi")return;
 const vivo=rs.conectado||rc.conectado;$("punto").className="punto "+(vivo?"on":"off");
 $("sub").textContent=vivo?(n?n+" por atender":"Nadie esperando respuesta"):"Resi no contesta: abre el Centro de Mando en tu Mac";
 const h=JSON.stringify([rs.conectado,rc.conectado,rs.casos,rc.casos]);const enfocado=document.activeElement&&document.activeElement.tagName==="TEXTAREA";
 if(h===huella||enfocado)return;huella=h;const L=$("resiLista");L.textContent="";
 for(const [k,nombre,d] of [["rs","Resi · Sellers",rs],["rc","Resi 2 · Buyers",rc]]){L.append(el("div","cta",nombre+(d.conectado?"":" · sin conexión")));
  if(!(d.casos||[]).length){L.append(el("div","vacio",d.conectado?"Nadie esperando respuesta.":"Abre el Centro de Mando en tu Mac."));continue}
  for(const c of d.casos)L.append(caso(k,c))}}
async function tic(){if(!clave)return;try{if(tab==="marki")pinta(await pedir("/estado"));pintaResi(await pedir("/resi"))}catch(e){$("punto").className="punto off";$("sub").textContent=e.message}}
async function ordenM(o,txt){if(ocupado)return;ocupado=true;$("aviso").textContent="Enviando orden…";try{await pedir("/orden",{orden:o});$("aviso").textContent=txt;if(navigator.vibrate)navigator.vibrate(30)}catch(e){$("aviso").textContent=e.message}
 setTimeout(()=>{ocupado=false;tic()},900)}
$("iniciar").onclick=()=>{if(confirm(ultimo.doSms?"Marki va a marcar y a MANDAR SMS, lead por lead. ¿Empezar?":"Marki va a empezar a trabajar los leads. ¿Empezar?"))ordenM("iniciar","Iniciando…")};
$("parar").onclick=()=>ordenM("parar","Parando…");$("contesto").onclick=()=>ordenM("contesto","Anotado: contestó");$("saltar").onclick=()=>ordenM("saltar","Saltando este lead…");
ver();tic();setInterval(tic,3000);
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
            self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'")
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
            if ruta == "/resi":
                return self._con_clave(ip) and self._responde(200, control.resi_ver())
            self._responde(404, {"error": "no existe"})

        def do_POST(self):
            ip = self._puerta()
            if not ip:
                return
            ruta = self.path.split("?")[0].rstrip("/")
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n < 0 or n > (4000 if ruta == "/resi/orden" else 200):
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
            if ruta == "/resi/orden":
                if not self._con_clave(ip):
                    return
                oid = control.resi_ordenar(j)
                return self._responde(200, {"ok": True, "id": oid}) if oid else self._responde(400, {"error": "orden no válida o ese cliente ya no está por atender"})
            self._responde(404, {"error": "no existe"})

        def do_PUT(self):
            self._responde(405, {"error": "no"})

        do_DELETE = do_PATCH = do_OPTIONS = do_HEAD = do_PUT

    return Celular
