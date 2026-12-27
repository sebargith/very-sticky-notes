// Publica una versión nueva de la app Android para que el celular la tome desde el PC por WiFi.
//
//   node scripts/publicar-android.mjs            sube la versión (x.y.z → x.y.z+1), compila y publica
//   node scripts/publicar-android.mjs 0.3.0      usa esa versión
//   node scripts/publicar-android.mjs --llaves   solo crea las llaves si faltan
//
// Las llaves privadas viven fuera del repositorio, en %USERPROFILE%\.very-sticky-notes\.
// Si se pierden, el celular no aceptará versiones nuevas y habrá que reinstalar la app.

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEYS = path.join(os.homedir(), ".very-sticky-notes");
const UPDATE_KEY = path.join(KEYS, "update-key.pem");
const KEYSTORE = path.join(KEYS, "android-release.jks");
const KEYSTORE_PASS = path.join(KEYS, "android-release.pass");
const PUBLIC_KEY_FILE = path.join(ROOT, "src-tauri", "update-key.pub");
const KEYSTORE_PROPS = path.join(ROOT, "src-tauri", "gen", "android", "keystore.properties");
const TAURI_CONF = path.join(ROOT, "src-tauri", "tauri.conf.json");
const OUT_DIR = path.join(process.env.LOCALAPPDATA ?? os.homedir(), "dev.sebargith.verystickynotes", "updates", "android");
const JAVA_HOME = process.env.JAVA_HOME || "C:\\Program Files\\Android\\Android Studio\\jbr";

function log(msg) {
  console.log(`· ${msg}`);
}

/** Crea las llaves la primera vez: la de firmar actualizaciones y la de firmar el APK. */
function ensureKeys() {
  fs.mkdirSync(KEYS, { recursive: true });

  if (!fs.existsSync(UPDATE_KEY)) {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    fs.writeFileSync(UPDATE_KEY, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    log(`Llave de actualizaciones creada en ${UPDATE_KEY}`);
  }
  const priv = crypto.createPrivateKey(fs.readFileSync(UPDATE_KEY));
  const raw = crypto.createPublicKey(priv).export({ type: "spki", format: "der" }).subarray(-32);
  const pub = raw.toString("base64");
  if (!fs.existsSync(PUBLIC_KEY_FILE) || fs.readFileSync(PUBLIC_KEY_FILE, "utf8").trim() !== pub) {
    fs.writeFileSync(PUBLIC_KEY_FILE, pub + "\n");
    log("Llave pública escrita en src-tauri/update-key.pub");
  }

  if (!fs.existsSync(KEYSTORE)) {
    const pass = crypto.randomBytes(24).toString("base64url");
    fs.writeFileSync(KEYSTORE_PASS, pass, { mode: 0o600 });
    execFileSync(path.join(JAVA_HOME, "bin", "keytool"), [
      "-genkeypair", "-v", "-keystore", KEYSTORE, "-storetype", "PKCS12",
      "-alias", "verystickynotes", "-keyalg", "RSA", "-keysize", "4096", "-validity", "36500",
      "-storepass", pass, "-keypass", pass, "-dname", "CN=Very Sticky Notes",
    ], { stdio: "ignore" });
    log(`Llave de firma del APK creada en ${KEYSTORE}`);
  }
  const pass = fs.readFileSync(KEYSTORE_PASS, "utf8").trim();
  fs.mkdirSync(path.dirname(KEYSTORE_PROPS), { recursive: true });
  fs.writeFileSync(
    KEYSTORE_PROPS,
    [`storeFile=${KEYSTORE.replace(/\\/g, "/")}`, `storePassword=${pass}`, "keyAlias=verystickynotes", `keyPassword=${pass}`, ""].join("\n"),
  );
  return priv;
}

function bumpVersion(requested) {
  const conf = JSON.parse(fs.readFileSync(TAURI_CONF, "utf8"));
  let next = requested;
  if (!next) {
    const [a, b, c] = conf.version.split(".").map(Number);
    next = `${a}.${b}.${c + 1}`;
  }
  if (!/^\d+\.\d+\.\d+$/.test(next)) throw new Error(`Versión inválida: ${next}`);
  conf.version = next;
  fs.writeFileSync(TAURI_CONF, JSON.stringify(conf, null, 2) + "\n");
  const pkgPath = path.join(ROOT, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  pkg.version = next;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  const lockPath = path.join(ROOT, "package-lock.json");
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  lock.version = lock.packages[""].version = next;
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  return next;
}

function build() {
  log("Compilando el APK (solo 64 bits)…");
  const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(ROOT, "scripts", "android.ps1"), "build", "--apk", "--target", "aarch64"], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (r.status !== 0) throw new Error("La compilación falló.");
  const outputs = path.join(ROOT, "src-tauri", "gen", "android", "app", "build", "outputs", "apk");
  const apks = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".apk") && p.includes("release")) apks.push(p);
    }
  };
  walk(outputs);
  apks.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!apks.length) throw new Error("No se encontró el APK compilado.");
  return apks[0];
}

function publish(apk, version, priv) {
  const data = fs.readFileSync(apk);
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  const size = data.length;
  const message = `very-sticky-notes android ${version} ${sha256} ${size}`;
  const signature = crypto.sign(null, Buffer.from(message), priv).toString("base64");
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.copyFileSync(apk, path.join(OUT_DIR, "app.apk"));
  fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify({ version, sha256, size, signature }, null, 2));
  log(`Publicada la versión ${version} (${(size / 1048576).toFixed(1)} MB).`);
  log("El celular la verá al abrir la app, si está en la misma WiFi y la app del PC está abierta.");
}

const args = process.argv.slice(2);
const priv = ensureKeys();
if (!args.includes("--llaves")) {
  const version = bumpVersion(args.find((a) => !a.startsWith("--")));
  log(`Versión ${version}`);
  publish(build(), version, priv);
}
