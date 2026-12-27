import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./loadTs.mjs";
const { dropped } = await loadTs("drop");

test("la selección de texto conserva la indentación y saltos al enviarla", async () => {
  const text = "  función de prueba\n\tsegunda línea\n";
  const result = await dropped({getData: type => type === "text/plain" ? text : "", files:[], items:[]});
  assert.equal(result.text, text);
});

test("extrae una URL e ignora comentarios de la lista", async () => {
  const result = await dropped({getData: type => type === "text/uri-list" ? "# prueba\r\nhttps://example.org/\r\n" : "", files:[], items:[]});
  assert.equal(result.text,"https://example.org/");
});

test("conserva rutas y lee todas las páginas de una carpeta", async () => {
  const leaf = name => ({ name, isFile:true, file: done => done({name}) });
  const dir = (name,...pages) => ({name, isFile:false, createReader: () => ({readEntries: done => done(pages.shift() ?? [])})});
  const root=dir("ejemplo",[leaf("uno.pdf")],[dir("sub",[leaf("dos.png")])]);
  const result = await dropped({getData:()=>"",files:[],items:[{webkitGetAsEntry:()=>root}]});
  assert.deepEqual(result.items.map(i=>i.name),["ejemplo/uno.pdf","ejemplo/sub/dos.png"]);
});
