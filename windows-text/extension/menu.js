const api = globalThis.browser ?? chrome;
const menuId = "send-selection";

api.runtime.onInstalled.addListener(() => {
  api.contextMenus.create({
    id: menuId,
    title: "Enviar a mi celular",
    contexts: ["selection"],
  });
});

api.contextMenus.onClicked.addListener(async ({ menuItemId, selectionText }) => {
  if (menuItemId !== menuId || !selectionText?.trim()) return;
  let saved = false;
  try {
    const result = await api.runtime.sendNativeMessage("dev.sebargith.verystickynotes", {
      text: selectionText,
    });
    saved = result?.ok === true;
  } catch {
    // El navegador puede bloquear el host o no encontrar la app.
  }
  await api.action.setBadgeBackgroundColor({ color: saved ? "#186C48" : "#AA2E24" });
  await api.action.setBadgeText({ text: saved ? "✓" : "!" });
  await api.action.setTitle({
    title: saved
      ? "Texto guardado en Very Sticky Notes para sincronizar con el celular."
      : "No se pudo guardar el texto. Revisa Very Sticky Notes y vuelve a intentarlo.",
  });
});
