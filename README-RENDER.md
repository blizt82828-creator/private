# RX7 FREE KEY — Render Free

Este proyecto es un sitio Node/Express independiente. La web pública comprueba el retorno de un enlace de ShrinkEarn y, tras los pasos visuales de Telegram y Turnstile, solicita a RX7 KeyDesk una key HBOX de un día. La key no se crea ni se almacena en Render.

## Qué hace y qué no demuestra

La entrada normal a `/` inicia un enlace ShrinkEarn con un `state` aleatorio ligado a una cookie firmada de esa sesión. Al volver, Render comprueba la cookie y KeyDesk consume atómicamente el hash SHA-256 del ticket en SQLite; un callback repetido se rechaza incluso si se repiten las cookies capturadas. Ir directamente al sitio no muestra la aplicación: comienza otra vez el acortador. Las llamadas a la API de reclamo también requieren la sesión y el pase verificados.

Los tres botones se muestran en columna y abren BLIZT IOS, RX7 MODZ OFC y DAURY IOS. Cada contador dura tres segundos y ACCEDER aparece al completar los tres. Esto solo verifica los clics y los temporizadores en el navegador; **no prueba que el visitante se haya unido a Telegram**.

Después de Turnstile, KeyDesk emite exclusivamente HBOX por un día. COPIAR funciona mientras la key está visible durante 15 segundos. Cuando acaba la ventana, el navegador oculta la key, borra las cookies de acceso y vuelve a `/`, que inicia un nuevo enlace de ShrinkEarn. La web no puede borrar del portapapeles una key que el visitante ya copió; el temporizador es una restricción de la interfaz, no una barrera contra alguien que manipule su propio navegador.

## Requisitos antes de activar el servicio

1. Aplicar por separado el parche local `RX7-KeyDesk-FreeKey-Patch.zip` al código fuente de KeyDesk y revisar sus pruebas. Este proyecto no modifica el VPS. KeyDesk debe incorporar las rutas `POST /api/internal/gate-ticket` y `POST /api/internal/free-key` antes de su autenticación del panel.
2. Generar un token nuevo de 32 bytes hexadecimales con `openssl rand -hex 32` en un equipo de confianza. Configurar ese mismo valor como `RX7_FREE_KEY_API_TOKEN` en KeyDesk y en Render. No copiarlo en código, en el frontend ni en Git. No reutilizar una contraseña del panel, service-role key ni credencial de Supabase.
3. El entorno actual de KeyDesk debe tener habilitada su emisión HBOX por RPC. La ruta reutiliza las funciones existentes `moon.issue` y `appAccess.issue`; no cambia Supabase.
4. Crear un widget de Cloudflare Turnstile que autorice el hostname público de Render y anotar su site key y secret key en el panel de Render.

## Verificación pendiente de ShrinkEarn

La página pública de ShrinkEarn anuncia una API, pero su ruta oficial Developers API redirige a la pantalla de inicio de sesión. La FAQ pública describe el acortado manual, no publica el endpoint API ni el esquema de respuesta. Por eso el contrato del endpoint y el JSON **no se pueden dar por comprobados sin la información que aparece en la cuenta del propietario**. Fuente oficial: [Developers API](https://shrinkearn.com/member/tools/api), [página principal](https://shrinkearn.com/), [FAQ](https://shrinkearn.com/faqs).

El adaptador viene preparado con `https://shrinkearn.com/api`, parámetros `api`, `url` y `format=json`, y reconoce varias propiedades habituales de URL corta. Antes de usarlo en producción, abre **Developers API** desde la cuenta ShrinkEarn, confirma ahí la URL y los nombres exactos de parámetros/respuesta, y actualiza `SHRINKEARN_API_URL` o el parser si la cuenta documenta otra cosa. La petición falla cerrada: una respuesta desconocida no concede el pase. No subas la API key a este proyecto ni la envíes por chat.

El nonce del callback está firmado, ligado a la cookie de la sesión y solo se consume una vez en SQLite de KeyDesk; una repetición exacta se rechaza aunque se reenvíen las cookies. ShrinkEarn no expone públicamente un callback firmado verificable en la documentación consultada. Hasta confirmar qué garantía de callback ofrece la API de la cuenta, no se debe interpretar el nonce local como una firma del proveedor ni como prueba criptográfica de que el visitante completó el acortador.

## Preparación de Render

1. Guarda el ZIP del sitio en un repositorio privado de GitHub (o en el repositorio que quieras conectar) sin añadir `.env`, archivos de base de datos, credenciales ni el ZIP del parche como si fuera código del sitio.
2. En Render elige **New → Web Service**, conecta ese repositorio y selecciona el directorio raíz de este proyecto.
3. Usa Runtime **Node**, Build Command `npm ci` y Start Command `npm start`. Selecciona el plan Free y configura el health check path `/healthz`.
4. En **Environment** configura las variables que siguen. Los ejemplos están en `.env.example`; ese archivo solo contiene marcadores y no se lee automáticamente en producción.
5. Guarda y despliega desde el panel de Render cuando tú decidas. No hay publicación ni servicio Render creado por este trabajo.

Variables requeridas:

- `NODE_ENV=production`
- `PUBLIC_BASE_URL=https://<hostname-publico-de-render>` (origen HTTPS, sin ruta ni barra final)
- `SESSION_SECRET`: cadena aleatoria única de al menos 32 bytes; genera, por ejemplo, con `openssl rand -hex 32`.
- `SHRINKEARN_API_URL`: endpoint confirmado en Developers API; hasta confirmar se deja el valor de ejemplo `https://shrinkearn.com/api`.
- `SHRINKEARN_API_KEY`: API key de Developers API, solo en variables privadas de Render.
- `KEYDESK_API_BASE`: URL HTTPS pública del KeyDesk, incluyendo el prefijo que use tu proxy inverso, pero sin `/api/internal/free-key`. Por ejemplo, si el panel está publicado bajo `/keydesk`, configura `https://<host>/keydesk`.
- `RX7_FREE_KEY_API_TOKEN`: el mismo token aleatorio que agregues manualmente en el entorno de KeyDesk.
- `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY`: la clave pública y el secreto del widget Turnstile configurado para el hostname de Render. El secreto es solo de servidor.

Render Free puede suspender un servicio inactivo y su filesystem es efímero ([documentación oficial](https://render.com/docs/free)). La sesión está en cookies firmadas; los tickets consumidos, límites diarios e idempotencia viven en la SQLite de KeyDesk, y Render no persiste keys en disco. Render puede tardar en reactivar el proceso tras el reposo; el primer visitante puede notar demora.

## Prueba previa al uso real

La Preview WebDev usa `PREVIEW_DEMO=1`: muestra la interfaz y una key marcada como simulada; **no llama a ShrinkEarn, Turnstile ni KeyDesk y no genera una key real**. Ejecuta `npm test` y `npm run check` antes de conectar un dominio. Tras desplegar, configura en Render las credenciales y prueba desde un navegador normal que el primer acceso vaya a ShrinkEarn, el retorno correcto abra los pasos y una petición directa a `/api/config` sin pase responda 403.

No compartas capturas que muestren la key activa. Para limitar el abuso, KeyDesk permite una solicitud por visitante cada 24 horas y un máximo de cinco visitantes por IP cada 24 horas. Los hashes de tickets consumidos, límites, idempotencia y reservas de solicitud se guardan en SQLite de KeyDesk, no en la instancia gratuita de Render.
