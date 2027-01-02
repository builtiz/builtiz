#!/usr/bin/env node
// Run with Node from any directory. Checks the structure of the Builtiz Claude bundle,
// including tool references in the skills, before the provider's own validation.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const plugin = join(root, 'plugins/claude/builtiz');
const skills = ['launch-campaign', 'repurpose', 'weekly-plan', 'performance-review', 'brand-voice'];
const skillFiles = skills.map((name) => `skills/${name}/SKILL.md`);
const required = ['.claude-plugin/plugin.json', '.mcp.json', 'README.md', 'icon.png', ...skillFiles];
const allowedFiles = new Set([...required, 'LICENSE']);
const allowedDirectories = new Set(['.claude-plugin', 'skills', ...skills.map((name) => `skills/${name}`)]);
const verifiedFiles = new Set();

function walk(directory = '') {
  for (const entry of readdirSync(join(plugin, directory))) {
    const path = directory ? `${directory}/${entry}` : entry;
    const stat = lstatSync(join(plugin, path));
    assert(!stat.isSymbolicLink(), `Symbolic link: ${path}`);
    if (stat.isDirectory()) {
      assert(allowedDirectories.has(path), `Unexpected directory: ${path}`);
      walk(path);
      continue;
    }
    assert(stat.isFile() && allowedFiles.has(path), `Unexpected file: ${path}`);
    assert(!(stat.mode & 0o111), `Executable file: ${path}`);
    assert(stat.size > 0 && stat.size <= (path === 'icon.png' ? 1024 * 1024 : 256 * 1024), `Unexpected file size: ${path}`);
    verifiedFiles.add(path);
  }
}

function readText(path) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(join(plugin, path)));
  assert(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(text), `Control characters in ${path}`);
  return text;
}

function readJson(path) {
  try {
    return JSON.parse(readText(path));
  } catch {
    throw new Error(`Invalid JSON in ${path}`);
  }
}

function checkMetadata() {
  const manifest = readJson('.claude-plugin/plugin.json');
  assert.equal(manifest.name, 'builtiz');
  assert.equal(manifest.displayName, 'Builtiz');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert(typeof manifest.description === 'string' && manifest.description.trim().length > 0, 'Missing manifest description');
  assert.equal(manifest.author?.name, 'Builtiz');
  assert.equal(manifest.author.url, 'https://builtiz.com');
  assert.equal(manifest.homepage, 'https://builtiz.com');
  assert.equal(manifest.repository, 'https://github.com/builtiz/builtiz');
  assert.equal(manifest.documentationUrl, 'https://builtiz.com/assistants/claude');
  assert.equal(manifest.supportUrl, 'https://builtiz.com/support');
  assert.equal(manifest.privacyPolicyUrl, 'https://builtiz.com/privacy');
  assert.equal(manifest.termsOfServiceUrl, 'https://builtiz.com/terms');
  assert(Array.isArray(manifest.keywords) && manifest.keywords.length > 0 &&
    manifest.keywords.every((keyword) => typeof keyword === 'string' && keyword.trim()), 'Invalid keywords');
  assert.equal(manifest.license, 'AGPL-3.0-only');
  assert.equal(manifest.icon, './icon.png');
  // Metadata is the only manifest-controlled behavior in this bundle. The MCP
  // server and skills are loaded from Claude's conventional component paths.
  const metadataKeys = new Set(['name', 'displayName', 'version', 'description', 'author', 'homepage',
    'repository', 'license', 'keywords', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl',
    'termsOfServiceUrl', 'icon']);
  for (const key of Object.keys(manifest)) {
    assert(metadataKeys.has(key), `Unexpected manifest field: ${key}`);
  }
  assert(Object.keys(manifest.author).every((key) => ['name', 'url'].includes(key)), 'Unexpected author fields');
  const config = readJson('.mcp.json');
  const server = config.mcpServers?.builtiz;
  assert(Object.keys(config).length === 1 && config.mcpServers &&
    Object.keys(config.mcpServers).length === 1 && server &&
    Object.keys(server).length === 2 && server.type === 'http' &&
    server.url === 'https://app.builtiz.com/mcp', 'Unexpected MCP server configuration');

  const icon = readFileSync(join(plugin, 'icon.png'));
  assert(icon.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'Invalid PNG signature');
  assert(icon.length >= 24 && icon.toString('ascii', 12, 16) === 'IHDR' &&
    icon.readUInt32BE(16) > 0 && icon.readUInt32BE(20) > 0, 'Invalid PNG dimensions');
  assert(readText('README.md').replace(/```[\s\S]*?```/g, '').match(/\b[\p{L}\p{N}]+\b/gu)?.length >= 40, 'README needs 40 words outside code blocks');
}

