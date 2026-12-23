"""Exercise real MCP stdio, Rojo and Luau with a temporary project."""

import asyncio
import os
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client


async def exercise(work):
    params = StdioServerParameters(
        command=sys.executable,
        args=[str(Path(__file__).with_name("builder.py").resolve())],
        env={
            "STUDIO_PROJECT": str(work),
            "PYTHONPATH": os.environ.get("PYTHONPATH", ""),
            "PATH": os.environ["PATH"],
        },
    )
    async with stdio_client(params) as streams, ClientSession(*streams) as client:
        await client.initialize()
        names = {t.name for t in (await client.list_tools()).tools}

        async def call(tool, fail=False, **args):
            names.discard(tool)
            result = await client.call_tool(tool, args)
            assert result.isError == fail, (tool, result.content)
            return result.structuredContent

        await call("create_map", name="Dawn")
        await call("create_map", True, name="Replacement")
        await call("add_spawn", name="West", position=[-24, 1, 0])
        await call(
            "build_model",
            name="Tower",
            parts=[
                {
                    "name": "Pillar",
                    "position": [12, 8, 0],
                    "size": [6, 16, 6],
                    "material": "Neon",
                    "transparency": 0.2,
                }
            ],
        )
        await call("set_lighting", clock_time=18.5, brightness=2.5, global_shadows=True)
        await call("add_remote", name="Collect", kind="RemoteEvent", folder="Remotes")
        await call("create_ui", name="HUD", title="Dawn", subtitle="Solar power")
        await call(
            "create_script", True, name="Broken", source="local =", kind="server"
        )
        for kind in ["client", "server", "module"]:
            await call("create_script", name=kind, source="return 37", kind=kind)
        assert (await call("read_script", path="ServerScriptService.server"))["result"] == "return 37"
        await call("update_script", path="ServerScriptService.server", source="return 42")
        assert (await call("read_script", path="ServerScriptService.server"))["result"] == "return 42"
        await call("update_script", path="ServerScriptService.server", source="return 37")
        await call("set_properties", path="Workspace.Tower.Pillar", properties={"Transparency": 0.1})
        await call("add_remote", name="TempRemote", kind="RemoteEvent", folder="Remotes")
        await call("delete_instance", path="ReplicatedStorage.Remotes.TempRemote")
        await call("delete_instance", True, path="Workspace")
        await call("inspect_project")
        assert (await call("test_game"))["compiled"] == 3
        export = await call("export_place")
        assert Path(export["file"]).read_bytes().startswith(b"<roblox!")
        await call("publish_game", True, sha256=export["sha256"])
        assert not names
        xml = work.parent / "verify.rbxlx"
        await asyncio.to_thread(
            subprocess.run, ["rojo", "build", "-o", str(xml)], cwd=work, check=True
        )
        tree = ET.parse(xml)
        assert len(tree.findall(".//Item[@class='TextLabel']")) == 2
        assert len(tree.findall(".//Item[@class='SpawnLocation']")) == 2
        assert len(tree.findall(".//Item[@class='RemoteEvent']")) == 1
        assert (
            len(
                [
                    e
                    for e in tree.iter()
                    if e.get("name") == "Source" and e.text == "return 37"
                ]
            )
            == 3
        )
        print("MCP integration passed, including publish refusal without configuration")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        asyncio.run(exercise(Path(temp) / "demo"))
