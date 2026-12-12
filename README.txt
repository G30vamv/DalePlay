DalePlay · prototipo local

1. Ejecuta cargo run desde esta carpeta.
2. En Chrome o Edge 116+, abre chrome://extensions o edge://extensions.
   Activa el modo de desarrollador y carga la carpeta extension como
   extensión descomprimida. Repite en otro perfil del navegador.
3. Abre http://127.0.0.1:3190/ en cada perfil y espera a que cargue la pista.
4. Abre DalePlay en el primer perfil, crea la sala y copia su código.
   Usa el código para unirte desde la extensión del segundo perfil.
5. Desde el reproductor del anfitrión, reproduce, pausa o salta a otro
   punto. Compara los segundos en ambas ventanas. Si Chrome bloquea la
   reproducción inicial, pulsa reproducir una vez en la pestaña invitada.

Para la demo o un video público de www.youtube.com/watch, el anfitrión
también puede elegir «Copiar enlace de invitación». El invitado abre ese
enlace en un perfil con DalePlay instalado y acceso a YouTube permitido.
Se abre el contenido y se une a la sala automáticamente. En este prototipo
la carpeta extension usa el servidor local del equipo.

Para volver en las próximas 24 horas, abre el mismo video desde el perfil
del anfitrión y pulsa «Retomar mi sala» en DalePlay. Se recupera la sala
más reciente de ese video en pausa. También puedes abrir su enlace original.
Si se reinició el servidor, entra primero como anfitrión y después comparte
el mismo enlace. El perfil conserva la clave y la última posición registrada.
Si borras los datos de la extensión, se pierde la recuperación del anfitrión.

El servidor se ejecuta en Rust. La interfaz actual vive en la extensión,
que controla elementos de audio y video HTML5 en la pestaña autorizada.
La app de escritorio Tauri y los adaptadores por servicio quedan pendientes.
El prototipo usa un servidor local y está preparado para probar dos perfiles
del mismo equipo.

Prueba por Internet con Render

1. Despliega render.yaml como Blueprint con una sola instancia Free.
   Render publica HTTPS y WSS. El servidor usa PORT para escuchar y
   responde en /health. DALEPLAY_BIND tiene prioridad si se define.
2. Ejecuta node scripts/online.cjs https://TU-SERVICIO.onrender.com
   sustituyendo el ejemplo por el origen HTTPS asignado por Render.
3. Ambos participantes cargan target/extension-online en sus navegadores.
   Usa un perfil con una sola versión de DalePlay activa. Abre la URL
   del servicio para la demo o un video de www.youtube.com/watch.
4. Crea la sala y comparte el enlace de invitación. Si el servicio estaba
   suspendido, el primer inicio puede tardar alrededor de un minuto.
   Al cambiar de servidor, vuelve a generar y cargar la extensión.

La demo genera una pista de 90 segundos localmente. La extensión y el
servidor intercambian órdenes y tiempo de reproducción, sin enviar la pista.
