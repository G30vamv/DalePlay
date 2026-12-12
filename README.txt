DalePlay
Por G30vamv

¿Te ha pasado que intentas ver algo con alguien a distancia y terminan
preguntándose a cada rato «¿en qué minuto vas?»?

Estoy creando DalePlay para que podamos ver videos juntos aunque cada
quien esté en su casa. Creas una sala, compartes el enlace y le das
al play. Si pausas para ir por algo de comer o retrocedes para volver
a ver una escena, el video se mueve al mismo punto para todos.

Quiero que DalePlay sea gratis y que puedas usarlo sin crear otra cuenta.
Cada persona abre el video desde su propio navegador y usa su suscripción
si la plataforma la pide.

El proyecto todavía está en pruebas. Ya logré sincronizar un video entre
Windows y macOS por Internet. Ahora quiero que funcione en más sitios,
incluidos esos que casi nadie conoce.

¿Hay alguna página que usas para ver videos con tus amigos?
Cuéntame cuál es en la sección Issues de GitHub. ¡Me gustaría probarla!

DalePlay 0.2.1

Descargas en https://github.com/G30vamv/DalePlay/releases/latest

Para ver una página juntos, cada persona necesita la extensión. En la
app elige «Instalar extensión» y selecciona el navegador y el perfil.
En Windows, la instalación automática para Brave y navegadores Chromium
compatibles abre el administrador del perfil elegido. Si das permiso,
activa el modo de desarrollador y lo deja encendido para que funcione
la extensión sin empaquetar. Guarda tus pestañas si tienes que reiniciar.
Si tu navegador no ofrece instalación automática, usa el método manual.

• Chrome, Edge, Brave, Chromium, Opera, Opera GX y Vivaldi. Abre el
  administrador de extensiones, activa el modo de desarrollador y carga
  la carpeta sin comprimir. Consérvala después de instalar.
• Firefox 128 o posterior, experimental. En about:debugging abre
  «Este Firefox» y carga manifest.json como complemento temporal.
  Repite al reiniciar. Autoriza el acceso al sitio si se solicita.
• También puedes descomprimir el ZIP de tu navegador sin usar la app.
  Safari y los navegadores móviles quedan fuera de esta versión.

Abre el mismo contenido, crea una sala y comparte el código.
Con clientes y servidor compatibles, todos pueden pausar y reproducir.
Solo el anfitrión puede cambiar la posición de toda la sala. Para
páginas públicas también puedes copiar el enlace cuando esté disponible.
Verifica la dirección antes de compartirla. Cada participante necesita
acceso propio al contenido. Los anuncios y algunos reproductores pueden
interrumpir la sincronización.

Para archivos locales, abre DalePlay en cada equipo y elige una copia
del mismo archivo. Usa Internet para conectar equipos distintos.
El modo local requiere el servidor de desarrollo en el mismo equipo.
