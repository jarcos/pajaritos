#!/bin/sh
# Verifica que FEATURES.json es honesto. Tres invariantes:
#
#   · Una tarea PENDIENTE cuyo `check` YA PASA es un check roto. O el trabajo
#     está hecho y nadie lo marcó, o el comando no comprueba nada. Las dos
#     cosas hay que saberlas.
#   · Una tarea HECHA cuyo `check` FALLA es una regresión, o una mentira.
#   · Una tarea PENDIENTE cuyo `check` está rojo por un fallo ESTRUCTURAL (no
#     parsea, invoca una orden que no existe, o le pide a node que ejecute un
#     directorio) no puede pasar nunca. p2 y p3 estuvieron así desde el primer
#     día, con un MODULE_NOT_FOUND, y el tablero decía que todo iba bien.
#
# Es la disciplina del mutante aplicada al backlog: si no has visto fallar el
# check, no sabes que comprueba algo. Sin esto, un bucle autónomo se pasa la
# noche marcando tareas contra comandos que devuelven 0 sin mirar nada.
#
# Uso:  sh pruebas/comprobar-features.sh
# Sale 0 si el fichero es honesto, 1 si no.
set -u

raiz=$(cd "$(dirname "$0")/.." && pwd)
cd "$raiz"
fallos=0

temporal=$(mktemp -d)
trap 'rm -rf "$temporal"' EXIT

# La salida de un check no basta para saber por qué falla: casi todos acaban en
# `2>&1 | grep -q`, que se come el error. Para verlo, `node` se sustituye por un
# envoltorio que apunta lo que escribe antes de dejarlo seguir su camino.
node_real=$(command -v node || true)
if [ -n "$node_real" ]; then
  mkdir "$temporal/bin"
  cat > "$temporal/bin/node" <<'SH'
#!/bin/sh
propio=$(mktemp -d "$DIAGNOSTICO/node.XXXXXX")
"$NODE_REAL" "$@" > "$propio/salida" 2> "$propio/errores"
estado=$?
cat "$propio/salida" "$propio/errores" >> "$DIAGNOSTICO/node.log"
cat "$propio/salida"
cat "$propio/errores" >&2
exit $estado
SH
  chmod +x "$temporal/bin/node"
fi

# Escribe por qué un check no puede pasar nunca; no escribe nada si su rojo es
# del que se quita haciendo el trabajo. Un fichero, script o módulo que aún no
# existe es esto último: crearlo suele ser la tarea.
motivo_estructural() {
  if ! error=$(sh -n -c "$1" 2>&1); then
    printf 'error de sintaxis: %s\n' "$error"
    return
  fi

  # Segunda ejecución, sólo para diagnosticar: el veredicto es el de la primera.
  : > "$temporal/node.log"
  (
    if [ -n "$node_real" ]; then
      PATH="$temporal/bin:$PATH"
      DIAGNOSTICO=$temporal
      NODE_REAL=$node_real
      export PATH DIAGNOSTICO NODE_REAL
    fi
    sh -c "PS4='+@traza@ '; set -x
$1"
  ) > "$temporal/traza" 2>&1

  # La traza dice qué órdenes se lanzaron aunque su «command not found» se haya
  # ido por una tubería.
  for orden in $(sed -n 's/^+[+]*@traza@ \([^ ]*\).*/\1/p' "$temporal/traza" | sort -u | tr -d "'\""); do
    case $orden in
      */* | *=* | *'$'*) continue ;;
    esac
    # Las funciones que define el propio check no existen fuera de él.
    case $1 in
      *"$orden()"* | *"$orden ()"*) continue ;;
    esac
    if ! command -v -- "$orden" >/dev/null 2>&1; then
      printf 'command not found: %s\n' "$orden"
      return
    fi
  done

  # MODULE_NOT_FOUND sobre algo que SÍ existe y es un directorio: no falta nada
  # por crear, es el check el que está mal escrito.
  cat "$temporal/traza" "$temporal/node.log" \
    | sed -n "s/.*Cannot find module '\([^']*\)'.*/\1/p" | sort -u \
    | while IFS= read -r modulo; do
        if [ -d "$modulo" ]; then
          printf 'MODULE_NOT_FOUND: node no puede ejecutar el directorio %s\n' "$modulo"
          break
        fi
      done
}

# Se lee con python3 (stdlib) para no meter dependencias por un parser de JSON.
n=$(python3 -c "import json;print(len(json.load(open('FEATURES.json'))['tareas']))")
i=0
while [ "$i" -lt "$n" ]; do
  id=$(python3 -c "import json;print(json.load(open('FEATURES.json'))['tareas'][$i]['id'])")
  hecha=$(python3 -c "import json;print(json.load(open('FEATURES.json'))['tareas'][$i]['hecha'])")
  titulo=$(python3 -c "import json;print(json.load(open('FEATURES.json'))['tareas'][$i]['titulo'])")
  check=$(python3 -c "import json;print(json.load(open('FEATURES.json'))['tareas'][$i]['check'])")

  if sh -c "$check" >/dev/null 2>&1; then pasa=si; else pasa=no; fi

  motivo=""
  if [ "$hecha" = "False" ] && [ "$pasa" = "no" ]; then
    motivo=$(motivo_estructural "$check")
  fi

  if [ "$hecha" = "True" ] && [ "$pasa" = "no" ]; then
    printf "  ROTO      %-4s hecha pero su check FALLA — regresion o mentira\n" "$id"
    printf "            %s\n" "$titulo"
    fallos=$((fallos + 1))
  elif [ "$hecha" = "False" ] && [ "$pasa" = "si" ]; then
    printf "  SOSPECHOSO %-3s pendiente pero su check YA PASA\n" "$id"
    printf "            %s\n" "$titulo"
    printf "            O el trabajo esta hecho y nadie lo marco, o el check no comprueba nada.\n"
    fallos=$((fallos + 1))
  elif [ -n "$motivo" ]; then
    printf "  ESTRUCTURAL %-2s pendiente y su check NO PUEDE pasar\n" "$id"
    printf "            %s\n" "$titulo"
    printf "            %s\n" "$motivo"
    fallos=$((fallos + 1))
  elif [ "$hecha" = "True" ]; then
    printf "  ok        %-4s hecha, check en verde\n" "$id"
  else
    printf "  pendiente %-4s check en rojo, como debe estar\n" "$id"
  fi
  i=$((i + 1))
done

echo
if [ "$fallos" -gt 0 ]; then
  echo "FEATURES.json NO es honesto: $fallos entrada(s) que no cuadran."
  exit 1
fi
echo "FEATURES.json es honesto: cada check dice la verdad sobre su tarea."
