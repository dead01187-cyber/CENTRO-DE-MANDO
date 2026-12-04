# =====================================================================
# Control de Marki desde el celular (misma WiFi).
#
# El puente normal sigue escuchando SOLO en 127.0.0.1. Este es OTRO servidor, chiquito y aparte, que el jefe prende
# a propósito y que sí escucha en la red de la casa (puerto 8766). Solo sabe hacer tres cosas:
#   GET  /            la página con los botones (no trae ningún dato)
#   POST /emparejar   cambia el código de 6 dígitos que se ve en la Mac por la llave de este celular
#   GET  /estado      cómo va Marki (nombre del lead, avance y los últimos 4 dígitos de sus números; nunca el número
#                     completo ni el domicilio)
#   POST /orden       una de CINCO órdenes fijas: iniciar, parar, noactive (mover a No Active Plans), saltar y
#                     quitar (v1.117.0: borrar del lead en turno el número que termina en esos 4 dígitos)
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
ORDENES = ("iniciar", "parar", "noactive", "saltar", "quitar")  # v1.117.0: "noactive" en vez de "contesto", y "quitar"
MAX_TELS = 8
CODIGO_SEG = 600
VIEJO_SEG = 12          # si Marki no manda su estado en este tiempo, el celular dice "sin conexión"
TEXTOS = {"nombre": 60, "estado": 140, "filtro": 60}
NUMEROS = ("hechos", "sms", "llamadas", "contestaron", "errores", "pendientes")
CUENTAS_RESI = ("rs", "rc")          # Resi (Sellers) y Resi 2 (Buyers)
ORDENES_RESI = ("mandar", "cerrar", "etapa")  # v1.112.0: también mover la etapa (pipeline) en Lofty
MAX_CASOS, MAX_CONV, MAX_SMS = 60, 6, 480
MAX_ID = 20   # v1.115.0: los leadId reales de Lofty ya tienen 16 dígitos (antes se cortaba en 15 y no llegaba ninguno al celular)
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
    if not lead.isdigit() or len(lead) > MAX_ID:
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
            "borrador": _texto(c.get("borrador"), MAX_SMS), "etapa": _texto(c.get("etapa"), 40), "sugerida": _texto(c.get("sugerida"), 40),
            "tels": tels, "conv": conv}


def nombre_etapa(v):
    """Una etapa de Lofty que manda el celular: una línea, sin nada raro, de 1 a 40 letras. "" si no sirve."""
    t = " ".join(_texto(v, 80).split())
    if not 1 <= len(t) <= 40 or any(ch in t for ch in "<>{}[]|`$;="):
        return ""
    return t


def limpiar_info(i):
    """Cómo le va a Resi leyendo Lofty (v1.114.0): solo números, una hora y un error corto. Nada de nombres ni teléfonos."""
    i = i if isinstance(i, dict) else {}
    out = {"revisado": _entero(i.get("revisado")), "error": " ".join(_texto(i.get("error"), 120).split())}
    for k in ("entraron", "atender", "bajas", "contestados", "otros"):
        out[k] = min(_entero(i.get(k)), 100000)
    return out


def limpiar_etapas(lista):
    salen = []
    for e in (lista if isinstance(lista, list) else [])[:40]:
        t = nombre_etapa(e) if isinstance(e, str) else ""
        if t and t not in salen:
            salen.append(t)
    return salen[:30]


HACE = ("sms", "llamar", "ambos")
TIPOS_LEAD = ("", "1", "2")   # todos, Sellers, Buyers (tipos de Lofty)


