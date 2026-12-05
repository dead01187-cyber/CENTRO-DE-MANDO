# Genera public/index.html desde la página del puente (puente/papa.py): una sola fuente para las dos apps.
# Uso: python3 papa-netlify/hacer-pagina.py   (la prueba tests/puente/test_papa_netlify.py revisa que esté al día)
import sys
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent / "puente"))
import papa  # noqa: E402


def pagina():
    p = papa.PAGINA.replace('const API="",CADA=2000;', 'const API="/api",CADA=3000;', 1)
    assert p != papa.PAGINA
    return p.replace("<title>", '<meta name="robots" content="noindex"><title>', 1)


if __name__ == "__main__":
    (AQUI / "public" / "index.html").write_text(pagina(), encoding="utf-8")
    print("listo: public/index.html")
