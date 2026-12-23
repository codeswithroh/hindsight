#!/usr/bin/env node
// The npm package `hindsight-stellar-mcp`: the MCP server over stdio.

import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.ts";

serveStdio(() => createServer());
console.error("hindsight-stellar-mcp is running on stdio"); // stdout carries the protocol
