# Studio Builder

Independent stdio MCP server for creating your own Roblox Studio places from local Rojo projects. It requires no running game. It has its own process and tool list. It does not connect to Studio Lite or edit an active game session.

## Start

Use Python 3.12 with Rojo 7.7.1 and the official Luau CLI tools on PATH. Run from this directory.

```sh
python -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python test_builder.py
```

In your MCP host, register the following server with absolute paths specific to your machine. Ensure the host can find rojo and luau-compile. On Windows use the virtual environment's Scripts/python.exe.

```json
{
  "mcpServers": {
    "studio-builder": {
      "command": "/projects/mcp-mobile/studio-builder/.venv/bin/python",
      "args": ["/projects/mcp-mobile/studio-builder/builder.py"],
      "env": {"STUDIO_PROJECT": "/projects/dawn"}
    }
  }
}
```

Use a new directory or a backed-up copy of a trusted Rojo project. Rojo resolves project file references with your account's access. Use one server per project. Without STUDIO_PROJECT the server uses island under the working directory.

## Build a place

1. Call **create_map** with name Dawn and width 100. Skip this for an existing default.project.json. **inspect_project** lists the manifest hierarchy.
2. Call **build_model** with the following arguments. Positions are absolute studs. Parts support optional `name`, `material`, `transparency`, `can_collide`, and `anchored`.
   ```json
   {"name":"Tower","parts":[{"name":"Pillar","position":[12,8,0],"size":[6,16,6],"rgb":[55,145,205],"material":"Neon"}]}
   ```
3. **add_spawn** takes a name and position. **set_lighting** configures `ClockTime`, `Brightness`, ambient colors, fog, and shadows. **add_remote** creates a `RemoteEvent`, `RemoteFunction`, `BindableEvent`, `BindableFunction`, or `Folder` under `ReplicatedStorage` (with optional dot-separated `folder`). **create_ui** takes a name, title and subtitle.
4. **create_script** takes a name, Luau source and kind (server, client or module). Modules go into ReplicatedStorage. Use **read_script** and **update_script** to inspect and iterate on existing inline scripts (every update compiles with `luau-compile` first). Use **set_properties** to edit properties on existing inline instances and **delete_instance** to remove non-service instances. Every edit builds with Rojo before replacing the manifest.
5. **test_game** compiles Luau and validates the build. Run gameplay tests separately in Studio. **export_place** writes a binary place beside the project and returns its path and SHA-256. Transfer the file to Studio on Windows or macOS, open it and press Play.
6. Test a private copy before any release. The integration test uses temporary files, checks generated XML and binary output and verifies that unconfigured publishing fails. It never calls Roblox.

## Optional Open Cloud publishing

**publish_game** uploads a complete place version. Back up the target first. Keep the API key outside the repo and chat. In the server environment set ROBLOX_UNIVERSE_ID and ROBLOX_PLACE_ID to your own test destination and ROBLOX_API_KEY to a narrowly scoped Open Cloud place publishing key.

Review the exact export first. Restart with STUDIO_APPROVAL set to Saved- followed by the full export digest. Call publish_game with that sha256 and version_type Saved to upload a saved version. Published makes a live release and requires a separate Published- approval for that digest. Remove approval and restart after use. An approval remains valid for repeated uploads until removed. Do not use live credentials during development.

[Rojo](https://rojo.space/docs/) · [Luau](https://github.com/luau-lang/luau/releases) · [Place publishing](https://create.roblox.com/docs/cloud/open-cloud/usage-place-publishing)
