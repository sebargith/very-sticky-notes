import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./loadTs.mjs";

const { queueShared, sharedParts, fileSize } = await loadTs("shared");

test("las selecciones conservan espacios, líneas, signos y enlaces sin interpretar HTML", () => {
  const text = "  **texto**\n(https://example.org/ruta), www.example.org. <b>html</b>\t";
  const parts = sharedParts(text);
  assert.equal(parts.map(part => part.text).join(""), text);
  assert.deepEqual(parts.flatMap(p => p.url ?? []), ["https://example.org/ruta", "https://www.example.org/"]);
  assert.ok(!sharedParts("data:text/html,abc file:///tmp/x javascript:alert() https://test@ejemplo.org").some(x => x.url));
});

test("no genera mensajes vacíos y envía texto intacto sin archivos", async () => {
  const calls = [];
  const call = async (cmd, args) => calls.push([cmd, args]);
  await assert.rejects(queueShared(" \t\n ", [], call));
  const text = "  Ejemplo de prueba\n  Dos líneas  ";
  await queueShared(text, [], call);
  assert.deepEqual(calls, [["shared_send", { text, files: [] }]]);
});

test("envío mixto por bloques, incluso con nombres repetidos y archivos vacíos", async () => {
  const bytes = new Uint8Array(384 * 1024 + 9).map((_, i) => i % 251);
  const files = [new File([bytes], "prueba ñ.bin"), new File([], "prueba ñ.bin")];
  const calls = [];
  await queueShared("prueba", files, async (cmd, args) => calls.push([cmd, args]));
  assert.deepEqual(calls.map(([cmd]) => cmd), ["shared_chunk", "shared_chunk", "shared_chunk", "shared_send"]);
  const [a, b, empty, sent] = calls.map(([, args]) => args);
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, empty.id);
  assert.equal(empty.data, "");
  assert.equal(Buffer.concat([Buffer.from(a.data, "base64"), Buffer.from(b.data, "base64")]).compare(bytes), 0);
  assert.deepEqual(sent, { text: "prueba", files: [{ id: a.id, name: files[0].name }, { id: empty.id, name: files[1].name }] });
  assert.equal(fileSize(files[1].size), "0 B");
  assert.equal(fileSize(2 ** 32), "4 GB");
});

test("si un adjunto falla se descartan solamente los temporales de ese envío", async () => {
  const staged = [];
  let cleanup;
  await assert.rejects(queueShared("", [new File([], "uno.png"), new File([], "dos.png")], async (cmd, args) => {
    if (cmd === "shared_cancel") cleanup = args;
    else if (cmd === "shared_chunk") {
      staged.push(args.id);
      if (staged.length === 2) throw new Error("fallo simulado");
    } else assert.fail();
  }));
  assert.equal(staged.length, 2);
  assert.deepEqual(cleanup, { ids: staged });
});
