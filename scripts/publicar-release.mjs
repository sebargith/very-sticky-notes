// Publica un par APK/manifiesto ya firmado y servido por el actualizador local.
// Uso tras subir el commit de la versión: node scripts/publicar-release.mjs
import { createHash, createPublicKey, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const cwd = fileURLToPath(new URL("../",import.meta.url));
const read = name => readFileSync(new URL("../"+name,import.meta.url),"utf8");
const repo = "sebargith/very-sticky-notes";
const version = JSON.parse(read("src-tauri/tauri.conf.json")).version;
assert.match(version,/^\d+\.\d+\.\d+$/);
const tag = "android-v"+version;
const releasePath = "/repos/"+repo+"/releases";
const git = (...args) => execFileSync("git",args,{cwd,encoding:"utf8"}).trim();
const head = git("rev-parse","HEAD");
const checkOnly = process.argv.includes("--verificar");
const publicOnly = process.argv.includes("--verificar-publicacion");
const base = publicOnly ? "https://github.com/"+repo+"/releases/" : "http://127.0.0.1:47820/android/";

async function loadAsset(name) {
  const path = publicOnly ? name === "manifest.json" ? "latest/download/" : "download/"+tag+"/" : "";
  const res = await fetch(base+path+name,{signal:AbortSignal.timeout(90000),redirect:publicOnly?"follow":"error"});
  if (!res.ok) throw Error("No se pudo obtener "+name+" (HTTP "+res.status+")");
  return Buffer.from(await res.arrayBuffer());
}

const {version: published, sha256, size, signature} = JSON.parse(await loadAsset("manifest.json"));
assert.equal(version,published,"La versión disponible no coincide con el proyecto.");
const raw = Buffer.from(read("src-tauri/update-key.pub").trim(),"base64");
const key = createPublicKey({key:Buffer.concat([Buffer.from("302a300506032b6570032100","hex"),raw]),format:"der",type:"spki"});
const message = Buffer.from(["very-sticky-notes android",version,sha256,size].join(" "));
assert(verify(null,message,key,Buffer.from(signature,"base64")),"Firma incorrecta.");
const apk = await loadAsset("app.apk");
assert.equal(apk.length,size);
assert.equal(createHash("sha256").update(apk).digest("hex"),sha256);
const manifest = Buffer.from(JSON.stringify({version,sha256,size,signature},null,2));
console.log("Android %s verificado (%d bytes).",version,size);
if (checkOnly || publicOnly) process.exit(0);
assert.equal(git("status","--porcelain","--untracked-files=no"),"","Hay cambios sin registrar.");
assert.equal(head,git("rev-parse","origin/main"),"Sube primero el commit de la versión.");

// Usa la sesión de Git en el PC. Nunca incluir la autenticación en URLs,
// argumentos, archivos, mensajes ni en las descargas de la aplicación.
function authorization() {
  if (process.env.GH_TOKEN) return "Bearer "+process.env.GH_TOKEN;
  const result = execFileSync("git",["credential","fill"],{
    cwd,input:"protocol=https\nhost=github.com\npath="+repo+".git\n\n",
    encoding:"utf8",stdio:["pipe","pipe","ignore"],
    env:{...process.env,GIT_TERMINAL_PROMPT:"0",GCM_INTERACTIVE:"never"}
  });
  const token = /^password=(.+)$/m.exec(result)?.[1];
  if (!token) throw Error("Inicia sesión en GitHub en este PC.");
  return "Bearer "+token;
}
let auth;
try { auth = authorization(); } catch { throw Error("Se necesita una sesión de GitHub con permiso para crear versiones."); }

async function api(method,suffix,body,type="application/json") {
  const host = Buffer.isBuffer(body) ? "uploads.github.com" : "api.github.com";
  const res = await fetch("https://"+host+releasePath+suffix,{
    method,redirect:"error",signal:AbortSignal.timeout(120000),
    headers:{Authorization:auth,Accept:"application/vnd.github+json","Content-Type":type,"User-Agent":"VeryStickyNotes-Publisher"},
    body:Buffer.isBuffer(body)?body:JSON.stringify(body)
  });
  if (!res.ok) throw Error("GitHub Releases: "+method+" "+suffix+" (HTTP "+res.status+")");
  return res.json();
}
const releases = await api("GET","?per_page=100");
let release = releases.find(r=>r.tag_name===tag);
if (release && (!release.draft || release.target_commitish!==head)) throw Error("La etiqueta ya está en uso.");
if (!release) release = await api("POST","",{
  tag_name:tag,target_commitish:head,name:"Android "+version,draft:true,
  body:"Instala app.apk en Android ARM64. La aplicación comprueba la firma del manifiesto y la integridad del instalador."
});
for (const [name,bytes,mime] of [["app.apk",apk,"application/vnd.android.package-archive"],["manifest.json",manifest,"application/json"]]) {
  const existing = release.assets.find(a=>a.name===name);
  const asset = existing ?? await api("POST","/"+release.id+"/assets?name="+name,bytes,mime);
  assert.equal(asset.state,"uploaded");
  assert.equal(asset.size,bytes.length);
  assert.equal(asset.digest,"sha256:"+createHash("sha256").update(bytes).digest("hex"));
}
const draft = await api("GET","/"+release.id);
assert.equal(draft.assets.length,2);
assert(draft.draft);
const live = await api("PATCH","/"+release.id,{draft:false,make_latest:"true"});
console.log(live.html_url);
