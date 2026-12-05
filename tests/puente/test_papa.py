# =====================================================================
# Celular de mi papá (v1.116.0): servidor aparte, solo LEE el lead que Marki está marcando.
# Otra llave, otro código, sin órdenes; la llamada se borra si Marki deja de mandar o al apagar.
# =====================================================================
import http.client
import json
import os
import stat
import sys
import threading
import time
import http.server
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "puente"))
os.environ["NAVI_SIN_LOG"] = "1"
os.environ["NAVI_LLAVERO"] = "archivo"
import papa as P  # noqa: E402
from test_puente import Base  # noqa: E402

LEAD = {"nombre": "Ana  López", "domicilio": "12 Elm St, Irvine, CA 92618", "precio": 1250000, "venta": 0, "renta": 4800,
        "precioTxt": "Zestimate · Renta $4,800/mes · Zillow", "etapa": "Hot 1-3 Months",
        "tels": ["(949) 555-0101", "+1 949-555-0102", "9495550101", "123"], "marcando": "949-555-0102", "estado": "Llamando a Ana"}


class PapaTest(Base):
    def setUp(self):
        super().setUp()
        self.pa = self.puente.papa

    def tearDown(self):
        self.pa.apagar()
        self.puente.control.apagar()
        super().tearDown()

    def cel(self, metodo, ruta, cuerpo=None, clave=None, puerto=None):
        c = http.client.HTTPConnection("127.0.0.1", puerto or self.pa.puerto(), timeout=10)
        h = {"Content-Type": "application/json"} if cuerpo is not None else {}
        if clave:
            h["X-Papa"] = clave
        c.request(metodo, ruta, json.dumps(cuerpo) if cuerpo is not None else None, h)
        r = c.getresponse()
        t = r.read().decode("utf-8")
        c.close()
        try:
            return r.status, json.loads(t)
        except ValueError:
            return r.status, t

    def emparejado(self):
        self.pa.prender(0)
        return self.cel("POST", "/emparejar", {"codigo": self.pa.codigo})[1]["clave"]

    def test_apagado_por_defecto_y_se_prende_solo_con_el_token_del_puente(self):
        self.assertFalse(self.pa.activo)
        self.assertEqual(self.pedir("POST", "/papa/prender", {}, token=False)[0], 401)
        self.pa.prender(0)
        p = self.pedir("GET", "/papa")[2]
        self.assertTrue(p["activo"]); self.assertRegex(p["codigo"], r"^\d{6}$"); self.assertNotIn("clave", p)
        self.assertEqual(stat.S_IMODE((self.home / "papa.json").stat().st_mode), 0o600)
        self.assertEqual(self.pedir("POST", "/papa/apagar", {})[2]["activo"], False)

    def test_emparejar_una_vez_y_sin_llave_no_ve_nada(self):
        self.pa.prender(0)
        cod = self.pa.codigo
        self.assertEqual(self.cel("GET", "/llamada")[0], 401)
        clave = self.cel("POST", "/emparejar", {"codigo": cod})[1]["clave"]
        self.assertTrue(clave)
        self.assertEqual(self.cel("POST", "/emparejar", {"codigo": cod})[1]["clave"], "", "el código sirve una sola vez")
        self.assertEqual(self.cel("GET", "/llamada", clave=clave)[0], 200)

    def test_llave_aparte_de_la_del_control(self):
        clave = self.emparejado()
        ctl = self.puente.control
        ctl.prender(0)
        clave_ctl = self.cel("POST", "/emparejar", {"codigo": ctl.codigo}, puerto=ctl.puerto())[1]["clave"]
        self.assertNotEqual(clave, clave_ctl)
        self.assertEqual(self.cel("GET", "/llamada", clave=clave_ctl)[0], 401, "la llave de tu celular no abre el de tu papá")
        c = http.client.HTTPConnection("127.0.0.1", ctl.puerto(), timeout=10)
        c.request("GET", "/estado", headers={"X-Control": clave}); r = c.getresponse(); r.read(); c.close()
        self.assertEqual(r.status, 401, "y la de tu papá no abre tu control")

    def test_solo_lee_no_hay_ordenes(self):
        clave = self.emparejado()
        for metodo, ruta in [("POST", "/orden"), ("POST", "/llamada"), ("POST", "/ajustes"), ("PUT", "/llamada"), ("DELETE", "/llamada")]:
            self.assertIn(self.cel(metodo, ruta, {"x": 1}, clave=clave)[0], (404, 405), ruta)
        self.assertEqual(self.cel("GET", "/estado", clave=clave)[0], 404)

    def test_quien_adivina_queda_bloqueado(self):
        self.pa.prender(0)
        for _ in range(8):
            self.cel("GET", "/llamada", clave="mala")
        self.assertEqual(self.cel("GET", "/")[0], 429)

    def test_marki_manda_el_lead_y_papa_lo_ve_limpio(self):
        clave = self.emparejado()
        self.assertEqual(self.cel("GET", "/llamada", clave=clave)[1], {"conectado": False, "llamada": {}})
        r = self.pedir("POST", "/papa/latido", {"llamada": LEAD})[2]
        self.assertTrue(r["activo"]); self.assertTrue(r["viendo"])
        j = self.cel("GET", "/llamada", clave=clave)[1]
        self.assertTrue(j["conectado"])
        ll = j["llamada"]
        self.assertEqual(ll["nombre"], "Ana López")
        self.assertEqual(ll["tels"], ["9495550101", "9495550102"])
        self.assertEqual(ll["marcando"], "9495550102")
        self.assertEqual(ll["precio"], 1250000); self.assertEqual(ll["renta"], 4800)
        self.assertEqual(ll["domicilio"], "12 Elm St, Irvine, CA 92618")
        # Marki sin lead en pantalla: se borra
        self.pedir("POST", "/papa/latido", {"llamada": None})
        self.assertEqual(self.cel("GET", "/llamada", clave=clave)[1]["llamada"], {})

    def test_limpiar_llamada_recorta_y_valida(self):
        self.assertEqual(P.limpiar_llamada({"tels": ["9495550101"]}), {}, "sin nombre no hay llamada")
        self.assertEqual(P.limpiar_llamada("hola"), {})
        ll = P.limpiar_llamada({"nombre": "x" * 500, "tels": [str(9495550100 + i) for i in range(20)], "marcando": "5555555555",
                                "precio": "<script>", "estado": "y" * 900, "apiKey": "secreto"})
        self.assertEqual(len(ll["nombre"]), 80); self.assertEqual(len(ll["tels"]), P.MAX_TELS)
        self.assertEqual(ll["marcando"], "", "solo puede marcar uno de sus números"); self.assertEqual(ll["precio"], 0)
        self.assertLessEqual(len(ll["estado"]), 120); self.assertNotIn("apiKey", ll)

    def test_llamada_vieja_y_al_apagar_se_borra(self):
        clave = self.emparejado()
        ahora = [1000.0]
        self.pa.reloj = lambda: ahora[0]
        self.pa._codigo_nuevo()
        self.pa.latido(LEAD)
        self.assertTrue(self.cel("GET", "/llamada", clave=clave)[1]["conectado"])
        ahora[0] += 3600
        self.assertEqual(self.cel("GET", "/llamada", clave=clave)[1], {"conectado": False, "llamada": {}})
        self.pa.latido(LEAD)
        self.pa.apagar()
        self.assertEqual(self.pa.llamada, {})
        self.assertEqual(self.pa.latido(LEAD), {"activo": False})
        self.assertEqual(self.pa.llamada, {}, "apagado no guarda nada")

    def test_desconectar_cambia_la_llave(self):
        clave = self.emparejado()
        self.pedir("POST", "/papa/desconectar", {})
        self.assertEqual(self.cel("GET", "/llamada", clave=clave)[0], 401)

    def test_la_pagina_lleva_candado_y_muestra_los_datos(self):
        self.pa.prender(0)
        c = http.client.HTTPConnection("127.0.0.1", self.pa.puerto(), timeout=10)
        c.request("GET", "/"); r = c.getresponse(); html = r.read().decode("utf-8"); c.close()
        self.assertIn("default-src 'none'", r.getheader("Content-Security-Policy"))
        self.assertEqual(r.getheader("X-Frame-Options"), "DENY")
        self.assertNotIn("\\", P.PAGINA)
        for t in ("X-Papa", "/llamada", "/emparejar"):
            self.assertIn(t, html)



