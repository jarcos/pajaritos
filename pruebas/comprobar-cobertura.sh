#!/bin/sh
# Comprueba el runner con una suite verde y una regresión de cobertura.
set -eu

raiz=$(cd "$(dirname "$0")/.." && pwd)
escenario=$(mktemp -d)
trap 'rm -rf "$escenario"' EXIT
cd "$escenario"
mkdir -p herramientas services pruebas/python pruebas/js
cp "$raiz/.coveragerc" .
cp "$raiz/pruebas/correr.sh" pruebas/
if [ -d "$raiz/pruebas/.venv" ]; then
  ln -s "$raiz/pruebas/.venv" pruebas/.venv
fi
touch pruebas/python/__init__.py
cat > herramientas/ejemplo.py <<'PY'
import sys

if sys.argv[1] == "si":
    print("si")
else:
    print("no")
PY
cat > pruebas/python/test_ejemplo.py <<'PY'
import subprocess
import sys
import unittest

class Ejemplo(unittest.TestCase):
    def test_ambas_ramas(self):
        for valor in ("si", "no"):
            salida = subprocess.check_output(
                [sys.executable, "herramientas/ejemplo.py", valor], text=True)
            self.assertEqual(salida.strip(), valor)
PY

sh pruebas/correr.sh > salida 2>&1 || { cat salida; exit 1; }
grep -E 'herramientas/ejemplo.py .*100\.00%' salida

# Un fichero nuevo que ningún test ejecuta debe contar en el total.
awk 'BEGIN { for (i=0; i<100; i++) print "x = " i }' > services/sin_pruebas.py
estado=0
sh pruebas/correr.sh > salida 2>&1 || estado=$?
grep -E 'services/sin_pruebas.py .*0\.00%' salida
grep -i 'coverage failure' salida
[ "$estado" -eq 2 ]
echo "Suelo de cobertura de Python comprobado"

# --- JavaScript -----------------------------------------------------------
rm services/sin_pruebas.py
mkdir app
cat > app/logica.js <<'JS'
module.exports = x => x + 1;
JS
# app.js está declarado sin medir: su presencia no debe molestar.
echo 'document.title = "x";' > app/app.js
cat > pruebas/js/logica.test.js <<'JS'
const { test } = require('node:test');
const assert = require('node:assert');
const f = require('../../app/logica.js');
test('suma', () => assert.strictEqual(f(1), 2));
JS

# Corre la suite y exige que salga en rojo diciendo por qué.
en_rojo() {
  if sh pruebas/correr.sh > salida 2>&1; then
    cat salida; echo "debia salir en rojo: $1"; exit 1
  fi
  grep -q "$1" salida || { cat salida; echo "rojo por otro motivo, no: $1"; exit 1; }
}

sh pruebas/correr.sh > salida 2>&1 || { cat salida; exit 1; }
grep -E 'logica\.js +\| +100\.00' salida

cp app/logica.js logica.original
awk 'BEGIN { print "function nadie() {"; for (i=0; i<100; i++) print "  var x" i " = " i ";"; print "}" }' >> app/logica.js
en_rojo 'line coverage does not meet threshold'
cp logica.original app/logica.js

# Un fichero nuevo en app/ no puede quedarse fuera de la medida sin decirlo.
echo 'module.exports = 1;' > app/nuevo.js
en_rojo 'app/nuevo.js no esta clasificado'
rm app/nuevo.js

# Si ningún test carga logica.js, Node informa un 100 % sobre nada.
cat > pruebas/js/logica.test.js <<'JS'
require('node:test').test('nada', () => {});
JS
en_rojo 'app/logica.js no aparece en la cobertura'
rm pruebas/js/logica.test.js
en_rojo 'app/logica.js no aparece en la cobertura'
echo "Suelo de cobertura de JS comprobado"
