# OpenLoad para Linux 0.5

Aplicación de escritorio independiente, con licencia MIT. Permite editar una grilla de datos y comandos, previsualizar pasos y enviarlos con xdotool a una ventana X11 elegida manualmente. No abre conexiones de red.

## Instalación por usuario

En Debian o Ubuntu con GTK 3 y GJS, ejecutá desde el directorio del proyecto

```sh
sudo apt install gjs gir1.2-gtk-3.0 xdotool
./install.sh
~/.local/bin/openload
```

También podés iniciar el archivo directamente con `gjs OpenLoad.js`. El instalador agrega OpenLoad al menú y hace copia de la versión instalada antes de actualizarla.

## Abrir y revisar una plantilla

- Con **Abrir CSV / archivo** elegí un .dld de texto UTF-8, un proyecto .ol.json, un CSV o un TSV. También podés pegar con Ctrl+V desde Calc.
- Arrastrá sobre las celdas o usá Shift+clic para marcar un rango y Ctrl+clic para sumar o quitar elementos. También podés usar Shift o Ctrl sobre las letras de columna o números de fila. Supr vacía sin mover los datos. **Borrar selección** vacía celdas o elimina filas o columnas completas y desplaza las restantes. Esc cancela la selección.
- Editá directamente en cada celda. Hacé clic derecho en un número o letra para copiar, pegar desde el inicio, insertar o eliminar una fila o columna. Pegá con Ctrl+V. Para revertir una eliminación usá **Deshacer bloque**.
- Para revisar un .dld sin pantalla, sin enviar teclas y sin mostrar los valores de las celdas, usá `gjs OpenLoad.js --inspect "plantilla.dld"`.
- La importación conserva las filas y los espacios vacíos del bloque de datos principal. Lee la tabla de teclas del grupo activo, la opción AutoTab y los tiempos de celda y pulsación como valores iniciales. Una combinación faltante queda bloqueada en la vista previa y detiene la preparación del rango completo antes del envío. No se toman teclas de otro grupo.
- Al abrir, solo se selecciona la primera fila. Ajustá **Desde** y **Hasta** y revisá **Vista previa**. Los clics usan posiciones absolutas de pantalla y se habilitan por envío. Las filas no reciben Enter automáticamente.
- **Guardar** crea una copia en formato .ol.json. Los datos y comandos quedan en texto plano. La exportación TSV solo conserva las celdas. No hay escritura en formato .dld.
- El lector admite el formato observado de Classic con secciones y columnas separadas por tabuladores. No hay soporte para DLD binarios, scripts, Oracle Forms Playback, automatización del navegador, formato visual o esperas condicionales. No se recupera la ventana original. Si hay acciones en grillas auxiliares, el envío se bloquea.
- **Solo datos** interpreta todas las celdas como texto y tabula entre columnas en una grilla común. Para una plantilla .dld usá el modo de macros.
- Con **Grabar** podés componer una fila en un campo local. No se registran teclas de otras ventanas.

## Ejemplo ficticio

| A | B | C | D | E |
|---|---|---|---|---|
| 000123 | TAB | Ushuaia | TAB | 3 |

Entre los comandos habituales se encuentran `TAB`, `ENT`, `*DN`, `*SL 3`, `*SL(0.5)`, `\{F4}`, `\^A` y `PROMPT(¿Continuar?)`. Para escribir un comando como dato, anteponé un apóstrofo. Los clics son `*ML(x,y)`, `*MR(x,y)` y `*DL(x,y)`. Consultá **Ayuda** para otros atajos.

## Pruebas

Ejecutá `gjs OpenLoad.js --test` para las pruebas sin pantalla. **Autoprueba** abre un formulario nuevo y comprueba tres valores ficticios y dos tabuladores. Requiere una sesión X11. No selecciones una ventana real mientras corre. Para verificar en un escritorio virtual aislado, con Xvfb, xauth, dbus-run-session y Openbox instalados, ejecutá `bash tests/smoke-x11.sh`.

El envío real requiere confirmación. Comprobá el formulario, los atajos y las coordenadas en un entorno de prueba. El control de foco comprueba ventanas, no identifica el campo de destino ni verifica la respuesta del sistema externo. Detener no revierte acciones realizadas.
