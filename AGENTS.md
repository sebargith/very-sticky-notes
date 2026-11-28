# Instrucciones para agentes (Codex, Claude, Gemini)

- **Estado y relevo:** `HANDOFF.md` (léelo una vez al tomar el control).
- **Diseño y decisiones:** `docs/DISENO.md`.
- **Registro de chats:** `.ai/chats/` (local; está en `.gitignore` y nunca se sube).

## Reglas del proyecto

1. **Privacidad primero:** no agregar servicios de Google ni de Microsoft, backends en la nube, telemetría ni analítica. Todo es local-first, P2P y con cifrado de extremo a extremo.
2. **Nunca subir** notas reales, bases de datos, `.env`, llaves de firma ni certificados.
3. **Commits solo cuando el usuario lo pida**, con autoría únicamente del usuario. **Nunca** agregar `Co-Authored-By` ni ninguna atribución a una IA en commits o PRs.
4. Criptografía solo con librerías auditadas; no inventar algoritmos propios.
5. Idioma: documentación y comunicación con el usuario en español.

## Comandos

```bash
npm install
npm run tauri dev          # app de escritorio en modo desarrollo
npm run build              # compilar la interfaz
cd src-tauri && cargo build
```
