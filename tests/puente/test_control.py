# =====================================================================
# Control de Marki desde el celular: el servidor de la WiFi solo sabe 4 órdenes, pide llave, se empareja con un
# código de un solo uso, bloquea a quien adivina y no deja tocar nada más del puente.
# =====================================================================
import http.client
import json
import os
import stat
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "puente"))
os.environ["NAVI_SIN_LOG"] = "1"
os.environ["NAVI_LLAVERO"] = "archivo"
import control as C  # noqa: E402
from test_puente import Base  # noqa: E402


class ControlTest(Base):
    def setUp(self):
        super().setUp()
        self.ctl = self.puente.control

    def tearDown(self):
        self.ctl.apagar()
        super().tearDown()

    def cel(self, metodo, ruta, cuerpo=None, clave=None):
        c = http.client.HTTPConnection("127.0.0.1", self.ctl.puerto(), timeout=10)
        h = {"Content-Type": "application/json"} if cuerpo is not None else {}
        if clave:
            h["X-Control"] = clave
        c.request(metodo, ruta, json.dumps(cuerpo) if cuerpo is not None else None, h)
        r = c.getresponse()
        t = r.read().decode("utf-8")
        c.close()
        try:
            return r.status, json.loads(t)
        except ValueError:
            return r.status, t

    def emparejado(self):
        self.ctl.prender(0)
        return self.cel("POST", "/emparejar", {"codigo": self.ctl.codigo})[1]["clave"]

    def test_apagado_por_defecto_y_se_prende_solo_por_el_puente_local(self):
        self.assertFalse(self.ctl.activo)
        self.assertEqual(self.pedir("GET", "/control")[2]["activo"], False)
        self.assertEqual(self.pedir("POST", "/control/prender", {}, token=False)[0], 401, "sin el token del puente nadie lo prende")
        # se prende en un puerto libre para la prueba
        self.ctl.prender(0)
        p = self.pedir("GET", "/control")[2]
        self.assertTrue(p["activo"]); self.assertRegex(p["codigo"], r"^\d{6}$"); self.assertNotIn("clave", p)
        self.assertEqual(stat.S_IMODE((self.home / "control.json").stat().st_mode), 0o600)
        self.assertEqual(self.pedir("POST", "/control/apagar", {})[2]["activo"], False)

    def test_emparejar_con_codigo_de_un_solo_uso(self):
        self.ctl.prender(0)
        cod = self.ctl.codigo
        self.assertEqual(self.cel("POST", "/emparejar", {"codigo": "000000" if cod != "000000" else "111111"})[1]["clave"], "")
        clave = self.cel("POST", "/emparejar", {"codigo": cod})[1]["clave"]
        self.assertGreater(len(clave), 20)
        self.assertEqual(self.cel("POST", "/emparejar", {"codigo": cod})[1]["clave"], "", "el código ya se usó")
        self.assertEqual(self.pedir("GET", "/control")[2]["codigo"], "")

    def test_codigo_vence_y_se_cancela_con_5_fallas(self):
        ahora = [1000.0]
        self.ctl.reloj = lambda: ahora[0]
        self.ctl.prender(0)
        cod = self.ctl.codigo
        ahora[0] += C.CODIGO_SEG + 1
        self.assertEqual(self.ctl.emparejar(cod, "192.168.1.9"), "", "vencido")
        self.ctl.codigo_nuevo(); cod = self.ctl.codigo
        for i in range(5):
            self.ctl.emparejar("999999" if cod != "999999" else "888888", f"192.168.1.{20 + i}")
        self.assertEqual(self.ctl.emparejar(cod, "192.168.1.50"), "", "con 5 fallas el código se cancela aunque luego atinen")

    def test_sin_llave_no_hay_estado_ni_ordenes_y_quien_adivina_queda_bloqueado(self):
        self.ctl.prender(0)
        self.assertEqual(self.cel("GET", "/estado")[0], 401)
        self.assertEqual(self.cel("POST", "/orden", {"orden": "iniciar"}, clave="adivino")[0], 401)
        self.assertEqual(self.ctl.cola, [])
        for _ in range(8):
            self.cel("GET", "/estado", clave="otra")
        self.assertEqual(self.cel("GET", "/")[0], 429, "8 fallas: esa IP queda bloqueada 5 minutos")

    def test_solo_cuatro_ordenes_y_nada_mas_del_puente(self):
        clave = self.emparejado()
        for o in C.ORDENES:
            self.assertEqual(self.cel("POST", "/orden", {"orden": o}, clave=clave)[0], 200)
        for mala in ["borrar", "rm -rf", "", None, 5, "iniciar; parar"]:
            self.assertEqual(self.cel("POST", "/orden", {"orden": mala}, clave=clave)[0], 400)
        self.assertEqual(self.cel("POST", "/orden", {"orden": "iniciar", "x": "y" * 400}, clave=clave)[0], 413)
        for ruta in ["/salud", "/llaves", "/tarea", "/cerebro/contactos", "/rayo/estado", "/control", "/../token"]:
            self.assertEqual(self.cel("GET", ruta, clave=clave)[0], 404, ruta)
        self.assertEqual(self.cel("PUT", "/orden", {"orden": "iniciar"}, clave=clave)[0], 405)
        self.assertIn("<title>Marki</title>", self.cel("GET", "/")[1])
        self.assertNotIn(clave, self.cel("GET", "/")[1], "la página no trae la llave")

    def test_latido_marki_recibe_las_ordenes_una_vez_y_el_celular_ve_solo_nombre_y_avance(self):
        clave = self.emparejado()
        self.cel("POST", "/orden", {"orden": "saltar"}, clave=clave)
        self.cel("POST", "/orden", {"orden": "saltar"}, clave=clave)
        estado = {"corriendo": True, "nombre": "Sergio Alvarez", "estado": "Llamando…", "hechos": 3, "sms": "2", "llamadas": 4, "contestaron": 1,
                  "telefono": "6266653939", "domicilio": "3790 Fairmeade Rd", "apiKey": "lofty.secreta", "doSms": True, "filtro": "Cold 12 Month +"}
        c, _, j = self.pedir("POST", "/control/latido", {"estado": estado})
        self.assertEqual((c, j["ordenes"]), (200, ["saltar"]), "la misma orden repetida cuenta una vez")
        self.assertEqual(self.pedir("POST", "/control/latido", {"estado": estado})[2]["ordenes"], [], "ya se entregó")
        v = self.cel("GET", "/estado", clave=clave)[1]
        self.assertTrue(v["conectado"]); self.assertEqual(v["estado"]["nombre"], "Sergio Alvarez"); self.assertEqual(v["estado"]["sms"], 2)
        self.assertEqual(sorted(v["estado"]), sorted(["corriendo", "doSms", "nombre", "estado", "filtro", "hechos", "sms", "llamadas", "contestaron", "errores", "pendientes"]),
                         "ni teléfono, ni domicilio, ni llaves salen al celular")

    def test_desconectar_cambia_la_llave_y_sin_latido_dice_sin_conexion(self):
        clave = self.emparejado()
        self.assertEqual(self.cel("GET", "/estado", clave=clave)[1]["conectado"], False, "Marki todavía no manda su estado")
        self.pedir("POST", "/control/desconectar", {})
        self.assertEqual(self.cel("GET", "/estado", clave=clave)[0], 401)

    def test_solo_la_red_local(self):
        for ip, ok in [("192.168.1.20", True), ("10.0.0.5", True), ("172.16.3.3", True), ("127.0.0.1", True), ("8.8.8.8", False), ("201.141.10.9", False), ("no-es-ip", False)]:
            self.assertEqual(C.ip_local(ip), ok, ip)


if __name__ == "__main__":
    unittest.main()
