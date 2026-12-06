import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

// Compila el módulo real con la dependencia existente; funciona también en Node 20.
const source = await readFile(new URL("../src/edgeInteraction.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
});
const { shouldCollapse } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

const idle = {
  now: 5000, lastNearAt: 1000, lastInputAt: -Infinity,
  pointerNear: false, windowFocused: false, editableFocused: false,
  outsideClick: false, pinned: false,
};

test("leer con el mouse dentro o cerca mantiene abierto el panel sin foco", () => {
  assert.equal(shouldCollapse({ ...idle, pointerNear: true }), false);
});

test("alejarse tiene una breve tolerancia, después cierra", () => {
  assert.equal(shouldCollapse({ ...idle, now: 1399 }), false);
  assert.equal(shouldCollapse({ ...idle, now: 1400 }), true);
});

test("escribir activamente permite mantener el mouse lejos", () => {
  assert.equal(shouldCollapse({ ...idle, windowFocused: true, editableFocused: true, lastInputAt: 4900 }), false);
});

test("un campo que solo conserva el foco no bloquea el cierre", () => {
  assert.equal(shouldCollapse({ ...idle, windowFocused: true, editableFocused: true, lastInputAt: 2000 }), true);
});

test("dejar de escribir termina la protección aunque siga el cursor de texto", () => {
  const typing = { ...idle, windowFocused: true, editableFocused: true, lastInputAt: 2501 };
  assert.equal(shouldCollapse(typing), false);
  assert.equal(shouldCollapse({ ...typing, now: 5001 }), true);
});

test("perder foco invalida la actividad antigua del editor", () => {
  assert.equal(shouldCollapse({ ...idle, editableFocused: true, lastInputAt: 4990 }), true);
});

test("un clic fuera cierra incluso dentro del margen de cercanía", () => {
  assert.equal(shouldCollapse({ ...idle, pointerNear: true, outsideClick: true }), true);
});

test("un clic fuera gana a la protección por escritura reciente", () => {
  assert.equal(shouldCollapse({ ...idle, outsideClick: true, windowFocused: true, editableFocused: true, lastInputAt: 4990 }), true);
});

test("solo la opción explícita de dejar abierta evita el cierre", () => {
  assert.equal(shouldCollapse({ ...idle, pinned: true, outsideClick: true }), false);
});
