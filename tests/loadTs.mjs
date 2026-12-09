import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

/**
 * Compila módulos reales de `src/` (el primero es el que se importa) a una carpeta temporal,
 * para que sus importaciones relativas entre sí funcionen. Funciona también en Node 20.
 */
export async function loadTs(...names) {
  const dir = await mkdtemp(join(tmpdir(), "vsn-ts-"));
  for (const name of names) {
    const source = await readFile(new URL(`../src/${name}.ts`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
    });
    await writeFile(join(dir, `${name}.mjs`), outputText.replace(/from "\.\/(\w+)"/g, 'from "./$1.mjs"'));
  }
  return import(pathToFileURL(join(dir, `${names[0]}.mjs`)).href);
}