# ExtNet Pie

Extensión para Chromium y Firefox con dos variantes separadas:

- `chromium/`
- `firefox/`

La UI del popup muestra un donut con `Success`, `Pending` y `Fail`, y el total en el centro. El popup solo tiene un checkbox por sitio para activar o desactivar la extensión en el host actual.

## Qué hace

- Cuenta requests por estado en la pestaña actual.
- Reintenta fallos de red sin HTTP response mediante un hook inyectado en la página.
- Evita exponer esos fallos al sitio mientras el reintento sigue activo.

## Cómo cargarla

### Chromium

1. Abre `chrome://extensions`.
2. Activa `Developer mode`.
3. Pulsa `Load unpacked`.
4. Selecciona la carpeta `chromium/`.

### Firefox

1. Abre `about:debugging#/runtime/this-firefox`.
2. Pulsa `Load Temporary Add-on`.
3. Selecciona el archivo `firefox/manifest.json`.

## Publicación automática

Cuando hay un push a `main`, el workflow `.github/workflows/main-build.yml`:

- empaqueta ambas variantes en `.zip`
- sube los artefactos
- publica un GitHub Release prerelease con ambos paquetes

## Publicar en Chrome Web Store

1. Crea o usa una cuenta de desarrollador de Chrome Web Store.
2. Activa la verificación en dos pasos en tu cuenta de Google.
3. Entra al panel de desarrollador de la Chrome Web Store.
4. Crea un nuevo item y sube el `.zip` generado desde `chromium/`.
5. Completa `Store listing`, `Privacy` y `Distribution`.
6. Revisa que el `manifest.json` esté correcto y que la versión haya subido.
7. Envía el item a revisión con `Submit for Review`.
8. Si quieres publicar automáticamente después de la revisión, deja activada la publicación inmediata; si no, usa `Defer publish`.

Referencia oficial:
- [Publish in the Chrome Web Store](https://developer.chrome.com/docs/webstore/publish)
- [Prepare your extension](https://developer.chrome.com/docs/webstore/prepare/)
- [Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api)

## Publicar en Mozilla Add-ons

1. Crea una cuenta en addons.mozilla.org.
2. Verifica que `firefox/manifest.json` tenga un `browser_specific_settings.gecko.id`.
3. Empaqueta la carpeta `firefox/` como `.zip` o `.xpi`.
4. Entra a AMO y crea un nuevo add-on.
5. Sube el paquete y completa la ficha del complemento.
6. Si usas build propio, adjunta el código fuente y las instrucciones de construcción.
7. Completa la revisión de Mozilla y corrige cualquier observación si te la devuelven.
8. Cuando se publique, Firefox distribuirá actualizaciones desde AMO.

Referencia oficial:
- [Submitting an add-on](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/)
- [Package your extension](https://extensionworkshop.com/documentation/publish/package-your-extension/)
- [Source code submission](https://extensionworkshop.com/documentation/publish/source-code-submission/)
- [Extensions and the add-on ID](https://extensionworkshop.com/documentation/develop/extensions-and-the-add-on-id/)
- [Updating your extension](https://extensionworkshop.com/documentation/manage/updating-your-extension/)

## Qué necesito para automatizar la publicación

Si quieres que el push a `main` no solo construya, sino que también publique en las tiendas, hace falta:

- credenciales de Chrome Web Store API
- cuenta de desarrollador de Google ya verificada
- cuenta de AMO con permisos de publicación
- definición de si publicamos `chromium/` y `firefox/` como dos productos separados o como un mismo proyecto con dos paquetes

Si me das eso, te dejo el pipeline conectado.
