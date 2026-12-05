// Función de Netlify: todo lo hace logica.mjs. La llave (PAPA_LLAVE) vive en la configuración de Netlify, nunca aquí.
import { getStore } from "@netlify/blobs";
import { manejar } from "../../logica.mjs";

export default async (req) => manejar(req, {
  store: getStore({ name: "papa", consistency: "strong" }),
  llave: (globalThis.Netlify && Netlify.env.get("PAPA_LLAVE")) || process.env.PAPA_LLAVE || "",
});

export const config = { path: ["/api/subir", "/api/emparejar", "/api/llamada"] };
