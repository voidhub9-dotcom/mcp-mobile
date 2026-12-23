"""Offline unit tests for studio-builder/builder.py (mocks rojo & luau-compile)."""

import importlib.util
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock


def load_builder_module(project_dir: Path):
    """Import builder.py, providing lightweight stubs only when optional deps are absent."""
    injected = []

    if "httpx" not in sys.modules:
        try:
            import httpx  # noqa: F401
        except ModuleNotFoundError:
            sys.modules["httpx"] = types.ModuleType("httpx")
            injected.append("httpx")

    if "mcp.server.fastmcp" not in sys.modules:
        try:
            import mcp.server.fastmcp  # noqa: F401
        except ModuleNotFoundError:
            mcp_mod = types.ModuleType("mcp")
            server_mod = types.ModuleType("mcp.server")
            fastmcp_mod = types.ModuleType("mcp.server.fastmcp")

            class _FakeFastMCP:
                def __init__(self, name):
                    self.name = name
                    self.tools = {}

                def tool(self):
                    def dec(fn):
                        self.tools[fn.__name__] = fn
                        return fn

                    return dec

                def run(self):
                    pass

            fastmcp_mod.FastMCP = _FakeFastMCP
            sys.modules["mcp"] = mcp_mod
            sys.modules["mcp.server"] = server_mod
            sys.modules["mcp.server.fastmcp"] = fastmcp_mod
            injected.extend(["mcp", "mcp.server", "mcp.server.fastmcp"])

    if "pydantic" not in sys.modules:
        try:
            import pydantic  # noqa: F401
        except ModuleNotFoundError:
            pyd = types.ModuleType("pydantic")

            class _BaseModel:
                def __init__(self, **kwargs):
                    for cls in reversed(type(self).__mro__):
                        for key, val in cls.__dict__.items():
                            if not key.startswith("_") and not callable(val):
                                setattr(self, key, val)
                    for key, val in kwargs.items():
                        setattr(self, key, val)

            pyd.BaseModel = _BaseModel
            pyd.Field = lambda **kwargs: kwargs
            sys.modules["pydantic"] = pyd
            injected.append("pydantic")

    spec = importlib.util.spec_from_file_location(
        "studio_builder_under_test",
        Path(__file__).with_name("builder.py").resolve(),
    )
    mod = importlib.util.module_from_spec(spec)
    with mock.patch.dict("os.environ", {"STUDIO_PROJECT": str(project_dir)}):
        spec.loader.exec_module(mod)
    return mod, injected


class StudioBuilderTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.project_dir = Path(self.tmp.name) / "demo"
        self.builder, self.injected = load_builder_module(self.project_dir)

        def fake_run(*args):
            if args[0] == "rojo" and args[1] == "build":
                out_idx = args.index("-o") + 1
                Path(args[out_idx]).write_bytes(b"<roblox!FAKEBINARY>")
                return ""
            if args[0] == "luau-compile":
                src = Path(args[-1]).read_text(encoding="utf8")
                if "local =" in src:
                    raise ValueError("Syntax error near '='")
                return ""
            raise AssertionError(f"Unexpected command: {args}")

        self.patcher = mock.patch.object(self.builder, "run", side_effect=fake_run)
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()
        self.tmp.cleanup()

    def test_full_build_edit_delete_export_flow(self):
        manifest_path = Path(self.builder.create_map("Dawn", 120))
        self.assertTrue(manifest_path.exists())
        with self.assertRaises(ValueError):
            self.builder.create_map("Again", 120)

        self.assertEqual(self.builder.add_spawn("West", (-24, 1, 0)), "Workspace.West")

        block = self.builder.Block(
            name="Pillar",
            position=(12, 8, 0),
            size=(6, 16, 6),
            rgb=(55, 145, 205),
            material="Neon",
            transparency=0.25,
            can_collide=False,
        )
        self.assertEqual(self.builder.build_model("Tower", [block]), "Workspace.Tower")

        lighting = self.builder.set_lighting(
            clock_time=19.5,
            brightness=2.0,
            ambient_rgb=(10, 20, 30),
            global_shadows=True,
        )
        self.assertEqual(lighting["ClockTime"], 19.5)
        self.assertEqual(lighting["GlobalShadows"], True)

        self.assertEqual(
            self.builder.add_remote("Collect", "RemoteEvent", folder="Net.Remotes"),
            "ReplicatedStorage.Net.Remotes.Collect",
        )
        self.assertEqual(
            self.builder.create_ui("HUD", "Dawn", "Ready"),
            "StarterGui.HUD",
        )

        with self.assertRaises(ValueError):
            self.builder.create_script("Broken", "local =", "server")

        self.assertEqual(
            self.builder.create_script("Main", "return 37", "server"),
            "ServerScriptService.Main",
        )
        self.assertEqual(self.builder.read_script("ServerScriptService.Main"), "return 37")
        self.assertEqual(self.builder.read_script("game.ServerScriptService.Main"), "return 37")

        self.builder.update_script("ServerScriptService.Main", "return 99")
        self.assertEqual(self.builder.read_script("ServerScriptService.Main"), "return 99")

        with self.assertRaises(ValueError):
            self.builder.update_script("ServerScriptService.Main", "local =")

        updated = self.builder.set_properties(
            "Workspace.Tower.Pillar", {"Transparency": 0.1}
        )
        self.assertEqual(updated["properties"]["Transparency"], 0.1)

        with self.assertRaises(ValueError):
            self.builder.set_properties("ServerScriptService.Main", {"Source": "x"})

        self.assertEqual(
            self.builder.delete_instance("ReplicatedStorage.Net.Remotes.Collect"),
            "ReplicatedStorage.Net.Remotes.Collect",
        )
        with self.assertRaises(ValueError):
            self.builder.delete_instance("Workspace")

        tree_lines = self.builder.inspect_project()
        self.assertIn("game.Workspace.Tower.Pillar  Part", tree_lines)
        self.assertIn("game.Lighting  Lighting", tree_lines)
        self.assertNotIn("game.ReplicatedStorage.Net.Remotes.Collect  RemoteEvent", tree_lines)

        check = self.builder.test_game()
        self.assertEqual(check["compiled"], 1)
        self.assertGreater(check["place_bytes"], 0)
        self.assertEqual(check["playtested"], False)

        exported = self.builder.export_place()
        self.assertTrue(Path(exported["file"]).exists())
        self.assertEqual(len(exported["sha256"]), 64)

        with self.assertRaises(ValueError):
            self.builder.publish_game(exported["sha256"])

        manifest = json.loads(manifest_path.read_text(encoding="utf8"))
        self.assertEqual(manifest["tree"]["Workspace"]["Tower"]["Pillar"]["$properties"]["Material"], "Neon")


if __name__ == "__main__":
    unittest.main()
