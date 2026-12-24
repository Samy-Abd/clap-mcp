#!/bin/sh
# These examples have not been run with a built image. Run them from the repository root.
# Export REFRACT_TOKEN and MCP_HTTP_TOKEN first: "-e NAME" passes them without writing them here.
docker build -t clap-mcp .

# HTTP server, reachable from this machine only, read-only.
docker run --rm -p 127.0.0.1:8080:8080 \
  -e REFRACT_TOKEN \
  -e MCP_HTTP_TOKEN \
  -e MCP_TOOL_PROFILE=read-only \
  clap-mcp

# Stdio (command for an MCP client):
# docker run --rm -i --no-healthcheck -e REFRACT_TOKEN clap-mcp node src/index.js
