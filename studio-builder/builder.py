"""Independent local MCP server for trusted Rojo projects."""

import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from threading import RLock
from typing import Annotated, Literal

import httpx
from mcp.server.fastmcp import FastMCP
from pydantic import BaseModel, Field

mcp = FastMCP("Studio Builder")
root = Path(os.environ.get("STUDIO_PROJECT", "island")).resolve()
project = root / "default.project.json"
lock = RLock()


def run(*args):
    p = subprocess.run(
        args, check=False, cwd=root, capture_output=True, text=True, timeout=45
    )
    if p.returncode:
        raise ValueError((p.stderr or p.stdout)[-2000:])
    return p.stdout


def read():
    return json.loads(project.read_text(encoding="utf8"))


def name_of(value):
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,47}", value):
        raise ValueError("Use a letter followed by letters, digits or underscores")
    return value


def save(data):
    # Let Rojo validate each edit before replacing the working manifest.
    with tempfile.TemporaryDirectory(dir=root.parent) as folder:
        with tempfile.NamedTemporaryFile(
            dir=root, suffix=".project.json", delete=False
        ) as f:
            tmp = Path(f.name)
        try:
            tmp.write_text(
                json.dumps(data, indent=2, allow_nan=False) + "\n", encoding="utf8"
            )
            run("rojo", "build", tmp.name, "-o", str(Path(folder) / "check.rbxl"))
            tmp.replace(project)
        finally:
            tmp.unlink(missing_ok=True)


def node(kind, **props):
    return {"$className": kind, "$properties": props}


def add(path, name, value):
    with lock:
        data = read()
        parent = data["tree"]
        for service in path:
            parent = parent.setdefault(service, {"$className": service})
        name_of(name)
        if name in parent or "$path" in parent:
            raise ValueError("Choose an unused name under an inline parent")
        parent[name] = value
        save(data)
        return ".".join([*path, name])


class Block(BaseModel):
    position: tuple[float, float, float]
    size: tuple[float, float, float]
    rgb: tuple[int, int, int] = (57, 181, 144)

    def build(self, kind="Part"):
        if not all(0.05 <= x <= 2048 for x in self.size):
            raise ValueError("Invalid size")
        if not all(0 <= x <= 255 for x in self.rgb):
            raise ValueError("Invalid color")
        return node(
            kind,
            Anchored=True,
            Position=self.position,
            Size=self.size,
            Color=[x / 255 for x in self.rgb],
        )


@mcp.tool()
def create_map(name: str, width: int = 100) -> str:
    """Initialize an empty project with an island and spawn. Never replace a map."""
    with lock:
        root.mkdir(parents=True, exist_ok=True)
        if any(root.iterdir()) or not 20 <= width <= 2048:
            raise ValueError("Use an empty project directory and width 20–2048")
        workspace = {
            "$className": "Workspace",
            "Island": Block(position=(0, -2, 0), size=(width, 4, width)).build(),
            "Landing": Block(
                position=(0, 0.5, 0), size=(8, 1, 8), rgb=(255, 192, 50)
            ).build("SpawnLocation"),
        }
        save(
            {
                "name": name_of(name),
                "tree": {"$className": "DataModel", "Workspace": workspace},
            }
        )
        return str(project)


@mcp.tool()
def build_model(
    name: str, parts: Annotated[list[Block], Field(min_length=1, max_length=500)]
) -> str:
    """Build a named model from anchored blocks in world coordinates."""
    model = {"$className": "Model"}
    model.update({f"Block{i}": part.build() for i, part in enumerate(parts)})
    return add(["Workspace"], name, model)


@mcp.tool()
def add_spawn(name: str, position: tuple[float, float, float]) -> str:
    """Add a neutral player spawn at the given world position."""
    return add(
        ["Workspace"],
        name,
        Block(position=position, size=(8, 1, 8)).build("SpawnLocation"),
    )


@mcp.tool()
def create_script(
    name: str, source: str, kind: Literal["server", "client", "module"]
) -> str:
    """Compile and add original Luau source to the project without running it."""
    target, cls = {
        "server": (["ServerScriptService"], "Script"),
        "client": (["StarterPlayer", "StarterPlayerScripts"], "LocalScript"),
        "module": (["ReplicatedStorage"], "ModuleScript"),
    }[kind]
    with lock:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "script.luau"
            p.write_text(source, encoding="utf8")
            run("luau-compile", "--null", str(p))
        return add(target, name, node(cls, Source=source))


