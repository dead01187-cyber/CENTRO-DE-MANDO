// Timi/Redi: la foto del borrador cuando es MÁS ALTO que la ventana (con las dos capturas adentro). Antes fallaba con
// "no cabe en la ventana para fotografiarlo"; ahora se fotografía por partes y se pegan.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { abrir } = require("./ambiente");

const PAGINA = `<!doctype html><html><body style="margin:0;font:14px sans-serif">
<div role="dialog" style="position:fixed;right:20px;top:10px;bottom:10px;width:600px;display:flex;flex-direction:column;border:1px solid #999;background:#fff">
  <div style="padding:8px;background:#eee">New Message</div>
  <div style="padding:6px">To: claims@zbuyer.com</div><div style="padding:6px"><input name="subjectbox" value="Replacement lead"></div>
  <div class="scroll" style="flex:1;overflow-y:auto;padding:8px">
    <div aria-label="Message Body" contenteditable="true">
      <p>Hello zBuyer team,</p>${Array.from({ length: 60 }, (_, i) => `<p style="height:40px;background:hsl(${i * 6},70%,85%);margin:0">Línea ${i + 1}</p>`).join("")}<p>Thanks, Mark</p>
    </div>
  </div>
  <div role="toolbar" style="height:30px;background:#ddd">B I U</div><div style="padding:8px"><div role="button" aria-label="Send">Send</div></div>
</div></body></html>`;

test("Timi: un borrador más alto que la ventana se fotografía por partes y sale completo", async () => {
  const srv = http.createServer((q, r) => { r.setHeader("Content-Type", "text/html; charset=utf-8"); r.end(PAGINA); }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const amb = await abrir({ permitir: [url], sinViewport: true }); // sin viewport fingido: las fotos miden lo mismo que la página
  try {
    const rd = await amb.pagina("rd.html");
    const res = await rd.evaluate(async (u) => {
      globalThis.__tipoVentana = "normal";
      const t = await chrome.tabs.create({ url: u, active: false });
      for (let i = 0; i < 40; i++) { const x = await chrome.tabs.get(t.id); if (x.status === "complete") break; await new Promise((r) => setTimeout(r, 200)); }
      const f = await fotoBorrador(t.id);
      if (f.error) return { error: f.error };
      const im = await createImageBitmap(await (await fetch(f.url)).blob());
      return { partes: f.partes || 1, w: im.width, h: im.height, alto: screen.availHeight };
    }, url);
    assert.ok(!res.error, res.error);
    assert.ok(res.partes > 1, `se esperaba foto por partes (${JSON.stringify(res)})`);
    assert.ok(res.h > res.w * 2, `la foto debe ser larga: ${res.w}x${res.h}`);
  } finally { await amb.cerrar(); srv.close(); }
});
