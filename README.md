# Conexión Estable

Extensión para Chrome y Firefox que ayuda a navegar en redes de mala conectividad. Detecta el estado de la conexión y, cuando es lenta u offline, activa un modo de ahorro de datos que bloquea imágenes y video para reducir el peso de las páginas.

## Nuevo overlay en cada página

- Botón flotante en la esquina inferior derecha.
- Al tocarlo, abre un cajón flotante a la derecha con:
  - Primer switch para activar/desactivar la extensión.
  - Logs de requests separados entre HTTP y errores.
  - Filtros y búsqueda.
  - Gestión de cache por extensión (`.js`, `.css`, `.html`).

## Cómo importar la extensión en Chrome (paso a paso)

1. Abre Chrome.
2. En la barra de direcciones, escribe `chrome://extensions` y presiona Enter.
3. Activa **Modo desarrollador** (arriba a la derecha).
4. Haz clic en **Cargar descomprimida**.
5. Selecciona la carpeta del proyecto: `/ruta/al/proyecto/extnet/chrome`.
6. Verifica que la extensión quede habilitada.
7. Abre cualquier página y usa el botón flotante en la esquina inferior derecha.

## Cómo importar la extensión en Firefox ESR (paso a paso)

1. Abre Firefox ESR.
2. En la barra de direcciones, escribe `about:debugging#/runtime/this-firefox` y presiona Enter.
3. Haz clic en **Cargar complemento temporal**.
4. Selecciona la carpeta del proyecto: `/ruta/al/proyecto/extnet/firefor`.
5. Verifica que la extensión quede habilitada.
6. Abre cualquier página y usa el botón flotante en la esquina inferior derecha.

## Qué hace

- Revisa la conectividad cada minuto y cuando presionas "Revisar ahora" en el popup.
- Muestra el estado en el badge (`OK`, `LOW`, `OFF`).
- Si el modo ahorro está activo y la conexión es mala, bloquea imágenes y media (DNR en Chrome, `webRequestBlocking` en Firefox).
- Registra requests HTTP y errores de red.
- Cachea recursos por extensión cuando está habilitado.
- Reintenta requests fallidas por red (solo GET) en segundo plano.

## Notas sobre cache y reintentos

No es posible forzar el uso del cache HTTP del navegador ni actuar como un proxy transparente para todas las requests desde una extensión MV3. Lo que sí hacemos aquí es:

- Un cache propio de la extensión, que guarda copias cuando detecta recursos con las extensiones seleccionadas.
- Reintentos en segundo plano para fallos de red (solo GET), registrando el resultado en el cajón.

## Próximos pasos sugeridos

- Ajustar la heurística de latencia para tu realidad local.
- Agregar una lista blanca de sitios donde no se bloqueen imágenes.
- Permitir exportar logs o cache.