def limpiar_ajustes(j):
    """Qué leads trabaja Marki y qué hace con ellos, como lo manda el celular (v1.113.0). None si algo no sirve."""
    if not isinstance(j, dict):
        return None
    etapa = nombre_etapa(j.get("etapa"))
    tag = j.get("tag") or ""
    tag = nombre_etapa(tag) if isinstance(tag, str) and tag.strip() else ""
    if (j.get("tag") or "") and not tag:
        return None
    tipo, hace = str(j.get("tipo") or ""), str(j.get("hace") or "")
    if not etapa or tipo not in TIPOS_LEAD or hace not in HACE:
        return None
    return {"etapa": etapa, "tag": tag, "tipo": tipo, "hace": hace}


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
        self.ajustes_pend = None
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
            self.codigo, self.cola, self.ajustes_pend = "", [], None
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
            self.ajustes_pend = None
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

    def ordenar(self, orden, lead=None, tel=None):
        if orden not in ORDENES:
            return False
        if orden == "quitar":
            # Solo un número del lead que Marki tiene en pantalla ahorita (lead y últimos 4 dígitos tienen que coincidir)
            lead, tel = str(lead or ""), str(tel or "")
            e = self.estado
            if not (lead.isdigit() and len(lead) <= MAX_ID and len(tel) == 4 and tel.isdigit()):
                return False
            if not e.get("corriendo") or e.get("lead") != lead or tel not in (e.get("tels") or []):
                return False
            orden = f"quitar:{lead}:{tel}"
        with self.candado:
            if orden not in self.cola:
                self.cola.append(orden)
            self.cola = self.cola[-6:]
        return True

    def ajustar(self, j):
        """El celular cambia qué leads trabaja Marki y qué hace con ellos. Solo con Marki parado."""
        a = limpiar_ajustes(j)
        if not a:
            return "ajustes no válidos"
        with self.candado:
            if self.estado.get("corriendo"):
                return "Marki está trabajando: párala primero"
            self.ajustes_pend = a
        return ""

    def ver(self):
        edad = self.reloj() - self.estado_t if self.estado_t else None
        return {"conectado": edad is not None and edad < VIEJO_SEG, "estado": self.estado if edad is not None and edad < VIEJO_SEG else {}, "en_cola": list(self.cola),
                "ajustando": bool(self.ajustes_pend)}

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
        lead = str((estado or {}).get("lead") or "")
        limpio["lead"] = lead if lead.isdigit() and len(lead) <= MAX_ID else ""
        tels = []
        for t in ((estado or {}).get("tels") or [])[:MAX_TELS] if isinstance((estado or {}).get("tels"), list) else []:
            t = str(t)
            if len(t) == 4 and t.isdigit() and t not in tels:
                tels.append(t)
        limpio["tels"] = tels if limpio["lead"] else []
        aj = (estado or {}).get("ajustes")
        limpio["ajustes"] = (limpiar_ajustes(aj) or {}) if isinstance(aj, dict) else {}
        limpio["opciones"] = limpiar_etapas((estado or {}).get("opciones"))
        with self.candado:
            self.estado, self.estado_t = limpio, self.reloj()
            ordenes, self.cola = self.cola, []
            ajustes, self.ajustes_pend = self.ajustes_pend, None
        r = {"ordenes": ordenes if self.activo else [], "activo": self.activo}
        if ajustes and self.activo:
            r["ajustes"] = ajustes
        return r

    # ---------- Resi y Resi 2 en el celular (v1.109.0) ----------
    def _resi_vacio(self):
        self.resi = {k: {"t": 0, "casos": [], "etapas": []} for k in CUENTAS_RESI}
        self.resi_cola = {k: [] for k in CUENTAS_RESI}
        self.resi_res = []   # cómo salieron las órdenes: [{id, ok, msg, t}]

    def resi_latido(self, cuenta, casos, resultados=None, etapas=None, info=None):
        """Lo llama la extensión (Resi / Resi 2) cada pocos segundos: sube sus casos y recoge las órdenes del celular."""
        if cuenta not in CUENTAS_RESI:
            return {"error": "cuenta desconocida"}
        if not self.activo:
            return {"activo": False, "ordenes": []}
        limpios = [x for x in (limpiar_caso(c) for c in (casos or [])[:MAX_CASOS]) if x]
        with self.candado:
            self.resi[cuenta] = {"t": self.reloj(), "casos": limpios, "etapas": limpiar_etapas(etapas), "info": limpiar_info(info)}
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
            cuentas[k] = {"conectado": vivo, "casos": d["casos"] if vivo else [], "etapas": d.get("etapas", []) if vivo else [],
                          "info": d.get("info", {}) if vivo else {}, "en_cola": len(self.resi_cola[k])}
        return {"cuentas": cuentas, "resultados": [r for r in self.resi_res if ahora - r["t"] < 600]}

    def resi_ordenar(self, j):
        """Valida una orden del celular. Regresa su id o "" si no sirve."""
        cuenta, tipo, caso = j.get("cuenta"), j.get("tipo"), str(j.get("caso") or "")
        if cuenta not in CUENTAS_RESI or tipo not in ORDENES_RESI or not caso.isdigit() or len(caso) > MAX_ID:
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
        if tipo == "etapa":
            etapa = nombre_etapa(j.get("etapa"))
            if not etapa:
                return ""
            o["etapa"] = etapa
        with self.candado:
            if not any(c["id"] == caso for c in self.resi[cuenta]["casos"]):
                return ""  # ese caso ya no está "por atender"
            if len(self.resi_cola[cuenta]) >= 10:
                return ""
            self.resi_cola[cuenta].append(o)
        return o["id"]