function registeredTools() {
  const contracts = readFileSync(join(root, 'packages/contracts/src/index.ts'), 'utf8');
  const names = new Set();
  for (const kind of ['READ', 'CHANGE']) {
    const list = contracts.match(new RegExp(`export const ASSISTANT_TOOLS_THAT_${kind}: readonly string\\[\\] = \\[([\\s\\S]*?)\\];`));
    assert(list, `Could not read the ${kind.toLowerCase()} tool registry`);
    for (const match of list[1].matchAll(/'([a-z][a-z0-9_]+)'/g)) names.add(match[1]);
  }
  assert(names.size > 0, 'Tool registry is empty');
  return names;
}

function checkSkills(names) {
  // Front matter is deliberately restricted to two plain scalar fields. This
  // catches pre-approved tools, agent configuration and dynamic execution.
  for (const [index, path] of skillFiles.entries()) {
    const text = readText(path);
    const frontMatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    assert(frontMatter, `Missing front matter: ${path}`);
    const fields = {};
    for (const line of frontMatter[1].split(/\r?\n/)) {
      const entry = line.match(/^(name|description):\s+(.+?)\s*$/);
      assert(entry, `Expected a name or description field in ${path}`);
      assert(!Object.hasOwn(fields, entry[1]), `Duplicate front matter field in ${path}: ${entry[1]}`);
      fields[entry[1]] = entry[2];
    }
    assert.equal(fields.name, skills[index], `Skill name must match its folder: ${path}`);
    assert(fields.description && fields.description.trim().length > 0, `Missing description: ${path}`);
    const body = text.slice(frontMatter[0].length);
    assert(body.trim(), `Empty skill: ${path}`);
    assert(!/!\s*`|!\s*\[\[/u.test(body), `Dynamic execution directive in ${path}`);
    // Check names mentioned explicitly in inline code and in qualified MCP
    // references. The prefix test avoids treating unrelated snake_case data
    // values mentioned in a skill as callable tools.
    const verbs = /^(?:list|get|find|review|preview|check|create|update|schedule|unschedule|post|undo|attach|delete|publish|read|save|search)_/;
    const references = [
      ...Array.from(body.matchAll(/`([a-z][a-z0-9_]+)`/g), (match) => match[1]).filter((name) => verbs.test(name) && !name.startsWith('mcp__')),
      ...Array.from(body.matchAll(/\bmcp__(?:plugin_builtiz_)?builtiz__([a-z][a-z0-9_]*)/g), (match) => match[1]),
    ];
    for (const name of new Set(references)) {
      assert(names.has(name), `Unknown Builtiz tool in ${path}: ${name}`);
    }
  }
}

try {
  assert(lstatSync(plugin).isDirectory(), 'Plugin root must be a directory');
  walk();
  for (const file of required) assert(verifiedFiles.has(file), `Missing file: ${file}`);
  checkMetadata();
  checkSkills(registeredTools());
  console.log(`Builtiz Claude plugin passed local checks (${skills.length} skills, one remote MCP server).`);
} catch (error) {
  console.error(`Builtiz Claude plugin check failed: ${error.message}`);
  process.exitCode = 1;
}