@mcp.tool()
def create_ui(name: str, title: str, subtitle: str) -> str:
    """Add a mobile HUD with a title and secondary line."""
    screen = node("ScreenGui", ResetOnSpawn=False)
    for i, (key, text) in enumerate([("Title", title), ("Detail", subtitle)]):
        screen[key] = node(
            "TextLabel",
            Text=text,
            TextScaled=True,
            BackgroundColor3=[0.08, 0.14, 0.23],
            TextColor3=[1, 0.85, 0.45],
            Position={"UDim2": [[0, 12], [0, 12 + i * 32]]},
            Size={"UDim2": [[0, 214], [0, 32]]},
        )
    return add(["StarterGui"], name, screen)


@mcp.tool()
def inspect_project() -> list[str]:
    """List manifest paths and classes without exposing script contents."""

    def walk(obj, path):
        yield path + "  " + obj.get("$className", obj.get("$path", ""))
        for k, v in obj.items():
            if not k.startswith("$") and isinstance(v, dict):
                yield from walk(v, path + "." + k)

    with lock:
        return list(walk(read()["tree"], "game"))


def build():
    with tempfile.TemporaryDirectory(dir=root.parent) as folder:
        path = Path(folder) / "place.rbxl"
        run("rojo", "build", project.name, "-o", str(path))
        return path.read_bytes()


@mcp.tool()
def test_game() -> dict[str, int | bool]:
    """Compile Luau and build the place. Does not simulate Roblox gameplay."""
    with lock:
        count = 0
        for p in root.rglob("*"):
            if p.suffix in {".lua", ".luau"} and p.is_file():
                run("luau-compile", "--null", str(p))
                count += 1

        def check(obj):
            nonlocal count
            if not isinstance(obj, dict):
                return
            if "Source" in obj.get("$properties", {}):
                with tempfile.TemporaryDirectory() as folder:
                    p = Path(folder) / "check.luau"
                    p.write_text(obj["$properties"]["Source"], encoding="utf8")
                    run("luau-compile", "--null", str(p))
                    count += 1
            for k, v in obj.items():
                if not k.startswith("$"):
                    check(v)

        check(read()["tree"])
        return {"compiled": count, "place_bytes": len(build()), "playtested": False}


@mcp.tool()
def export_place() -> dict[str, str | int]:
    """Build the current project to a content-addressed binary place file."""
    with lock:
        data = build()
        digest = hashlib.sha256(data).hexdigest()
        output = root.parent / (root.name + "-" + digest + ".rbxl")
        if not output.exists():
            with output.open("xb") as f:
                f.write(data)
        if output.read_bytes() != data:
            raise ValueError("Export mismatch")
        return {"file": str(output), "sha256": digest, "bytes": len(data)}


@mcp.tool()
def publish_game(
    sha256: str, version_type: Literal["Saved", "Published"] = "Saved"
) -> dict:
    """Upload an operator-approved export to a preconfigured Roblox Open Cloud place."""
    universe = os.getenv("ROBLOX_UNIVERSE_ID", "")
    place = os.getenv("ROBLOX_PLACE_ID", "")
    if not all(re.fullmatch(r"[1-9][0-9]*", v) for v in (universe, place)):
        raise ValueError("Configure an owned universe and place first")
    if (
        not re.fullmatch("[a-f0-9]{64}", sha256)
        or os.getenv("STUDIO_APPROVAL") != version_type + "-" + sha256
    ):
        raise ValueError(
            "Operator approval required for this artifact and version type"
        )
    data = (root.parent / (root.name + "-" + sha256 + ".rbxl")).read_bytes()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError("Export changed")
    url = f"https://apis.roblox.com/universes/v1/{universe}/places/{place}/versions"
    response = httpx.post(
        url,
        params={"versionType": version_type},
        content=data,
        timeout=60,
        headers={
            "x-api-key": os.environ["ROBLOX_API_KEY"],
            "Content-Type": "application/octet-stream",
        },
    )
    response.raise_for_status()
    return response.json()


if __name__ == "__main__":
    mcp.run()
