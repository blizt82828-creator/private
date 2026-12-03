# Plan: RX7 FREE KEY

## Requisitos del producto

La web muestra “UNETE AH NUESTROS GRUPOS D TELEGRAM PARA RESIVIR TU KEY GRATIS” y los botones BLIZT IOS (`https://t.me/xitstylechanel`), RX7 MODZ OFC (`https://t.me/black_ios12`) y DAURY IOS (`https://t.me/+LkEqiRvrJIQzNzBh`), en columna. Cada clic abre Telegram en otra pestaña e inicia su propio contador de tres segundos. ACCEDER aparece solamente cuando los tres contadores terminan. Después se ofrece una key HBOX de un día, con botón COPIAR y ventana de visualización de quince segundos; al agotarse el tiempo se limpia la pantalla de la key y se vuelve al inicio del acortador.

La ruta directa de entrada nunca muestra el flujo: el servidor genera un enlace ShrinkEarn de destino único y redirige al visitante; solo el retorno con el ticket vigente y cookie de sesión válida permite mostrar el inicio. Las credenciales de ShrinkEarn y el token de KeyDesk permanecen en variables de entorno del servidor. El sitio Render no guarda keys ni estado en disco. La emisión final se hace en un endpoint privado nuevo de RX7 KeyDesk, que usa la emisión existente de Supabase para crear solo HBOX por un día y aplica límites persistentes en SQLite.

La verificación del retorno demuestra que el usuario siguió el enlace de ShrinkEarn generado para esa sesión; no depende del encabezado `Referer`. Los botones y el retardo de Telegram son una barrera de interfaz, no prueba de que una cuenta se haya unido a un grupo. La web no podrá borrar del portapapeles una key que ya se copió; solo ocultará la key en pantalla después de quince segundos.

## Diseño

Tres estilos distintivos: “kiosco de acceso neón industrial” (p=0.04), “panel social editorial en blanco y azul” (p=0.03), “arcade cyberpunk saturado” (p=0.02). Se elige **kiosco de acceso neón industrial**.

- **Movimiento:** consola de acceso contemporánea, con señales inspiradas en paneles de control y tipografía monoespaciada solo para estados y claves.
- **Principios:** una acción principal por etapa; progreso visible; controles grandes para móvil; estados de error claros sin filtrar detalles internos.
- **Color:** fondo azul-negro para contraste, cian para progreso válido, violeta para identidad y ámbar para temporizadores.
- **Composición:** una columna móvil estrecha como tarjeta de pase; en pantallas amplias, un rail lateral de estado acompaña a la tarjeta sin ocultar el foco.
- **Motivos:** marco de terminal, anillos de cuenta regresiva y etiqueta RX7 con línea luminosa.
- **Interacción:** cada botón de Telegram tiene estado pendiente, cuenta regresiva y completado. ACCEDER solo se activa al completar los tres. La key se muestra en un panel aislado con cuenta regresiva explícita.
- **Animación:** transiciones cortas, no dependientes de movimiento continuo; respetar `prefers-reduced-motion`.
- **Tipografía:** system sans-serif para lectura y system monospace para tiempos, estados y key.
- **Marca:** RX7 FREE KEY, directa y enfocada en acceso gratis a una key diaria. Personalidad técnica, clara y enérgica. Voz de interfaz: “Completa los tres pasos para continuar” y “La key se oculta al terminar el contador”.
- **Wordmark:** distintivo geométrico “R7” en una placa de terminal, acompañado por el nombre FREE KEY; sin logos de Telegram ni marcas ajenas como marca propia.
- **Color de firma:** cian eléctrico reservado para progreso y acción habilitada.

## Arquitectura y estructura

- `server.js`: Express, cookies HMAC, middleware de acceso ShrinkEarn, retorno firmado, Turnstile, creación de enlaces únicos, rate limit en memoria para tráfico de interfaz y proxy de emisión hacia KeyDesk.
- `public/index.html`, `public/assets/style.css`, `public/assets/app.js`: interfaz móvil, botones de Telegram, contadores, vista de key, copia y expiración de quince segundos.
- `public/manus-routes.json`: manifest de ruta del preview.
- `.env.example`: nombres y valores de ejemplo no secretos, nunca credenciales.
- `Dockerfile`, `package.json`, `README-RENDER.md`: ejecución compatible con Render Free y guía de despliegue.
- Proyecto KeyDesk existente: `server/index.js` añade un endpoint privado antes del middleware de sesión del panel; `server/db.js` añade tabla de claims diarios y rate de IP; pruebas nuevas validan rechazo sin token, app/duración fijas y límites. No se cambiará la base de datos de Supabase ni el VPS remoto desde este trabajo.

## Dependencias externas y límites

ShrinkEarn anuncia API, pero la ruta oficial Developers API redirige al inicio de sesión y la documentación pública no confirma el endpoint ni el JSON de respuesta. El adaptador usa la ruta de ejemplo configurable y falla cerrado; el README exige verificar el contrato dentro de la cuenta antes de producción. Render Free puede dormir tras inactividad y usa almacenamiento efímero, así que el sitio es stateless y las keys quedan solo en KeyDesk. La emisión HBOX depende de la RPC/Supabase ya configurada para la emisión de un día en el KeyDesk actual.
