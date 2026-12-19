#!/bin/sh
# Instalación local, sin privilegios y sin iniciar la aplicación.
set -eu
cd "$(dirname "$0")"
gjs OpenLoad.js --test
dir="$HOME/.local/share/openload-linux"
bin="$HOME/.local/bin"
apps="$HOME/.local/share/applications"
install -d "$dir" "$bin" "$apps"
backup="$dir/backup-$(date +%Y%m%d-%H%M%S)-$$"
for f in "$dir/OpenLoad.js" "$dir/README.md" "$dir/LICENSE" "$bin/openload" "$apps/openload.desktop"
do
    if test -e "$f" || test -L "$f"
    then
        mkdir -p "$backup"
        cp -a -- "$f" "$backup/"
    fi
done
install -m 644 OpenLoad.js README.md LICENSE "$dir"
work=$(mktemp -d)
trap 'rm -f -- "$work/openload" "$work/openload.desktop"; rmdir "$work"' EXIT
cat > "$work/openload" <<'LAUNCH'
#!/bin/sh
umask 077
exec gjs "$HOME/.local/share/openload-linux/OpenLoad.js" "$@"
LAUNCH
cat > "$work/openload.desktop" <<DESKTOP
[Desktop Entry]
Name=OpenLoad
Comment=Planilla de carga de datos y macros de teclado para X11
Type=Application
Terminal=false
Exec="$bin/openload" %f
Icon=x-office-spreadsheet
Categories=Office;Spreadsheet;
Keywords=DataLoad;DLD;Macros;
DESKTOP
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$work/openload.desktop"; fi
install -m 755 "$work/openload" "$bin/openload"
install -m 644 "$work/openload.desktop" "$apps/openload.desktop"
printf 'OpenLoad instalado en %s\n' "$bin/openload"
