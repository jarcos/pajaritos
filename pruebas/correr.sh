#!/bin/sh
# Corre la suite entera: Python (unittest y coverage.py) y JS (node --test).
# Sin dependencias de producción, sin package.json, sin node_modules.
#
# Uso:  pruebas/correr.sh
set -e

raiz=$(cd "$(dirname "$0")/.." && pwd)
cd "$raiz"

echo "-- Python -----------------------------------------------"
python=python3
if [ -x pruebas/.venv/bin/python ]; then
  python=pruebas/.venv/bin/python
fi
# Dos ejecuciones simultáneas de la suite no deben mezclar sus mediciones.
directorio_cobertura=$(mktemp -d)
trap 'rm -rf "$directorio_cobertura"' EXIT
export COVERAGE_FILE="$directorio_cobertura/.coverage"
"$python" -m coverage run -m unittest discover -s pruebas/python -t . -v

echo
echo "-- Cobertura de Python ----------------------------------"
# Medición inicial (líneas y ramas): 18,25%. El suelo sólo puede subir.
"$python" -m coverage report --fail-under=17.25

echo
echo "-- JavaScript -------------------------------------------"
# `node --test pruebas/js/` NO vale: node 22 intenta resolver el directorio
# como modulo y muere con MODULE_NOT_FOUND. Estuvo escrito asi desde el primer
# dia y nunca se noto, porque no habia ni un solo .test.js que lo ejecutara.
# Un runner que nunca ha corrido nada tampoco esta probado.
# Qué ficheros de app/ se miden y cuáles no (app.js es DOM y sw.js sólo corre en
# un Service Worker). Todo app/*.js tiene que estar en una de las dos listas:
# Node no informa de lo que ningún test carga, así que un fichero nuevo se
# quedaría fuera de la medida sin que nadie lo viera.
COBERTURA_JS_MEDIDOS="app/logica.js"
COBERTURA_JS_SIN_MEDIR="app/app.js app/sw.js"
# Un punto por debajo de lo medido el 22-12-2026 (97,98 líneas, 85,00 ramas,
# 95,45 funciones). El suelo sólo puede subir.
COBERTURA_JS_LINEAS=96.98
COBERTURA_JS_RAMAS=84.00
COBERTURA_JS_FUNCIONES=94.45

ficheros=""
if [ -d pruebas/js ]; then
  ficheros=$(find pruebas/js -name '*.test.js' | sort)
fi

# La condición es que exista app/, no que haya tests: borrarlos todos no puede
# ser la forma de saltarse el suelo.
if [ -d app ]; then
  for f in app/*.js; do
    [ -e "$f" ] || continue
    case " $COBERTURA_JS_MEDIDOS $COBERTURA_JS_SIN_MEDIR " in
      *" $f "*) ;;
      *) echo "cobertura de JS: $f no esta clasificado como medido ni sin medir"; exit 1 ;;
    esac
  done

  incluir=""
  for f in $COBERTURA_JS_MEDIDOS; do
    incluir="$incluir --test-coverage-include=$f"
  done

  informe="$directorio_cobertura/js.tap"
  estado=0
  if [ -n "$ficheros" ]; then
    # shellcheck disable=SC2086
    # --test-reporter=tap NO es cosmetico: sin el, node elige formato segun
    # version y segun si stdout es un TTY, y cualquier cosa que lea esta salida
    # (los checks de FEATURES.json, por ejemplo) da un resultado distinto segun
    # la maquina. Paso el 31-08-2026: verde en la VM, rojo en el Mac.
    node --test --test-reporter=tap --experimental-test-coverage $incluir \
      --test-coverage-lines=$COBERTURA_JS_LINEAS \
      --test-coverage-branches=$COBERTURA_JS_RAMAS \
      --test-coverage-functions=$COBERTURA_JS_FUNCIONES \
      $ficheros > "$informe" || estado=$?
    cat "$informe"
  else
    : > "$informe"
  fi
  [ "$estado" -eq 0 ] || exit "$estado"

  for f in $COBERTURA_JS_MEDIDOS; do
    grep -qE "^# +$(basename "$f" | sed 's/\./\\./g') +\|" "$informe" \
      || { echo "cobertura de JS: $f no aparece en la cobertura (ningun test lo carga)"; exit 1; }
  done
  echo
  echo "suelo de JS: $COBERTURA_JS_LINEAS % Lines, $COBERTURA_JS_RAMAS % Branches, $COBERTURA_JS_FUNCIONES % Funcs ($COBERTURA_JS_MEDIDOS)"
fi

echo
echo "suite en verde"
