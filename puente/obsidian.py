# =====================================================================
# Obsidian en el Centro de Mando.
#
# La bóveda es una carpeta de notas (.md) en la Mac del jefe. El puente hace DOS cosas con ella y nada más:
#   1. LEER, para Capi: solo las notas .md de UNA carpeta que el jefe escoge (por defecto "Capi"). Capi puede
#      listar, buscar y leer. Nunca escribe ni borra ahí, y no ve el resto de la bóveda.
#   2. ESCRIBIR las guías de los robots en SU propia carpeta ("Centro de Mando (guías)"). Solo toca archivos que él
#      mismo creó (llevan una marca en la primera línea); una nota tuya con el mismo nombre no se pisa.
#
# Seguridad:
#   · La bóveda debe ser una carpeta real de Obsidian (tiene ".obsidian") dentro de tu carpeta de usuario.
#   · Toda ruta se resuelve y se comprueba que siga DENTRO de la carpeta permitida (sin "..", sin atajos que
#     apunten afuera, sin carpetas ocultas como .obsidian o .trash).
#   · Solo archivos .md, con tope de tamaño y de cantidad.
# =====================================================================
import json
import os
import re
import unicodedata
from pathlib import Path

GUIAS = "Centro de Mando (guías)"
MARCA = "<!-- Centro de Mando: guía generada automáticamente. Se sobreescribe al actualizar; no la edites aquí. -->"
MAX_NOTAS = 2000
MAX_LEER = 40000          # letras de una nota que se le dan a Capi
MAX_NOTA_BYTES = 2 * 1024 * 1024
MAX_GUIAS = 80
MAX_GUIA = 400 * 1024
NOMBRE_GUIA = re.compile(r"^[\w áéíóúüñÁÉÍÓÚÜÑ().,+-]{1,80}\.md$")


class ObsError(ValueError):
    pass


def plano(s):
    """minúsculas y sin acentos, para buscar"""
    return "".join(c for c in unicodedata.normalize("NFD", str(s or "").lower()) if unicodedata.category(c) != "Mn")