class NetlifyFalso:
    """Un /api/subir de mentiras en 127.0.0.1: guarda lo que le manda la Mac."""
    def __init__(self, llave_ok=None, usado=0):
        self.recibido, self.cabeceras, self.llave_ok, self.usado = [], [], llave_ok, usado
        falso = self

        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or 0)
                d = json.loads(self.rfile.read(n))
                falso.cabeceras.append(self.headers.get("X-Subir"))
                if falso.llave_ok is not None and self.headers.get("X-Subir") != falso.llave_ok:
                    self.send_response(401); self.end_headers(); return
                falso.recibido.append((self.path, d))
                b = json.dumps({"ok": True, "viendo": True, "codigo_usado": falso.usado}).encode()
                self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
        self.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}"

    def cerrar(self):
        self.srv.shutdown(); self.srv.server_close()


class PapaNetlifyTest(Base):
    def setUp(self):
        super().setUp()
        self.pa = self.puente.papa
        self.nf = NetlifyFalso()

    def tearDown(self):
        self.pa.apagar()
        self.nf.cerrar()
        super().tearDown()

    def esperar(self, fn, seg=5):
        t0 = time.time()
        while time.time() - t0 < seg:
            if fn():
                return True
            time.sleep(0.05)
        return False

    def test_direccion_validada_y_llave_solo_por_el_puente(self):
        for mala in ["http://mi-app.netlify.app", "https://a.netlify.app/x", "ftp://a.com", "https://u:p@a.com", "javascript:1"]:
            self.assertIn("no sirve", self.pedir("POST", "/papa/nube", {"url": mala})[2]["error"], mala)
        self.assertEqual(self.pedir("POST", "/papa/nube/llave", {})[0], 400, "sin dirección no hay llave")
        self.assertEqual(self.pedir("POST", "/papa/nube", {"url": "https://mi-app.netlify.app/"}, token=False)[0], 401)
        p = self.pedir("POST", "/papa/nube", {"url": "https://mi-app.netlify.app/"})[2]
        self.assertEqual(p["nube"]["url"], "https://mi-app.netlify.app"); self.assertTrue(p["nube"]["llave"])
        self.assertNotIn(self.pa.nube_llave, json.dumps(self.pedir("GET", "/papa")[2]), "la llave no sale en el estado")
        self.assertEqual(self.pedir("POST", "/papa/nube/llave", {}, token=False)[0], 401)
        llave = self.pedir("POST", "/papa/nube/llave", {})[2]["llave"]
        self.assertGreaterEqual(len(llave), 32)
        self.assertNotEqual(self.pedir("POST", "/papa/nube/llave", {"nueva": True})[2]["llave"], llave)
        self.assertEqual(stat.S_IMODE((self.home / "papa.json").stat().st_mode), 0o600)
        self.pedir("POST", "/papa/nube", {"url": ""})
        self.assertEqual(self.pa.nube_url, "")

    def test_sube_el_lead_con_su_llave_solo_cuando_cambia(self):
        self.pa.nube_config(self.nf.url)
        self.pa.prender(0)
        self.assertTrue(self.esperar(lambda: self.nf.recibido))
        ruta, d = self.nf.recibido[-1]
        self.assertEqual(ruta, "/api/subir"); self.assertTrue(d["activo"]); self.assertRegex(d["codigo"], r"^\d{6}$")
        self.assertEqual(self.nf.cabeceras[-1], self.pa.nube_llave)
        n = len(self.nf.recibido)
        self.pa.latido(LEAD)
        self.assertTrue(self.esperar(lambda: len(self.nf.recibido) > n))
        self.assertEqual(self.nf.recibido[-1][1]["llamada"]["tels"], ["9495550101", "9495550102"])
        self.assertTrue(self.esperar(lambda: self.pa.nube_ok and not self.pa._nube_busy))
        n = len(self.nf.recibido)
        for _ in range(5):
            self.pa.latido(LEAD)
        time.sleep(0.5)
        self.assertEqual(len(self.nf.recibido), n, "sin cambios no gasta Netlify")
        self.assertTrue(self.pa.publico()["viendo"], "Netlify dice que tu papá la está viendo")
        # desconectar: sube la generación
        g = self.pa.gen
        self.pa.desconectar()
        self.assertTrue(self.esperar(lambda: self.nf.recibido[-1][1]["gen"] == g + 1))
        # apagar: Netlify recibe activo False y sin llamada
        self.pa.apagar()
        self.assertTrue(self.esperar(lambda: self.nf.recibido[-1][1]["activo"] is False))
        self.assertEqual(self.nf.recibido[-1][1]["llamada"], {})

    def test_codigo_usado_en_netlify_se_borra_en_la_mac(self):
        self.pa.nube_config(self.nf.url)
        self.pa.prender(0)
        self.nf.usado = int(self.pa.codigo_t * 1000)
        self.pa.nube(forzar=True, esperar=True)
        self.assertTrue(self.esperar(lambda: self.pa.codigo == ""))
        self.assertEqual(self.pa.publico()["codigo"], "")

    def test_llave_mala_o_sin_internet_se_ve_el_error(self):
        nf = NetlifyFalso(llave_ok="otra")
        try:
            self.pa.nube_config(nf.url)
            self.pa.prender(0)
            self.assertTrue(self.esperar(lambda: self.pa.nube_error))
            self.assertIn("PAPA_LLAVE", self.pa.publico()["nube"]["error"])
        finally:
            nf.cerrar()
        self.pa.nube_config("http://127.0.0.1:9")
        self.pa.nube(forzar=True, esperar=True)
        self.assertTrue(self.esperar(lambda: "no pude llegar" in self.pa.nube_error))


if __name__ == "__main__":
    unittest.main()
