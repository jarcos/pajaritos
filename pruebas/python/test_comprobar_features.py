# -*- coding: utf-8 -*-
"""
Tests de `pruebas/comprobar-features.sh`.

Fallo real del 28-08-2026: p2 y p3 estuvieron rojas desde que se escribieron
porque su check invocaba `node --test pruebas/js/`, que moría con
MODULE_NOT_FOUND. El tablero decía «pendiente, check en rojo, como debe estar»:
miraba que el check fallara, no por qué fallaba.

La otra mitad importa igual: un pendiente se pone rojo legítimamente porque
falta un fichero, un script o un módulo que la tarea tiene que crear. Eso no
puede confundirse con un check que no puede pasar nunca.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]

# El check de p2 tal como estuvo escrito (guardado en `check_anterior_roto`).
CHECK_DE_P2 = (
    "node --test pruebas/js/ 2>&1 | grep -qE '^# fail 0' && "
    "node --test pruebas/js/ 2>&1 | grep -qE 'diaMarea|proximaMarea'"
)


class Tablero(unittest.TestCase):
    # None: el `sh` del sistema. La subclase de abajo repite todo con dash, que
    # es el `sh` del runner de CI y traza de otra manera que bash.
    shell: str | None = None

    def setUp(self):
        temporal = tempfile.TemporaryDirectory()
        self.addCleanup(temporal.cleanup)
        self.raiz = Path(temporal.name)
        (self.raiz / "pruebas" / "js").mkdir(parents=True)
        shutil.copy(RAIZ / "pruebas" / "comprobar-features.sh", self.raiz / "pruebas")
        (self.raiz / "pruebas" / "js" / "x.test.js").write_text(
            "require('node:test').test('diaMarea', () => {});\n", encoding="utf-8"
        )
        self.entorno = dict(os.environ)
        if self.shell:
            binarios = self.raiz / "binarios"
            binarios.mkdir()
            (binarios / "sh").symlink_to(self.shell)
            self.entorno["PATH"] = f"{binarios}{os.pathsep}{self.entorno['PATH']}"

    def comprobar(self, check: str, hecha: bool = False):
        tarea = {"id": "t1", "titulo": "tarea de prueba", "check": check, "hecha": hecha}
        (self.raiz / "FEATURES.json").write_text(
            json.dumps({"tareas": [tarea]}), encoding="utf-8"
        )
        return subprocess.run(
            ["sh", "pruebas/comprobar-features.sh"],
            cwd=self.raiz,
            env=self.entorno,
            capture_output=True,
            text=True,
        )

    def assertEstructural(self, check: str, motivo: str):
        r = self.comprobar(check)
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn("ESTRUCTURAL t1", r.stdout)
        self.assertIn(motivo, r.stdout)

    def assertPendiente(self, check: str):
        r = self.comprobar(check)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("pendiente t1", r.stdout)

    # --- no pueden pasar nunca ------------------------------------------

    def test_el_check_que_tuvo_p2(self):
        self.assertEstructural(CHECK_DE_P2, "MODULE_NOT_FOUND")

    def test_node_sobre_un_directorio_sin_tuberia(self):
        self.assertEstructural("node --test pruebas/js/", "MODULE_NOT_FOUND")

    def test_una_orden_que_no_existe(self):
        self.assertEstructural("ordeninventada --version", "command not found: ordeninventada")

    def test_una_orden_que_no_existe_escondida_en_una_tuberia(self):
        self.assertEstructural(
            "ordeninventada 2>&1 | grep -q bien", "command not found: ordeninventada"
        )

    def test_una_orden_que_no_existe_dentro_de_una_sustitucion(self):
        self.assertEstructural(
            '[ "$(ordeninventada)" = 0 ]', "command not found: ordeninventada"
        )

    def test_un_check_que_no_parsea(self):
        self.assertEstructural("grep -q x 'sin cerrar", "sintaxis")

    # --- rojos porque el trabajo está por hacer -------------------------

    def test_falta_el_fichero_que_la_tarea_tiene_que_crear(self):
        self.assertPendiente("node --check app/logica.js")

    def test_falta_el_script_que_la_tarea_tiene_que_crear(self):
        self.assertPendiente("sh pruebas/nuevo.sh")
        self.assertPendiente("pruebas/nuevo.sh")

    def test_falta_el_modulo_de_python_que_la_tarea_tiene_que_crear(self):
        self.assertPendiente("python3 -m unittest pruebas.python.test_nuevo")

    def test_falta_el_modulo_de_js_que_la_tarea_tiene_que_crear(self):
        self.assertPendiente("node -e \"require('./app/nuevo.js')\" 2>&1 | grep -q bien")

    def test_una_funcion_definida_en_el_propio_check_no_es_una_orden_ausente(self):
        self.assertPendiente("comprobacion() { false; }; comprobacion")

    def test_palabras_del_shell_y_asignaciones(self):
        self.assertPendiente(
            'f=$(echo a); for x in $f; do case $x in a) ! true ;; esac; done'
        )

    # --- lo de siempre --------------------------------------------------

    def test_un_pendiente_en_verde_sigue_siendo_sospechoso(self):
        r = self.comprobar("true")
        self.assertEqual(r.returncode, 1)
        self.assertIn("SOSPECHOSO t1", r.stdout)

    def test_una_hecha_en_rojo_sigue_siendo_una_regresion(self):
        r = self.comprobar("false", hecha=True)
        self.assertEqual(r.returncode, 1)
        self.assertIn("ROTO      t1", r.stdout)

    def test_el_diagnostico_no_cambia_el_veredicto_de_una_hecha(self):
        r = self.comprobar("node --test --test-reporter=tap pruebas/js/x.test.js", hecha=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)


@unittest.skipUnless(shutil.which("dash"), "sin dash")
class TableroConDash(Tablero):
    shell = shutil.which("dash")


if __name__ == "__main__":
    unittest.main()
