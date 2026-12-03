# Parche local RX7 KeyDesk — reclamos gratuitos

Este parche está basado en el código fuente revisado de RX7 KeyDesk. **No se ha aplicado al VPS ni se ha leído, modificado o incluido el `.env` real.** Compara el parche con la versión vigente del servidor antes de copiar archivos; no reemplaces todo el directorio `server/`.

## Archivos del parche

- `server/free-key-router.js`: endpoints privados `POST /api/internal/gate-ticket` y `POST /api/internal/free-key`.
- `server/free-key-router.test.js`: pruebas sin conexión a Supabase; usan dependencias simuladas.
- `server/index.js` y `server/db.js`: montan los endpoints antes de la autenticación del panel y crean tablas para tickets consumidos y reclamos en SQLite.
- `package.json`: agrega el chequeo y la prueba del módulo.

La ruta valida `Authorization: Bearer <token>` con comparación de tiempo constante. Solo acepta `request_id`, `visitor_hash` e `ip_hash`; rechaza cualquier campo adicional. No admite duración o app desde el cliente y fija `appId: hbo`, `days: 1` y `maxDevices: 1`. Reutiliza `moon.issue` y `appAccess.issue`, guarda la key cifrada en el registro existente de `issued_keys` y registra el reclamo en SQLite. Una key se entrega únicamente después de confirmar la sincronización con la app.

El endpoint `/gate-ticket` solo acepta el hash SHA-256 de un nonce aleatorio y lo inserta con `INSERT OR IGNORE`. Si el hash ya se consumió, responde 409. Se eliminan hashes consumidos con más de 24 horas; el ticket firmado de Render vence a la hora, por lo que su repetición se bloquea en almacenamiento durable y no depende de la memoria ni del filesystem de Render.

Render llama a `POST /api/internal/gate-ticket` antes de emitir la cookie que habilita la interfaz. Usa el mismo `RX7_FREE_KEY_API_TOKEN` que `/free-key`; el endpoint no guarda el nonce en claro ni devuelve datos sensibles.

El límite persistente es **una solicitud por visitante cada 24 horas y cinco visitantes por IP cada 24 horas**. Los identificadores se reciben como HMAC SHA-256 del servicio Render, no como IP o ID de sesión en texto claro. La base SQLite es local al KeyDesk; mantén su montaje/volumen persistente ya existente. La arquitectura KeyDesk revisada usa un solo proceso Node que escribe en SQL.js; no ejecutes varios procesos escribiendo la misma DB SQLite.

## Antes de aplicarlo

1. Haz un respaldo del código actual por tu procedimiento habitual, sin imprimir ni adjuntar `.env`, `data/`, SQLite ni respaldos con secretos.
2. Copia solo los archivos del parche sobre el código KeyDesk correspondiente y revisa el diff. No reemplaces el `.env`, `data/`, Docker Compose ni otras carpetas.
3. Revisa que `server/index.js` mantenga la ruta antes de `app.use('/api/', auth.requireAuth)` y que se importe `createFreeKeyRouter` desde `./free-key-router`.
4. En el terminal de KeyDesk, ejecuta `node --check server/index.js`, `node --check server/free-key-router.js`, `node --test server/free-key-router.test.js` y el `pnpm run check` del proyecto.
5. Para habilitar la integración, genera tú un token nuevo con `openssl rand -hex 32`. Agrégalo manualmente como `RX7_FREE_KEY_API_TOKEN` en la configuración privada de KeyDesk y pon el mismo valor en Environment de Render. No uses el token del panel ni ninguna clave de Supabase.
6. Reinicia KeyDesk y valida su health check y una prueba negativa sin Authorization antes de conectar Render. No invoques la ruta de emisión de producción para probar: el test unitario usa mocks.

Si no agregas el token a KeyDesk, el endpoint devuelve 401 y no emite keys. La ruta está construida para una key HBOX diaria real; no se puede validar la RPC final sin el entorno del usuario y no se ha hecho ninguna llamada de emisión real desde esta tarea.