class Obsidian:
    def __init__(self, home, raiz_usuario=None):
        self.archivo = Path(home) / "obsidian.json"
        self.raiz_usuario = Path(raiz_usuario or Path.home()).resolve()
        d = {}
        try:
            d = json.loads(self.archivo.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        self.boveda = str(d.get("boveda") or "")
        self.carpeta = str(d.get("carpeta") or "Capi")

    # ---------- configuración ----------
    def _boveda(self):
        if not self.boveda:
            raise ObsError("Falta decir dónde está la bóveda de Obsidian (pestaña Puente).")
        b = Path(self.boveda)
        if not (b.is_dir() and (b / ".obsidian").is_dir()):
            raise ObsError(f"Ya no encuentro la bóveda en {self.boveda}. ¿La moviste?")
        return b

    @staticmethod
    def _relativa(texto, que):
        crudo = str(texto or "").strip()
        if crudo.startswith(("/", "~")):
            raise ObsError(f"{que} no es válida: escribe solo el nombre de una carpeta de tu bóveda, no una ruta completa.")
        t = crudo.strip("/")
        partes = [p for p in t.split("/") if p]
        if not partes or len(t) > 200 or any(p in (".", "..") or p.startswith(".") for p in partes) or "\\" in t or "\x00" in t:
            raise ObsError(f"{que} no es válida: escribe el nombre de una carpeta de tu bóveda (sin puntos al inicio ni “..”).")
        return "/".join(partes)

    def configurar(self, boveda, carpeta="Capi"):
        ruta = Path(str(boveda or "").strip()).expanduser()
        if not str(boveda or "").strip() or not ruta.is_absolute():
            raise ObsError("Escribe la ruta completa de la bóveda, por ejemplo /Users/tu-nombre/Documents/Mi Boveda.")
        ruta = ruta.resolve()
        if not ruta.is_dir():
            raise ObsError("Esa carpeta no existe en esta Mac.")
        if ruta == self.raiz_usuario or self.raiz_usuario not in ruta.parents:
            raise ObsError("La bóveda debe estar dentro de tu carpeta de usuario (Documentos, Escritorio…).")
        if not (ruta / ".obsidian").is_dir():
            raise ObsError("Esa carpeta no es una bóveda de Obsidian (no tiene la carpeta .obsidian). Ábrela primero en Obsidian como bóveda.")
        rel = self._relativa(carpeta or "Capi", "La carpeta de Capi")
        if rel.split("/")[0] == GUIAS:
            raise ObsError("Esa carpeta es la de las guías; escoge otra para las notas que lee Capi.")
        destino = (ruta / rel)
        destino.mkdir(parents=True, exist_ok=True)  # así ya sabes dónde poner las notas para Capi
        if ruta not in destino.resolve().parents:
            raise ObsError("La carpeta de Capi debe estar dentro de la bóveda.")
        self.boveda, self.carpeta = str(ruta), rel
        self.archivo.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.archivo.with_suffix(".tmp")
        tmp.write_text(json.dumps({"boveda": self.boveda, "carpeta": self.carpeta}, ensure_ascii=False), encoding="utf-8")
        os.chmod(tmp, 0o600)
        tmp.replace(self.archivo)
        return self.publico()

    def publico(self):
        d = {"configurado": False, "boveda": self.boveda, "carpeta": self.carpeta, "carpeta_guias": GUIAS, "notas": 0, "guias": 0, "aviso": ""}
        if not self.boveda:
            return d
        try:
            b = self._boveda()
            d.update(configurado=True, notas=len(self._archivos()), guias=len([p for p in (b / GUIAS).glob("*.md")]) if (b / GUIAS).is_dir() else 0)
        except ObsError as e:
            d["aviso"] = str(e)
        return d

    # ---------- leer (Capi) ----------
    def _base(self):
        b = self._boveda()
        base = (b / self.carpeta).resolve()
        if b.resolve() not in base.parents or not base.is_dir():
            raise ObsError(f"No encuentro la carpeta “{self.carpeta}” dentro de la bóveda.")
        return base

    def _archivos(self):
        base, salen = self._base(), []
        for raiz, carpetas, archivos in os.walk(base, followlinks=False):
            carpetas[:] = sorted(c for c in carpetas if not c.startswith("."))
            for a in sorted(archivos):
                if a.startswith(".") or not a.lower().endswith(".md"):
                    continue
                p = Path(raiz) / a
                try:
                    real = p.resolve()
                    if base not in real.parents or not real.is_file() or real.stat().st_size > MAX_NOTA_BYTES:
                        continue  # atajo que apunta afuera, o nota enorme
                except OSError:
                    continue
                salen.append(p)
                if len(salen) >= MAX_NOTAS:
                    return salen
        return salen

    def notas(self):
        base = self._base()
        return [{"nota": str(p.relative_to(base)), "titulo": p.stem, "letras": p.stat().st_size, "modificada": int(p.stat().st_mtime)} for p in self._archivos()]

    def _una(self, nota):
        rel = self._relativa(nota, "La nota")
        if not rel.lower().endswith(".md"):
            rel += ".md"
        base = self._base()
        p = (base / rel)
        try:
            real = p.resolve()
        except OSError:
            raise ObsError("No pude abrir esa nota.")
        if base not in real.parents or not real.is_file():
            raise ObsError(f"No existe la nota “{nota}” en la carpeta de Capi. Usa obsidian_buscar para ver cuáles hay.")
        if real.stat().st_size > MAX_NOTA_BYTES:
            raise ObsError("Esa nota es demasiado grande.")
        return real

    def leer(self, nota):
        p = self._una(nota)
        texto = p.read_text(encoding="utf-8", errors="replace")
        return {"nota": str(p.relative_to(self._base())), "texto": texto[:MAX_LEER], "cortada": len(texto) > MAX_LEER, "letras": len(texto)}

    def buscar(self, consulta, limite=6):
        palabras = [w for w in re.split(r"[^\w]+", plano(consulta)) if len(w) >= 2][:8]
        if not palabras:
            raise ObsError("Dime qué buscar.")
        base, hallados = self._base(), []
        for p in self._archivos():
            try:
                texto = p.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            t, titulo = plano(texto), plano(p.stem)
            puntos = sum(t.count(w) + 6 * titulo.count(w) for w in palabras)
            if not puntos or not all(w in t or w in titulo for w in palabras[:3]):
                continue
            i = min([t.find(w) for w in palabras if w in t] or [0])
            trozo = re.sub(r"\s+", " ", texto[max(0, i - 120): i + 260]).strip()
            hallados.append((puntos, {"nota": str(p.relative_to(base)), "titulo": p.stem, "trozo": trozo}))
        hallados.sort(key=lambda x: -x[0])
        return [h for _, h in hallados[:max(1, min(12, int(limite or 6)))]]

    # ---------- grafo (para dibujarlo en el Centro de Mando como la vista de grafo de Obsidian) ----------
    def grafo(self, maximo=140):
        """Notas de la carpeta de Capi (grupo "capi") y guías (grupo "guia") con sus enlaces [[...]]. Solo títulos: nunca el texto."""
        b = self._boveda()
        nodos, por_titulo, textos = [], {}, []
        def mete(p, grupo):
            if len(nodos) >= maximo or plano(p.stem) in por_titulo:
                return
            try:
                texto = p.read_text(encoding="utf-8", errors="replace")[:200000]
            except OSError:
                return
            por_titulo[plano(p.stem)] = len(nodos)
            nodos.append({"t": p.stem[:60], "g": grupo})
            textos.append(texto)
        for p in self._archivos():
            mete(p, "capi")
        carpeta = b / GUIAS
        if carpeta.is_dir():
            for p in sorted(carpeta.glob("*.md")):
                if p.is_file() and not p.is_symlink():
                    mete(p, "guia")
        enlaces = set()
        for i, texto in enumerate(textos):
            for m in re.finditer(r"\[\[([^\]|#]+)", texto):
                j = por_titulo.get(plano(m.group(1).strip().split("/")[-1]))
                if j is not None and j != i:
                    enlaces.add((min(i, j), max(i, j)))
        return {"nodos": nodos, "enlaces": sorted(enlaces)[:600]}

    # ---------- escribir las guías ----------
    def guardar_guias(self, archivos, version=""):
        b = self._boveda()
        if not isinstance(archivos, list) or not archivos or len(archivos) > MAX_GUIAS:
            raise ObsError("La lista de guías no es válida.")
        carpeta = b / GUIAS
        carpeta.mkdir(exist_ok=True)
        if b.resolve() not in carpeta.resolve().parents:
            raise ObsError("La carpeta de las guías no está dentro de la bóveda.")
        mias = lambda p: p.is_file() and not p.is_symlink() and p.read_text(encoding="utf-8", errors="replace").startswith(MARCA)  # noqa: E731
        escritas, respetadas, nombres = [], [], set()
        for a in archivos:
            nombre, texto = str((a or {}).get("nombre") or ""), (a or {}).get("texto")
            if not NOMBRE_GUIA.match(nombre) or nombre.startswith(".") or not isinstance(texto, str) or len(texto.encode("utf-8")) > MAX_GUIA:
                raise ObsError(f"Guía no válida: {nombre[:60] or '(sin nombre)'}")
            p = carpeta / nombre
            nombres.add(nombre)
            if p.exists() and not mias(p):
                respetadas.append(nombre)  # es una nota del jefe: no se pisa
                continue
            p.write_text(f"{MARCA}\n\n{texto.strip()}\n", encoding="utf-8")
            escritas.append(nombre)
        indice = carpeta / "Índice.md"
        if not indice.exists() or mias(indice):
            lineas = [MARCA, "", "# Centro de Mando: guías de los robots", "", f"Versión {version or '?'}. Estas notas las escribe el Centro de Mando; se actualizan solas.", ""]
            lineas += [f"- [[{Path(n).stem}]]" for n in sorted(escritas)]
            indice.write_text("\n".join(lineas) + "\n", encoding="utf-8")
        borradas = []
        for p in carpeta.glob("*.md"):  # guías viejas que ya no existen (solo las que él mismo escribió)
            if p.name not in nombres and p.name != "Índice.md" and mias(p):
                p.unlink()
                borradas.append(p.name)
        return {"escritas": len(escritas), "respetadas": respetadas, "borradas": borradas, "carpeta": GUIAS}
