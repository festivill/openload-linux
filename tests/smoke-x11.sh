#!/usr/bin/env bash
# Ubuntu: gjs GTK3, xdotool, Xvfb, xauth, openbox y dbus-run-session.
# Invocar: bash tests/smoke-x11.sh ./OpenLoad.js
set -euo pipefail
umask 077
file=${1:-OpenLoad.js}
[[ -r "$file" ]] || { echo "No se puede leer $file" >&2; exit 2; }
work=$(mktemp -d /tmp/openload-smoke.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
cp -- "$file" "$work/OpenLoad.js"
cd "$work"
mkdir home runtime
cat > harness.js <<'GJS'
'use strict';
// Maneja solo los botones y diálogos de la aplicación de demostración.
(function() {
  imports.gi.versions.Gtk='3.0';
  imports.gi.versions.Gdk='3.0';
  const {Gtk,GLib}=imports.gi;
  const die=msg=>{printerr('FALLÓ: '+msg);imports.system.exit(1);};
  function walk(w,pred){
    if(pred(w)) return w;
    if(w instanceof Gtk.Container){
      for(const ch of w.get_children()){
        const match=walk(ch,pred);
        if(match)return match;
      }
    }
    return null;
  }
  function later(ms,fn){
    GLib.timeout_add(GLib.PRIORITY_DEFAULT,ms,()=>{
      try {fn();} catch(e){die(e.message+'\n'+e.stack);}
      return GLib.SOURCE_REMOVE;
    });
  }
  function top(test){
    return Gtk.Window.list_toplevels().find(w=>w.get_visible() && test(w));
  }
  function action(win,name){
    const b=walk(win,w=>w instanceof Gtk.Button&&w.get_label()===name);
    if(!b)die('Falta botón '+name);
    b.clicked();
  }
  function dialogText(d) {
    const label=walk(d,w=>w instanceof Gtk.Label && w.get_label().length>0);
    return d.text || (label?label.get_label():'');
  }
  later(1000,()=>{
    const main=top(w=>(w.get_title()||'').includes('Planilla de macros'));
    if(!main)die('No se encontró la ventana de OpenLoad');
    action(main,'Ejemplo');
    later(300,()=>{
      const view=top(w=>w instanceof Gtk.Dialog && (w.get_title()||'').startsWith('Vista previa'));
      if(!view)die('No se abrió Vista previa');
      const area=walk(view,w=>w instanceof Gtk.TextView);
      if(!area)die('No se encontró la vista de texto');
      const buf=area.get_buffer(), body=buf.get_text(buf.get_start_iter(),buf.get_end_iter(),false);
      if(!body.includes('000123')||!body.includes('Ushuaia')||(body.match(/Tecla Tab/g)||[]).length!==2)
        die('Vista previa de la fila ficticia incorrecta');
      print('OK · grilla y vista previa');
      view.response(Gtk.ResponseType.CLOSE);
    });
    action(main,'Vista previa');
    later(350,()=>{
      later(250,()=>{
        const confirm=top(w=>w instanceof Gtk.MessageDialog);
        if(!confirm||!dialogText(confirm).includes('Se abrirá un formulario de prueba local'))
          die('No se recibió la confirmación de Autoprueba: '+(confirm?dialogText(confirm):''));
        confirm.response(Gtk.ResponseType.OK);
      });
      action(main,'Autoprueba');
      function inspect() {
        const result=top(w=>w instanceof Gtk.MessageDialog);
        const err=walk(main,w=>w instanceof Gtk.Label && w.get_label().includes('Autoprueba interrumpida'));
        if(err)die(err.get_label());
        if(!result){later(200,inspect);return;}
        if(!dialogText(result).includes('Prueba local correcta'))die(dialogText(result));
        const sample=top(w=>(w.get_title()||'').includes('Formulario de prueba'));
        if(!sample)die('No se encontró el formulario local');
        const values=[];
        walk(sample,w=>{if(w instanceof Gtk.Entry)values.push(w.get_text());return false;});
        if(values.join('|')!=='000123|Ushuaia|3')die('Los valores leídos no coinciden');
        result.response(Gtk.ResponseType.CLOSE);
        later(100,()=>{
          print('OK · GTK, X11 y dos tabuladores. Tres campos comprobados en un formulario local.');
          main.destroy();
        });
      }
      later(200,inspect);
    });
  });
  later(20000,()=>die('Timeout GTK'));
})();
GJS
cat OpenLoad.js >> harness.js
env -i HOME="$work/home" PATH=/usr/bin:/bin LANG=C.UTF-8 XDG_RUNTIME_DIR="$work/runtime" \
  TMPDIR="$work/home" XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 NO_AT_BRIDGE=1 \
  timeout 40s xvfb-run -a -e "$work/xvfb.log" -s '-screen 0 1600x1000x24 -nolisten tcp' \
  dbus-run-session -- bash -euc '
    cd "$HOME/.."
    [[ $DISPLAY == :* && $XAUTHORITY == "$HOME/"* ]] || exit 3
    openbox > openbox.log 2>&1 &
    wm=$!
    trap "kill $wm 2>/dev/null || true" EXIT
    sleep 0.7
    kill -0 "$wm" || { cat openbox.log;exit 1; }
    gjs harness.js > app.log 2>&1 || { cat app.log;exit 1; }
    cat app.log
    grep -q "^OK · GTK, X11" app.log
  ' || { head -n 10 "$work/xvfb.log" >&2; exit 1; }
