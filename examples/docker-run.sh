#!/bin/sh
# Exemples non essayés avec une image construite. Lancez-les depuis la racine du dépôt.
# REFRACT_TOKEN et MCP_HTTP_TOKEN doivent déjà être exportés : "-e NOM" les transmet sans les écrire ici.
docker build -t clap-mcp .

# Serveur HTTP, accessible depuis cette machine seulement, en lecture seule.
docker run --rm -p 127.0.0.1:8080:8080 \
  -e REFRACT_TOKEN \
  -e MCP_HTTP_TOKEN \
  -e MCP_TOOL_PROFILE=read-only \
  clap-mcp

# Stdio (commande à donner à un client MCP) :
# docker run --rm -i --no-healthcheck -e REFRACT_TOKEN clap-mcp node src/index.js
