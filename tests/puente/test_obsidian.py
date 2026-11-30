# =====================================================================
# Obsidian: Capi solo LEE notas .md de su carpeta; las guías se ESCRIBEN solo en su carpeta y sin pisar notas del jefe.
# =====================================================================
import os
import sys
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "puente"))
os.environ["NAVI_SIN_LOG"] = "1"
os.environ["NAVI_LLAVERO"] = "archivo"
import obsidian as O  # noqa: E402
from test_puente import Base  # noqa: E402


class ObsidianTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.casa = Path(self.tmp.name).resolve() / "usuario"
        self.bov = self.casa / "Documents" / "Mi Bóveda"
        (self.bov / ".obsidian").mkdir(parents=True)
        (self.bov / "Capi" / "Guiones").mkdir(parents=True)
        (self.bov / "Capi" / "Guiones" / "Llamada en frío.md").write_text("# Llamada en frío\nSaluda, di que eres Mark de The Irvine Realtors y pregunta por su casa en Irvine.\n", encoding="utf-8")
        (self.bov / "Capi" / "Zonas.md").write_text("Irvine: zona fuerte. Tustin: precios subiendo.\n", encoding="utf-8")
        (self.bov / "Privado").mkdir()
        (self.bov / "Privado" / "Banco.md").write_text("clave del banco 1234", encoding="utf-8")
        (self.bov / "Capi" / "foto.png").write_bytes(b"x")
        (self.bov / "Capi" / ".oculta.md").write_text("no", encoding="utf-8")
        self.o = O.Obsidian(self.casa / ".navi", raiz_usuario=self.casa)

    def tearDown(self):
        self.tmp.cleanup()

    def test_configurar_solo_una_boveda_real_dentro_de_tu_usuario(self):
        for mala in ["", "Documents/x", str(self.casa), str(self.casa / "no-existe"), "/etc", str(self.bov / "Capi")]:
            with self.assertRaises(O.ObsError, msg=mala):
                self.o.configurar(mala)
        for carpeta in ["../Privado", ".obsidian", "Capi/../../x", "/etc", O.GUIAS]:
            with self.assertRaises(O.ObsError, msg=carpeta):
                self.o.configurar(str(self.bov), carpeta)
        p = self.o.configurar(str(self.bov), "Capi")
        self.assertEqual((p["configurado"], p["notas"], p["carpeta"]), (True, 2, "Capi"))
        self.assertEqual(os.stat(self.casa / ".navi" / "obsidian.json").st_mode & 0o777, 0o600)
        self.o.configurar(str(self.bov), "Para Capi/Nueva")  # si la carpeta no existe, se crea vacía
        self.assertTrue((self.bov / "Para Capi" / "Nueva").is_dir())

    def test_capi_lista_busca_y_lee_solo_su_carpeta(self):
        self.o.configurar(str(self.bov), "Capi")
        self.assertEqual(sorted(n["nota"] for n in self.o.notas()), ["Guiones/Llamada en frío.md", "Zonas.md"])
        r = self.o.buscar("llamada frio")  # sin acentos también encuentra
        self.assertEqual(r[0]["nota"], "Guiones/Llamada en frío.md"); self.assertIn("Mark de The Irvine Realtors", r[0]["trozo"])
        self.assertEqual([x["nota"] for x in self.o.buscar("banco")], [], "lo de afuera de la carpeta no existe para Capi")
        self.assertIn("Tustin", self.o.leer("Zonas")["texto"])
        self.assertIn("Saluda", self.o.leer("Guiones/Llamada en frío.md")["texto"])

    def test_no_se_puede_salir_de_la_carpeta(self):
        self.o.configurar(str(self.bov), "Capi")
        for mala in ["../Privado/Banco.md", "/etc/passwd", "..", "Guiones/../../Privado/Banco", ".oculta.md", "foto.png", "no-existe"]:
            with self.assertRaises(O.ObsError, msg=mala):
                self.o.leer(mala)
        # un atajo dentro de la carpeta que apunta afuera no se sigue
        os.symlink(self.bov / "Privado" / "Banco.md", self.bov / "Capi" / "atajo.md")
        self.assertNotIn("atajo.md", [n["nota"] for n in self.o.notas()])
        with self.assertRaises(O.ObsError):
            self.o.leer("atajo.md")
        self.assertEqual(self.o.buscar("clave del banco"), [])

    def test_guias_se_escriben_en_su_carpeta_sin_pisar_notas_del_jefe(self):
        self.o.configurar(str(self.bov), "Capi")
        carpeta = self.bov / O.GUIAS
        carpeta.mkdir()
        (carpeta / "MAILI.md").write_text("mis apuntes de Maili", encoding="utf-8")  # nota del jefe con el mismo nombre
        r = self.o.guardar_guias([{"nombre": "CEMI.md", "texto": "# Cemi\nhola"}, {"nombre": "MAILI.md", "texto": "# Maili"}], "1.2.3")
        self.assertEqual((r["escritas"], r["respetadas"]), (1, ["MAILI.md"]))
        self.assertEqual((carpeta / "MAILI.md").read_text(encoding="utf-8"), "mis apuntes de Maili")
        self.assertTrue((carpeta / "CEMI.md").read_text(encoding="utf-8").startswith(O.MARCA))
        self.assertIn("[[CEMI]]", (carpeta / "Índice.md").read_text(encoding="utf-8"))
        # al actualizar: se sobreescribe lo suyo y se borra la guía que ya no existe; lo del jefe sigue
        r2 = self.o.guardar_guias([{"nombre": "REMI.md", "texto": "# Remi"}], "1.2.4")
        self.assertEqual(r2["borradas"], ["CEMI.md"]); self.assertTrue((carpeta / "MAILI.md").exists()); self.assertTrue((carpeta / "REMI.md").exists())
        for malo in ["../fuera.md", "sub/x.md", ".oculta.md", "x.txt", "", "a" * 90 + ".md"]:
            with self.assertRaises(O.ObsError, msg=malo):
                self.o.guardar_guias([{"nombre": malo, "texto": "x"}])
        self.assertFalse((self.bov / "fuera.md").exists())
        # las guías no aparecen entre las notas de Capi, y nada de Capi se tocó
        self.assertEqual(len(self.o.notas()), 2)

    def test_grafo_solo_titulos_y_enlaces_de_capi_y_guias(self):
        self.o.configurar(str(self.bov), "Capi")
        (self.bov / "Capi" / "Zonas.md").write_text("Ver [[Llamada en frío]] y [[Banco]] y [[No existe]].", encoding="utf-8")
        self.o.guardar_guias([{"nombre": "CEMI.md", "texto": "# Cemi"}], "1")
        g = self.o.grafo()
        titulos = [n["t"] for n in g["nodos"]]
        self.assertEqual(sorted(titulos), ["CEMI", "Llamada en frío", "Zonas", "Índice"])
        self.assertNotIn("Banco", titulos, "lo de afuera no entra al grafo")
        par = lambda a, b: tuple(sorted((titulos.index(a), titulos.index(b))))  # noqa: E731
        self.assertIn(list(par("Zonas", "Llamada en frío")), [list(e) for e in g["enlaces"]])
        self.assertIn(list(par("Índice", "CEMI")), [list(e) for e in g["enlaces"]])
        self.assertNotIn("Saluda", str(g), "el grafo no lleva el texto de las notas")

    def test_sin_configurar_avisa(self):
        self.assertFalse(self.o.publico()["configurado"])
        with self.assertRaises(O.ObsError):
            self.o.buscar("algo")


class ObsidianPuenteTest(Base):
    def test_endpoints_piden_token_y_devuelven_errores_claros(self):
        self.assertEqual(self.pedir("GET", "/obsidian", token=False)[0], 401)
        self.assertEqual(self.pedir("GET", "/obsidian")[2]["configurado"], False)
        c, _, j = self.pedir("POST", "/obsidian/buscar", {"consulta": "algo"})
        self.assertEqual(c, 400); self.assertIn("bóveda", j["error"])
        c, _, j = self.pedir("POST", "/obsidian/config", {"boveda": "/etc"})
        self.assertEqual(c, 400)


if __name__ == "__main__":
    unittest.main()
