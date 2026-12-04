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
            if o != "quitar":
                self.assertEqual(self.cel("POST", "/orden", {"orden": o}, clave=clave)[0], 200)
        for mala in ["borrar", "rm -rf", "", None, 5, "iniciar; parar", "contesto"]:
            self.assertEqual(self.cel("POST", "/orden", {"orden": mala}, clave=clave)[0], 400)
        self.assertEqual(self.cel("POST", "/orden", {"orden": "iniciar", "x": "y" * 400}, clave=clave)[0], 413)
        for ruta in ["/salud", "/llaves", "/tarea", "/cerebro/contactos", "/rayo/estado", "/control", "/../token"]:
            self.assertEqual(self.cel("GET", ruta, clave=clave)[0], 404, ruta)
        self.assertEqual(self.cel("PUT", "/orden", {"orden": "iniciar"}, clave=clave)[0], 405)
        self.assertIn("<title>Centro de Mando</title>", self.cel("GET", "/")[1])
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
        self.assertEqual(sorted(v["estado"]), sorted(["corriendo", "doSms", "nombre", "estado", "filtro", "hechos", "sms", "llamadas", "contestaron", "errores", "pendientes", "ajustes", "opciones", "lead", "tels"]),
                         "ni teléfono, ni domicilio, ni llaves salen al celular")

    def test_quitar_numero_solo_del_lead_en_turno_y_con_4_digitos(self):
        clave = self.emparejado()
        estado = {"corriendo": True, "nombre": "Ana", "lead": "1131278502943601", "tels": ["0101", "0102", "12345", "x1y2", "0101"]}
        self.pedir("POST", "/control/latido", {"estado": estado})
        v = self.cel("GET", "/estado", clave=clave)[1]["estado"]
        self.assertEqual(v["tels"], ["0101", "0102"], "solo los últimos 4 dígitos, sin repetidos")
        self.assertEqual(v["lead"], "1131278502943601")
        orden = lambda **k: self.cel("POST", "/orden", {"orden": "quitar", **k}, clave=clave)[0]
        self.assertEqual(orden(lead="1131278502943601", tel="0102"), 200)
        for mala in [dict(lead="999", tel="0102"), dict(lead="1131278502943601", tel="9999"), dict(lead="1131278502943601", tel="949555010"),
                     dict(lead="1131278502943601; rm", tel="0102"), dict(tel="0102"), dict(lead="1131278502943601")]:
            self.assertEqual(orden(**mala), 400, mala)
        self.assertEqual(self.pedir("POST", "/control/latido", {"estado": estado})[2]["ordenes"], ["quitar:1131278502943601:0102"])
        # Marki parado: no se quita nada
        self.pedir("POST", "/control/latido", {"estado": {**estado, "corriendo": False}})
        self.assertEqual(orden(lead="1131278502943601", tel="0101"), 400)
        # sin lead no van números
        self.pedir("POST", "/control/latido", {"estado": {"corriendo": True, "tels": ["0101"]}})
        self.assertEqual(self.cel("GET", "/estado", clave=clave)[1]["estado"]["tels"], [])

    def test_desconectar_cambia_la_llave_y_sin_latido_dice_sin_conexion(self):
        clave = self.emparejado()
        self.assertEqual(self.cel("GET", "/estado", clave=clave)[1]["conectado"], False, "Marki todavía no manda su estado")
        self.pedir("POST", "/control/desconectar", {})
        self.assertEqual(self.cel("GET", "/estado", clave=clave)[0], 401)

    def test_solo_la_red_local(self):
        for ip, ok in [("192.168.1.20", True), ("10.0.0.5", True), ("172.16.3.3", True), ("127.0.0.1", True), ("8.8.8.8", False), ("201.141.10.9", False), ("no-es-ip", False),
                       ("100.101.7.9", True), ("100.127.255.1", True), ("100.63.0.1", False), ("100.128.0.1", False), ("fd7a:115c:a1e0::5", True), ("::ffff:100.100.4.4", True)]:  # Tailscale sí
            self.assertEqual(C.ip_local(ip), ok, ip)

    # ---------- Resi y Resi 2 en el celular (v1.109.0) ----------
    def caso(self, lead="123", **x):
        c = {"id": lead, "nombre": "Ana Pérez", "cat": "interesado", "catTxt": "Interesado", "t": 1700000000000, "resumen": "Quiere vender en 6 meses",
             "borrador": "Hi Ana!", "etapa": "Warm", "tels": ["9495550123", "7145550456"], "conv": [{"dir": "in", "texto": "Yes, how much?", "t": 1}],
             "domicilio": "3790 Fairmeade Rd", "apiKey": "lofty.secreta"}
        c.update(x)
        return c

    def test_resi_el_celular_ve_los_casos_sin_numero_completo_ni_domicilio(self):
        clave = self.emparejado()
        c, _, j = self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": [self.caso(), self.caso("x1"), "basura", self.caso("456", nombre="B" * 500)]})
        self.assertEqual((c, j["activo"], j["ordenes"]), (200, True, []))
        v = self.cel("GET", "/resi", clave=clave)[1]
        rs = v["cuentas"]["rs"]
        self.assertTrue(rs["conectado"]); self.assertFalse(v["cuentas"]["rc"]["conectado"])
        self.assertEqual([x["id"] for x in rs["casos"]], ["123", "456"], "ids raros fuera")
        self.assertEqual(rs["casos"][0]["tels"], ["•••0123", "•••0456"])
        self.assertEqual(len(rs["casos"][1]["nombre"]), 60)
        todo = json.dumps(v, ensure_ascii=False)
        for secreto in ["9495550123", "7145550456", "Fairmeade", "lofty.secreta"]:
            self.assertNotIn(secreto, todo)
        self.assertEqual(self.cel("GET", "/resi", clave="otra")[0], 401)

    def test_resi_ordenes_validadas_entregadas_una_vez_y_con_resultado(self):
        clave = self.emparejado()
        self.pedir("POST", "/control/resi", {"cuenta": "rc", "casos": [self.caso("77")]})
        ok = lambda o: self.cel("POST", "/resi/orden", o, clave=clave)
        self.assertEqual(ok({"cuenta": "rc", "tipo": "mandar", "caso": "77", "texto": "Hi! It's Mark", "tel": 1})[0], 200)
        self.assertEqual(ok({"cuenta": "rc", "tipo": "cerrar", "caso": "77"})[0], 200)
        for malo in [{"cuenta": "rc", "tipo": "borrar", "caso": "77"}, {"cuenta": "tx", "tipo": "cerrar", "caso": "77"},
                     {"cuenta": "rc", "tipo": "cerrar", "caso": "999"},  # no está por atender
                     {"cuenta": "rc", "tipo": "mandar", "caso": "77", "texto": ""}, {"cuenta": "rc", "tipo": "mandar", "caso": "77", "texto": "x" * 481},
                     {"cuenta": "rc", "tipo": "mandar", "caso": "77", "texto": "hola", "tel": 9}, {"cuenta": "rc", "tipo": "cerrar", "caso": "77; rm -rf /"}]:
            self.assertEqual(ok(malo)[0], 400, malo)
        self.assertEqual(ok({"cuenta": "rc", "tipo": "mandar", "caso": "77", "texto": "x" * 4000})[0], 413)
        j = self.pedir("POST", "/control/resi", {"cuenta": "rc", "casos": [self.caso("77")]})[2]
        self.assertEqual([(o["tipo"], o.get("tel")) for o in j["ordenes"]], [("mandar", 1), ("cerrar", None)])
        self.assertEqual(self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": []})[2]["ordenes"], [], "las de Resi 2 no le tocan a Resi")
        self.assertEqual(self.pedir("POST", "/control/resi", {"cuenta": "rc", "casos": [], "resultados": [{"id": j["ordenes"][0]["id"], "ok": True, "msg": "Listo"}]})[2]["ordenes"], [], "se entregan una vez")
        res = self.cel("GET", "/resi", clave=clave)[1]["resultados"]
        self.assertEqual((res[0]["id"], res[0]["ok"], res[0]["msg"]), (j["ordenes"][0]["id"], True, "Listo"))

    def test_resi_apagado_no_guarda_nada_y_al_apagar_se_borra(self):
        self.assertEqual(self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": [self.caso()]})[2], {"activo": False, "ordenes": []})
        self.assertEqual(self.ctl.resi["rs"]["casos"], [])
        self.emparejado()
        self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": [self.caso()]})
        self.assertEqual(len(self.ctl.resi["rs"]["casos"]), 1)
        self.pedir("POST", "/control/apagar", {})
        self.assertEqual(self.ctl.resi["rs"]["casos"], [], "al apagar el control, los datos de los clientes se borran de la memoria")
        self.assertFalse((self.home / "control.json").read_text().count("Ana"), "nunca se escriben en disco")
        self.assertEqual(self.pedir("POST", "/control/resi", {"cuenta": "nada", "casos": []})[2], {"error": "cuenta desconocida"})

    def test_resi_mover_etapa_desde_el_celular(self):
        clave = self.emparejado()
        self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": [self.caso("88", etapa="Warm", etapaSugerida="x", sugerida="Hot")],
                                              "etapas": ["Hot", "Warm", "Hot", "  No   Active Plans ", "<script>", "x" * 41, 7]})
        v = self.cel("GET", "/resi", clave=clave)[1]["cuentas"]["rs"]
        self.assertEqual(v["etapas"], ["Hot", "Warm", "No Active Plans"], "sin repetidas, sin cosas raras ni demasiado largas")
        self.assertEqual(v["casos"][0]["sugerida"], "Hot")
        ok = lambda o: self.cel("POST", "/resi/orden", o, clave=clave)[0]
        self.assertEqual(ok({"cuenta": "rs", "tipo": "etapa", "caso": "88", "etapa": "Hot"}), 200)
        self.assertEqual(ok({"cuenta": "rs", "tipo": "etapa", "caso": "88", "etapa": "Una que escribí"}), 200, "también una etapa escrita a mano")
        for mala in ["", "   ", "x" * 41, "Hot; DROP", "<b>Hot</b>", None]:
            self.assertEqual(ok({"cuenta": "rs", "tipo": "etapa", "caso": "88", "etapa": mala}), 400, mala)
        self.assertEqual(ok({"cuenta": "rs", "tipo": "etapa", "caso": "99", "etapa": "Hot"}), 400, "solo clientes que están por atender")
        j = self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": []})[2]
        self.assertEqual([(o["tipo"], o["etapa"]) for o in j["ordenes"]], [("etapa", "Hot"), ("etapa", "Una que escribí")])

    def test_marki_ajustes_desde_el_celular_que_leads_y_que_hace(self):
        clave = self.emparejado()
        estado = {"corriendo": False, "ajustes": {"etapa": "Cold 12 Month +", "tag": "Contact verified", "tipo": "", "hace": "sms"},
                  "opciones": ["Hot", "Warm", "<x>", 5]}
        self.pedir("POST", "/control/latido", {"estado": estado})
        v = self.cel("GET", "/estado", clave=clave)[1]
        self.assertEqual(v["estado"]["ajustes"]["etapa"], "Cold 12 Month +"); self.assertEqual(v["estado"]["opciones"], ["Hot", "Warm"])
        ok = lambda a: self.cel("POST", "/ajustes", a, clave=clave)[0]
        for malo in [{"etapa": "", "tipo": "", "hace": "sms"}, {"etapa": "Hot", "tipo": "3", "hace": "sms"}, {"etapa": "Hot", "tipo": "", "hace": "borrar"},
                     {"etapa": "Hot; rm", "tipo": "", "hace": "sms"}, {"etapa": "Hot", "tag": "<b>", "tipo": "", "hace": "sms"}]:
            self.assertEqual(ok(malo), 400, malo)
        self.assertEqual(self.cel("POST", "/ajustes", {"etapa": "Hot", "tipo": "1", "hace": "ambos"})[0], 401, "sin llave no")
        self.assertEqual(ok({"etapa": "Warm", "tag": "", "tipo": "2", "hace": "ambos"}), 200)
        self.assertTrue(self.cel("GET", "/estado", clave=clave)[1]["ajustando"])
        j = self.pedir("POST", "/control/latido", {"estado": estado})[2]
        self.assertEqual(j["ajustes"], {"etapa": "Warm", "tag": "", "tipo": "2", "hace": "ambos"})
        self.assertNotIn("ajustes", self.pedir("POST", "/control/latido", {"estado": estado})[2], "se entrega una vez")
        self.pedir("POST", "/control/latido", {"estado": {**estado, "corriendo": True}})
        self.assertEqual(ok({"etapa": "Hot", "tipo": "", "hace": "sms"}), 400, "con Marki trabajando no se cambia")

    def test_resi_info_de_lectura_solo_numeros_y_error_corto(self):
        clave = self.emparejado()
        info = {"revisado": 1700000000000, "error": "Lofty respondió 401\n" + "x" * 300, "entraron": "5", "atender": 1, "bajas": -3, "contestados": 2,
                "otros": "a", "nombre": "Sergio", "tel": "6266653939"}
        self.pedir("POST", "/control/resi", {"cuenta": "rc", "casos": [], "info": info})
        v = self.cel("GET", "/resi", clave=clave)[1]["cuentas"]["rc"]["info"]
        self.assertEqual(sorted(v), sorted(["revisado", "error", "entraron", "atender", "bajas", "contestados", "otros"]), "ni nombres ni teléfonos")
        self.assertEqual((v["entraron"], v["atender"], v["bajas"], v["otros"]), (5, 1, 0, 0))
        self.assertLessEqual(len(v["error"]), 120); self.assertNotIn("\n", v["error"])

    def test_resi_ids_reales_de_lofty_de_16_digitos_si_llegan(self):
        clave = self.emparejado()
        real, largo = "1128414579750726", "1" * 21
        self.pedir("POST", "/control/resi", {"cuenta": "rs", "casos": [self.caso(real), self.caso(largo)]})
        v = self.cel("GET", "/resi", clave=clave)[1]["cuentas"]["rs"]
        self.assertEqual([c["id"] for c in v["casos"]], [real], "el de 16 dígitos llega; uno absurdo de 21 no")
        self.assertEqual(self.cel("POST", "/resi/orden", {"cuenta": "rs", "tipo": "cerrar", "caso": real}, clave=clave)[0], 200)

    def test_la_pagina_lleva_candado_de_contenido(self):
        self.ctl.prender(0)
        c = http.client.HTTPConnection("127.0.0.1", self.ctl.puerto(), timeout=10)
        c.request("GET", "/"); r = c.getresponse(); r.read(); c.close()
        self.assertIn("default-src 'none'", r.getheader("Content-Security-Policy"))


if __name__ == "__main__":
    unittest.main()
