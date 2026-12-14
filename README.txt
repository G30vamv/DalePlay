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

DalePlay 0.3.3 · versión de escritorio

Esta versión reemplaza a la extensión independiente 0.2.1. Todos los
participantes necesitan la aplicación nueva. Para sincronizar una pestaña
también necesitan DalePlay Connector. Desactiva la extensión anterior,
cierra sus salas y crea una nueva. No se importan las claves antiguas.

Descargas y código
https://github.com/G30vamv/DalePlay/releases
https://github.com/G30vamv/DalePlay

Brave en Windows
Si instalaste el conector de 0.3.2, abre primero la app 0.3.3. DalePlay
repara el registro de Brave de tu usuario al arrancar. Prueba a conectar
la pestaña de nuevo. No necesitas cambiar de perfil.

Primer uso en Windows x64

1. Descarga el ejecutable de Windows x64. No necesitas descargar DLL.
   Si usas una compilación alternativa en ZIP, extrae todos sus archivos.
   Abre la aplicación y pulsa «Instalar extensión». Elige tu navegador.
2. Si ya instalaste Connector desde una tienda admitida por tu compilación,
   pulsa «Vincular extensión de tienda».
   Si no aparece el botón, comprueba que la compilación admite esa tienda.
3. En Windows pulsa «Instalar automáticamente» con la ventana del perfil
   deseado activa antes de volver a DalePlay. Deja libre la pestaña nueva.
   El asistente activa el modo de desarrollador. Como alternativa, elige
   «Instalación manual». En Chromium activa el
   modo desarrollador y carga la carpeta descomprimida que indica la app.
   Consérvala y mantén ese modo activo. En perfiles compatibles de Windows
   el asistente puede hacerlo con tu autorización. En Firefox de escritorio
   142 o superior, abre about:debugging#/runtime/this-firefox y carga el
   manifest.json como complemento temporal. Se pierde al reiniciar Firefox.
4. En ambos equipos abre https://daleplay-ny15.onrender.com/ o el mismo
   contenido. Espera a que cargue el reproductor. Pulsa «Conectar pestaña»
   en el panel. Si está incrustado, concede acceso solo al sitio necesario.
5. Elige Internet en la app, crea la sala y comparte el código por privado.
   Si hay una dirección pública, revísala antes de copiar el enlace.
   El invitado conecta su pestaña, pega el código o enlace y pulsa «Unirme».
   Con un enlace corto también puede consultar el destino desde el panel.
6. Prueba reproducir, pausar y saltar. «Solo controla el anfitrión» reserva el control
   al anfitrión. Si el navegador bloquea el inicio, reproduce manualmente.
   Para recuperar la última sala del anfitrión, vuelve a elegir el mismo
   contenido y servidor antes de 24 horas y pulsa «Recuperar mi sala».
   La recuperación depende de conservar los datos locales de la app.
7. Para archivos locales basta con abrir una copia del mismo archivo en
   cada app. El modo local usa un servidor del mismo equipo en el puerto 3190.

Diagnóstico opcional

En cada equipo que participe en la prueba, quien quiera colaborar puede
activar «Diagnóstico» y «Enviar errores automáticamente». La aplicación
reintenta los envíos pendientes y permite desactivarlos desde ese panel.
No hace falta enviar archivos. Consulta PRIVACIDAD.txt.

Cambio de episodio

Mantén la misma pestaña conectada. Si el sitio cambia al siguiente video
o alguien con permiso elige otro, los demás siguen la dirección pública
del video en el mismo sitio. Si al finalizar el sitio no avanza y hay un
enlace público inequívoco al siguiente episodio, la app del anfitrión lo
abre e intenta reproducirlo. El navegador puede bloquear la reproducción.
El anfitrión puede reservarse los cambios con «Solo controla el anfitrión».
«Permitir todos los sitios y conectar» concede acceso una vez para los
reproductores incrustados. Es opcional y revocable desde el navegador.
También puedes limitarlo a sitios concretos en el panel.
La sala se conserva mientras vuelve a aparecer un reproductor compatible.
Si el sitio no ofrece una dirección pública única, abre el mismo episodio
manualmente en cada equipo. No se copian URLs privadas de reproducción.
Cambiar el dominio, subdominio, protocolo o puerto de la página principal
desconecta esa pestaña. Para otro sitio crea una nueva sala.
Esta función requiere la versión del servidor incluida en estas fuentes.

La instalación desde carpeta y las tiendas son canales distintos. No se
garantiza compatibilidad con todos los servicios, anuncios, marcos o
navegadores. Linux y macOS requieren validación. Sin soporte móvil o Safari.
Para actualizar, cierra la app anterior y vuelve a vincular el navegador.
Si cargaste la extensión desde carpeta, quita la anterior antes de cargar
la nueva. Para retirar el conector, elimínalo del navegador y cierra la app.
La copia local en %LOCALAPPDATA%\DalePlay\Connector y sus registros nativos
son independientes de la descarga. Consulta DISTRIBUCION.txt para retirarlos.

Privacidad en PRIVACIDAD.txt. Instrucciones de compilación en DISTRIBUCION.txt.