PAGINA = """<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="theme-color" content="#4a4c53"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><title>Centro de Mando</title><style>
*{box-sizing:border-box}
:root{--vidrio:rgba(255,255,255,.62);--borde:rgba(255,255,255,.75);--texto:#1c1c1e;--gris:#6e6e73;--azul:#0a84ff;--verde:#30d158;--rojo:#ff453a;--naranja:#ff9f0a}
html{background:#4a4c53}
body{margin:0;min-height:100vh;font:17px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;letter-spacing:-.01em;color:var(--texto);
 padding:calc(14px + env(safe-area-inset-top)) 16px calc(22px + env(safe-area-inset-bottom));-webkit-tap-highlight-color:transparent;-webkit-font-smoothing:antialiased}
body::before{content:"";position:fixed;inset:-20%;z-index:-1;pointer-events:none;
 background:radial-gradient(38% 30% at 22% 12%,rgba(190,196,210,.55),transparent 70%),radial-gradient(36% 28% at 85% 30%,rgba(150,160,182,.5),transparent 72%),
 radial-gradient(45% 35% at 30% 78%,rgba(170,176,190,.4),transparent 70%),radial-gradient(40% 32% at 88% 88%,rgba(120,126,140,.5),transparent 70%),
 linear-gradient(160deg,#5a5d65 0%,#3f4147 48%,#53565e 100%)}
.vid,.card,.caso,input,textarea,select{background:var(--vidrio);-webkit-backdrop-filter:blur(26px) saturate(180%);backdrop-filter:blur(26px) saturate(180%);
 border:1px solid var(--borde);box-shadow:inset 0 1px 0 rgba(255,255,255,.9),inset 0 -1px 0 rgba(255,255,255,.25),0 10px 30px rgba(60,64,80,.14),0 1px 2px rgba(60,64,80,.08)}
h1{font-size:34px;font-weight:700;letter-spacing:-.025em;margin:4px 0 0;display:flex;align-items:center;color:#fff}.sub{color:rgba(255,255,255,.72);font-size:15px}.card .sub{color:var(--gris)}
.card{border-radius:26px;padding:18px;margin-top:16px}
.nombre{font-size:28px;font-weight:700;letter-spacing:-.02em;line-height:1.15;min-height:32px}.est{color:var(--gris);font-size:15px;margin-top:4px;min-height:20px}
.nums{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;text-align:center;margin-top:14px}.nums b{display:block;font-size:26px;font-weight:600;letter-spacing:-.02em}.nums span{font-size:11px;color:var(--gris)}
.bot{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:16px}
button{font:inherit;font-weight:600;border:1px solid rgba(255,255,255,.55);border-radius:22px;padding:22px 8px;color:#fff;background:rgba(120,120,128,.55);
 -webkit-backdrop-filter:blur(20px) saturate(180%);backdrop-filter:blur(20px) saturate(180%);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -8px 16px rgba(0,0,0,.06),0 8px 22px rgba(60,64,80,.18);transition:transform .15s,opacity .2s}
button:disabled{opacity:.38;box-shadow:inset 0 1px 0 rgba(255,255,255,.5)}button:active{transform:scale(.96)}
#iniciar,.mandar{background:linear-gradient(180deg,rgba(64,220,110,.92),rgba(36,190,80,.92))}#parar{background:linear-gradient(180deg,rgba(255,99,88,.92),rgba(235,60,50,.92))}
#noactive,#conectar{background:linear-gradient(180deg,rgba(40,150,255,.95),rgba(10,120,240,.95))!important}#saltar{background:linear-gradient(180deg,rgba(255,180,50,.95),rgba(245,145,10,.95))}
.cerrar{background:rgba(255,255,255,.5);color:var(--texto)}
.aviso{margin-top:12px;font-size:14px;color:#ffc861;min-height:18px;text-align:center;font-weight:500}
input{font:inherit;font-size:30px;font-weight:600;letter-spacing:8px;text-align:center;width:100%;padding:14px;border-radius:18px;color:var(--texto);outline:none}
input:focus,textarea:focus,select:focus{border-color:rgba(10,132,255,.6);box-shadow:0 0 0 4px rgba(10,132,255,.18),inset 0 1px 0 rgba(255,255,255,.9)}
.punto{display:inline-block;width:11px;height:11px;border-radius:50%;background:#aeaeb2;margin-right:9px;box-shadow:0 0 0 3px rgba(255,255,255,.7)}
.punto.on{background:var(--verde);box-shadow:0 0 0 3px rgba(255,255,255,.7),0 0 12px rgba(48,209,88,.8)}.punto.off{background:var(--rojo)}
#tabs{background:rgba(255,255,255,.16);-webkit-backdrop-filter:blur(26px) saturate(180%);backdrop-filter:blur(26px) saturate(180%);border:1px solid rgba(255,255,255,.28);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 10px 30px rgba(0,0,0,.25);display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;margin-top:16px;padding:4px;border-radius:18px;position:sticky;top:calc(6px + env(safe-area-inset-top));z-index:5}
#tabs button{padding:10px 8px;border-radius:14px;font-size:15px;background:transparent;border-color:transparent;box-shadow:none;color:#fff;-webkit-backdrop-filter:none;backdrop-filter:none}
#tabs button.on{color:var(--texto);background:rgba(255,255,255,.9);box-shadow:0 3px 10px rgba(60,64,80,.16),inset 0 1px 0 #fff}
.badge{display:inline-block;min-width:20px;padding:1px 6px;border-radius:999px;background:var(--rojo);color:#fff;font-size:12px;margin-left:6px;vertical-align:1px}.badge:empty{display:none}
.cta{font-size:13px;font-weight:600;color:rgba(255,255,255,.7);text-transform:uppercase;letter-spacing:.05em;margin:22px 6px 0}
.caso{border-radius:26px;padding:16px;margin-top:10px}.caso.urg{border-color:rgba(255,159,10,.75);box-shadow:inset 0 1px 0 #fff,0 0 0 2px rgba(255,159,10,.35),0 12px 30px rgba(255,159,10,.18)}
.cab{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.cab b{font-size:20px;font-weight:600;letter-spacing:-.015em}.hace{font-size:13px;color:var(--gris);white-space:nowrap}
.tag{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;background:rgba(120,120,128,.16);color:#3a3a3c;margin:6px 6px 0 0}
.tag.hot{background:rgba(255,69,58,.16);color:#d70015}.tag.int{background:rgba(48,209,88,.18);color:#1a7f37}
.res{font-size:15px;color:#3a3a3c;margin-top:8px}
.msg{font-size:16px;padding:9px 13px;border-radius:20px;margin-top:8px;max-width:84%;white-space:pre-wrap;word-wrap:break-word}
.msg.in{background:rgba(255,255,255,.85);border-bottom-left-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.msg.out{background:linear-gradient(180deg,#3a9bff,#0a7cff);color:#fff;margin-left:auto;border-bottom-right-radius:6px}
.msg small{display:block;font-size:11px;color:var(--gris);margin-top:3px}.msg.out small{color:rgba(255,255,255,.8)}
textarea{width:100%;min-height:96px;margin-top:12px;font:inherit;font-size:16px;padding:12px 14px;border-radius:18px;color:var(--texto);resize:vertical;outline:none}
select{width:100%;margin-top:8px;font:inherit;font-size:16px;padding:11px 14px;border-radius:16px;color:var(--texto);-webkit-appearance:none;appearance:none;outline:none}
.acc{display:grid;grid-template-columns:2fr 1fr;gap:10px;margin-top:12px}.acc button{padding:15px 6px;font-size:16px;border-radius:999px}
.lofty{display:block;margin-top:12px;font-size:15px;color:var(--azul);text-align:center;text-decoration:none;font-weight:500}.cuenta{font-size:12px;color:var(--gris);text-align:right;margin-top:4px}
.vacio{color:var(--gris);font-size:15px;text-align:center;padding:18px 8px}
.aj{margin-top:14px;padding-top:12px;border-top:1px solid rgba(60,64,80,.12);font-size:15px}
.aj .fila{display:flex;gap:10px;align-items:baseline;padding:3px 0}.aj .fila span{color:var(--gris);font-size:13px;width:58px;flex:none}.aj .fila b{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aj .link{background:none;border:0;box-shadow:none;color:var(--azul);padding:4px 0;font-size:14px;font-weight:600;-webkit-backdrop-filter:none;backdrop-filter:none}
.seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:3px;margin-top:8px;padding:3px;border-radius:14px;background:rgba(120,120,128,.16)}
.seg button{padding:8px 4px;font-size:14px;border-radius:11px;background:transparent;border:0;box-shadow:none;color:var(--texto);-webkit-backdrop-filter:none;backdrop-filter:none}.seg button.on{background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.12)}
.aj input.tag{font-size:16px;font-weight:400;letter-spacing:0;text-align:left;padding:11px 14px;border-radius:16px;margin-top:8px}
.aj .guardar{width:100%;margin-top:10px;padding:12px;font-size:15px;border-radius:999px;background:linear-gradient(180deg,#3d9bff,#0a84ff)}
.info{margin:14px 6px 0;font-size:13px;line-height:1.4;color:rgba(255,255,255,.78)}.info.mal{color:#ffb4ae;font-weight:600}
.tels{margin-top:8px}.tels .t{display:flex;align-items:center;justify-content:space-between;padding:7px 0;border-top:1px solid rgba(60,64,80,.10);font-size:16px;font-weight:600}
.tels .t button{padding:6px 12px;font-size:13px;border-radius:999px;background:linear-gradient(180deg,rgba(255,90,80,.95),rgba(230,50,45,.95))}
#noactive{font-size:14px}
.etapa{margin-top:12px;padding-top:12px;border-top:1px solid rgba(60,64,80,.12)}.et-txt{font-size:14px;color:var(--gris)}
.etapa .sug{display:block;width:100%;margin-top:8px;padding:12px 8px;font-size:15px;border-radius:999px;background:linear-gradient(180deg,rgba(255,180,50,.95),rgba(245,145,10,.95))}
</style></head><body>
<h1><span class="punto" id="punto"></span><span id="titulo">Marki</span></h1><div class="sub" id="sub">Control desde tu celular</div>
<div id="par" class="card" hidden><div>Escribe el <b>código de 6 dígitos</b> que aparece en Marki, en tu Mac.</div><div style="margin-top:12px"><input id="cod" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="000000"></div>
<div class="bot" style="grid-template-columns:1fr"><button id="conectar">Conectar</button></div><div class="aviso" id="parAviso"></div></div>
<nav id="tabs" hidden><button data-t="marki" class="on">Marki</button><button data-t="resi">Resi<span class="badge" id="badge"></span></button><button data-t="resi2">Resi 2<span class="badge" id="badge2"></span></button></nav>
<div id="ctl" hidden><div class="card"><div class="sub" id="filtro"></div><div class="nombre" id="nombre">—</div><div class="tels" id="tels"></div><div class="est" id="est"></div>
<div class="nums"><div><b id="n1">0</b><span>terminados</span></div><div><b id="n2">0</b><span>SMS</span></div><div><b id="n3">0</b><span>llamadas</span></div><div><b id="n4">0</b><span>contestaron</span></div></div>
<div class="aj" id="aj"><div class="fila"><span>Trabaja</span><b id="ajLeads">—</b></div><div class="fila"><span>Hace</span><b id="ajHace">—</b></div>
<button class="link" id="ajCambiar">Cambiar</button><div id="ajForm" hidden><select id="ajEtapa"></select><input class="tag" id="ajTag" maxlength="40" placeholder="Con el tag (opcional)">
<div class="seg" id="ajTipo"><button data-v="">Todos</button><button data-v="1">Sellers</button><button data-v="2">Buyers</button></div>
<div class="seg" id="ajHaceSeg"><button data-v="sms">SMS</button><button data-v="llamar">Llamar</button><button data-v="ambos">Los dos</button></div>
<button class="guardar" id="ajGuardar">Guardar</button></div></div></div>
<div class="bot"><button id="iniciar">▶ Iniciar</button><button id="parar">■ Parar</button><button id="noactive">Mover a No Active Plans</button><button id="saltar">Saltar lead</button></div><div class="aviso" id="aviso"></div></div>
<div id="resi" hidden><div class="info" id="resiInfo"></div><div class="aviso" id="resiAviso"></div><div id="resiLista"></div></div>
<script>
const $=(i)=>document.getElementById(i);let clave="";try{clave=localStorage.getItem("markiClave")||""}catch(e){}
const NL=String.fromCharCode(10);let ultimo={},ocupado=false,tab="marki";try{tab=localStorage.getItem("ctlTab")||"marki"}catch(e){}
function ver(){$("par").hidden=!!clave;$("tabs").hidden=!clave;$("ctl").hidden=!clave||tab!=="marki";$("resi").hidden=!clave||tab==="marki";
 document.querySelectorAll("#tabs button").forEach((b)=>b.classList.toggle("on",b.dataset.t===tab));$("titulo").textContent=tab==="resi"?"Resi":tab==="resi2"?"Resi 2":"Marki";huella="";
 if(!clave){$("punto").className="punto";$("sub").textContent="Falta conectar este celular"}}
document.querySelectorAll("#tabs button").forEach((b)=>b.onclick=()=>{tab=b.dataset.t;try{localStorage.setItem("ctlTab",tab)}catch(e){}ver();tic()});
async function pedir(ruta,cuerpo){const r=await fetch(ruta,{method:cuerpo?"POST":"GET",cache:"no-store",headers:{"X-Control":clave,...(cuerpo?{"Content-Type":"application/json"}:{})},body:cuerpo?JSON.stringify(cuerpo):undefined});
 if(r.status===401){clave="";try{localStorage.removeItem("markiClave")}catch(e){}ver();throw new Error("Este celular ya no está conectado")}
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(r.status===429?"Demasiados intentos: espera 5 minutos":(j.error||("La Mac no contestó ("+r.status+")")));return j}
$("conectar").onclick=async()=>{const c=$("cod").value.replace(/[^0-9]/g,"");if(c.length!==6){$("parAviso").textContent="Son 6 dígitos";return}
 try{const j=await pedir("/emparejar",{codigo:c});if(j.clave){clave=j.clave;try{localStorage.setItem("markiClave",clave)}catch(e){}$("parAviso").textContent="";ver();tic()}else $("parAviso").textContent="Ese código no es o ya venció. Pide uno nuevo en la Mac."}catch(e){$("parAviso").textContent=e.message}};
function pinta(j){const e=j.estado||{};ultimo=e;if(tab==="marki"){$("punto").className="punto "+(j.conectado?"on":"off");
 $("sub").textContent=j.conectado?(e.corriendo?"Trabajando":"En espera"):"Marki no contesta: abre el Centro de Mando en tu Mac"}
 $("filtro").textContent="";$("nombre").textContent=j.conectado?(e.nombre||(e.corriendo?"Buscando lead…":"Sin lead")):"—";$("est").textContent=e.estado||"";
 $("n1").textContent=e.hechos||0;$("n2").textContent=e.sms||0;$("n3").textContent=e.llamadas||0;$("n4").textContent=e.contestaron||0;
 const c=j.conectado&&!ocupado;$("iniciar").disabled=!c||e.corriendo;$("parar").disabled=!c||!e.corriendo;$("noactive").disabled=!c||!e.corriendo;
 pintaTels(j.conectado&&e.corriendo?e:{},c);$("saltar").disabled=!c||!e.corriendo;
 pintaAj(e,j);
 if(j.en_cola&&j.en_cola.length)$("aviso").textContent="Enviando orden…";else if(!ocupado&&/Enviando/.test($("aviso").textContent))$("aviso").textContent=""}
// ---------- Marki: quitar un número malo del lead en turno (v1.117.0; solo se ven los últimos 4 dígitos) ----------
let telsHuella="";function pintaTels(e,c){const ts=e.lead?(e.tels||[]):[];const h=e.lead+"|"+ts.join(",")+"|"+c;if(h===telsHuella)return;telsHuella=h;const T=$("tels");T.textContent="";
 for(const t of ts){const f=el("div","t","•••-"+t);const b=el("button",null,"Quitar");b.disabled=!c;b.onclick=()=>{if(confirm("¿Quitar el número que termina en "+t+" de "+(e.nombre||"este lead")+" en Lofty?"+NL+NL+"Ya no se le va a marcar ni mandar SMS a ese número."))ordenM("quitar","Quitando el número •••-"+t+"…",{lead:e.lead,tel:t})};f.append(b);T.append(f)}}
// ---------- Marki: qué leads trabaja y qué hace (v1.113.0) ----------
const TIPO={"":"Todos","1":"Sellers","2":"Buyers"},HACE={sms:"Manda SMS",llamar:"Llama",ambos:"Llama y manda SMS"};let aj={tipo:"",hace:"sms"};
function seg(id,v){document.querySelectorAll("#"+id+" button").forEach((b)=>b.classList.toggle("on",b.dataset.v===v))}
function pintaAj(e,j){const a=e.ajustes||{};$("ajLeads").textContent=a.etapa?[a.etapa,a.tag,TIPO[a.tipo||""]].filter(Boolean).join(" · "):"—";
 $("ajHace").textContent=j.ajustando?"Guardando…":(HACE[a.hace]||"—");$("ajCambiar").disabled=!j.conectado||!!e.corriendo;if(e.corriendo)$("ajForm").hidden=true}
$("ajCambiar").onclick=()=>{const f=$("ajForm");if(!f.hidden){f.hidden=true;return}const a=(ultimo.ajustes)||{};const s=$("ajEtapa");s.textContent="";
 const ops=[...new Set([a.etapa,...(ultimo.opciones||[])].filter(Boolean))];for(const x of ops){const o=el("option",null,x);o.value=x;s.append(o)}
 const oo=el("option",null,"Otra etapa…");oo.value="+otra";s.append(oo);s.value=a.etapa||ops[0]||"";
 $("ajTag").value=a.tag||"";aj={tipo:a.tipo||"",hace:a.hace||"sms"};seg("ajTipo",aj.tipo);seg("ajHaceSeg",aj.hace);f.hidden=false};
$("ajEtapa").onchange=()=>{if($("ajEtapa").value!=="+otra")return;const e=(prompt("Escribe el nombre exacto de la etapa en Lofty:")||"").trim();if(!e){$("ajEtapa").selectedIndex=0;return}
 const o=el("option",null,e);o.value=e;$("ajEtapa").prepend(o);$("ajEtapa").value=e};
document.querySelectorAll("#ajTipo button").forEach((b)=>b.onclick=()=>{aj.tipo=b.dataset.v;seg("ajTipo",aj.tipo)});
document.querySelectorAll("#ajHaceSeg button").forEach((b)=>b.onclick=()=>{aj.hace=b.dataset.v;seg("ajHaceSeg",aj.hace)});
$("ajGuardar").onclick=async()=>{const b=$("ajGuardar");b.disabled=true;
 try{await pedir("/ajustes",{etapa:$("ajEtapa").value,tag:$("ajTag").value.trim(),tipo:aj.tipo,hace:aj.hace});$("ajForm").hidden=true;$("aviso").textContent="Listo: Marki usa los ajustes nuevos.";if(navigator.vibrate)navigator.vibrate(30)}
 catch(e){$("aviso").textContent=e.message}b.disabled=false;tic()};
// ---------- Resi y Resi 2 ----------
const borr={},mias={},vistos=new Set();let huella="",primera=true;
const el=(t,cls,txt)=>{const e=document.createElement(t);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e};
const hace=(t)=>{if(!t)return"";const m=Math.round((Date.now()-t)/60000);return m<1?"ahora":m<60?"hace "+m+" min":m<1440?"hace "+Math.round(m/60)+" h":"hace "+Math.round(m/1440)+" d"};
function caso(cuenta,c,etapas){const k=cuenta+":"+c.id,d=el("div","caso"+(c.urgente||c.cat==="caliente"?" urg":""));
 const cab=el("div","cab");cab.append(el("b",null,c.nombre||"(sin nombre)"),el("span","hace",hace(c.t)));d.append(cab);
 const tags=el("div");tags.append(el("span","tag"+(c.cat==="caliente"?" hot":c.cat==="interesado"?" int":""),c.catTxt||c.cat||""));if(c.urgente)tags.append(el("span","tag hot","urgente"));if(c.etapa)tags.append(el("span","tag",c.etapa));d.append(tags);
 if(c.resumen)d.append(el("div","res",c.resumen));
 for(const m of c.conv||[]){const b=el("div","msg "+m.dir,m.texto||"(sin texto)");b.append(el("small",null,(m.dir==="in"?"Cliente · ":"Tú · ")+hace(m.t)));d.append(b)}
 const ta=el("textarea");ta.value=borr[k]!=null?borr[k]:(c.borrador||"");ta.placeholder="Escribe tu respuesta…";ta.oninput=()=>{borr[k]=ta.value};d.append(ta);
 let sel=null;if((c.tels||[]).length>1){sel=el("select","tel");c.tels.forEach((t,i)=>{const o=el("option",null,"Al número "+t);o.value=String(i);sel.append(o)});d.append(sel)}
 const acc=el("div","acc"),bm=el("button","mandar","Mandar"),bc=el("button","cerrar","Ya lo atendí");acc.append(bm,bc);d.append(acc);
 bm.onclick=async()=>{const texto=ta.value.trim();if(!texto){aviso("El mensaje está vacío.");return}const tel=sel?Number(sel.value):0;
  if(!confirm("Mandar a "+(c.nombre||"este cliente")+" ("+((c.tels||[])[tel]||"")+"):"+NL+NL+texto+NL+NL+"Un SMS mandado ya no se puede borrar."))return;
  await orden(cuenta,{tipo:"mandar",caso:c.id,texto,tel},bm,"Enviando… lo manda tu Mac con las reglas de siempre.")};
 bc.onclick=()=>orden(cuenta,{tipo:"cerrar",caso:c.id},bc,"Listo: lo quito de por atender.");
 const et=el("div","etapa");et.append(el("div","et-txt","Etapa en Lofty: "+(c.etapa||"?")));
 if(c.sugerida&&c.sugerida!==c.etapa){const bs=el("button","sug","Mover a “"+c.sugerida+"” (sugerida)");bs.onclick=()=>moverEt(cuenta,c,c.sugerida,bs);et.append(bs)}
 const se=el("select","mover"),o0=el("option",null,"Mover etapa en Lofty…");o0.value="";se.append(o0);
 for(const e of etapas||[])if(e!==c.etapa){const o=el("option",null,e);o.value=e;se.append(o)}
 const oo=el("option",null,"Otra etapa…");oo.value="+otra";se.append(oo);
 se.onchange=()=>{let e=se.value;se.value="";if(!e)return;if(e==="+otra"){e=(prompt("Escribe el nombre exacto de la etapa en Lofty:")||"").trim();if(!e)return}moverEt(cuenta,c,e,se)};
 et.append(se);d.append(et);
 const a=el("a","lofty","Abrir en Lofty ↗");a.href="https://crm.lofty.com/admin/home/detail?leadId="+encodeURIComponent(c.id);a.target="_blank";a.rel="noopener noreferrer";d.append(a);
 return d}
function aviso(t){$("resiAviso").textContent=t||""}
function moverEt(cuenta,c,e,b){if(!confirm("Mover a "+(c.nombre||"este cliente")+" de “"+(c.etapa||"?")+"” a “"+e+"” en Lofty?"))return;
 orden(cuenta,{tipo:"etapa",caso:c.id,etapa:e},b,"Moviendo la etapa… lo hace tu Mac y revisa que Lofty la cambió.")}
async function orden(cuenta,o,b,txt){b.disabled=true;try{const j=await pedir("/resi/orden",{cuenta,...o});mias[j.id]=Date.now();aviso(txt);if(navigator.vibrate)navigator.vibrate(30)}catch(e){aviso(e.message);b.disabled=false}}
function pintaResi(j){const cs=j.cuentas||{},rs=cs.rs||{},rc=cs.rc||{};const n1=(rs.casos||[]).length,n2=(rc.casos||[]).length;$("badge").textContent=n1?String(n1):"";$("badge2").textContent=n2?String(n2):"";
 for(const r of j.resultados||[])if(mias[r.id]){delete mias[r.id];aviso((r.ok?"✓ ":"✗ ")+r.msg)}
 let nuevos=0;for(const [k,d] of [["rs",rs],["rc",rc]])for(const c of d.casos||[]){const id=k+":"+c.id+":"+(c.conv||[]).length;if(!vistos.has(id)){vistos.add(id);nuevos++}}
 if(nuevos&&!primera&&navigator.vibrate)navigator.vibrate([60,60,60]);primera=false;
 if(tab==="marki")return;
 const k=tab==="resi2"?"rc":"rs",d=k==="rc"?rc:rs,n=(d.casos||[]).length,quien=k==="rc"?"Resi 2":"Resi";$("punto").className="punto "+(d.conectado?"on":"off");
 $("sub").textContent=d.conectado?(k==="rc"?"Texi 2 · cuenta de Mark · ":"Texi y Compri · cuenta de Daniel · ")+(n?n+" por atender":"nadie esperando"):quien+" no contesta: abre el Centro de Mando en tu Mac";
 const inf=d.info||{},ii=$("resiInfo");ii.className="info"+(inf.error?" mal":"");
 ii.textContent=!d.conectado?"":inf.error?"⚠ "+inf.error:(inf.revisado?"Revisó Lofty "+hace(inf.revisado):"Todavía no revisa Lofty")+" · 24 h: "+(inf.entraron||0)+" respondieron"+
  (inf.entraron?" ("+[[inf.atender,"por atender"],[inf.bajas,"bajas"],[inf.contestados,"ya contestados"],[inf.otros,"otros"]].filter((x)=>x[0]).map((x)=>x[0]+" "+x[1]).join(", ")+")":"");
 const h=JSON.stringify([k,d.conectado,d.casos,d.etapas]);const enfocado=document.activeElement&&["TEXTAREA","SELECT"].includes(document.activeElement.tagName);
 if(h===huella||enfocado)return;huella=h;const L=$("resiLista");L.textContent="";
 if(!n){L.append(el("div","card vacio",d.conectado?"Nadie esperando respuesta.":"Abre el Centro de Mando en tu Mac."));return}
 for(const c of d.casos)L.append(caso(k,c,d.etapas))}
async function tic(){if(!clave)return;try{if(tab==="marki")pinta(await pedir("/estado"));pintaResi(await pedir("/resi"))}catch(e){$("punto").className="punto off";$("sub").textContent=e.message}}
async function ordenM(o,txt,mas){if(ocupado)return;ocupado=true;$("aviso").textContent="Enviando orden…";try{await pedir("/orden",{orden:o,...(mas||{})});$("aviso").textContent=txt;if(navigator.vibrate)navigator.vibrate(30)}catch(e){$("aviso").textContent=e.message}
 setTimeout(()=>{ocupado=false;tic()},900)}
$("iniciar").onclick=()=>{if(confirm(ultimo.doSms?"Marki va a marcar y a MANDAR SMS, lead por lead. ¿Empezar?":"Marki va a empezar a trabajar los leads. ¿Empezar?"))ordenM("iniciar","Iniciando…")};
$("parar").onclick=()=>ordenM("parar","Parando…");$("noactive").onclick=()=>{if(confirm("¿Mover a "+(ultimo.nombre||"este lead")+" a No Active Plans?"))ordenM("noactive","Se mueve a No Active Plans…")};$("saltar").onclick=()=>ordenM("saltar","Saltando este lead…");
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
                if n < 0 or n > (4000 if ruta == "/resi/orden" else 600 if ruta == "/ajustes" else 200):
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
                return self._responde(200, {"ok": True}) if control.ordenar(j.get("orden"), j.get("lead"), j.get("tel")) else self._responde(400, {"error": "orden desconocida"})
            if ruta == "/ajustes":
                if not self._con_clave(ip):
                    return
                err = control.ajustar(j)
                return self._responde(400, {"error": err}) if err else self._responde(200, {"ok": True})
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
