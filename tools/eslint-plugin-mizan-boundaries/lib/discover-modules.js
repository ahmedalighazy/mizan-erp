'use strict';

const fs = require('fs');

// The naming convention (CLAUDE.md): a module folder is "mNN-name" (e.g.
// m01-org, m02-iam) and its pgSchema is the same name with dashes replaced
// by underscores (m01_org, m02_iam).
const MODULE_FOLDER_PATTERN = /^m\d{2}-[a-z0-9-]+$/;

function schemaNameFromModuleName(moduleName) {
  return moduleName.replace(/-/g, '_');
}

/**
 * Scans `modulesDir` (apps/api/src/modules) for folders matching the mNN-name
 * convention and derives their { name, schema } pairs automatically, so the
 * module-boundary rule's config doesn't need a manually maintained registry
 * that someone has to remember to update every time a module is added.
 */
function discoverModules(modulesDir) {
  if (!fs.existsSync(modulesDir)) return [];
  return fs
    .readdirSync(modulesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => MODULE_FOLDER_PATTERN.test(name))
    .sort()
    .map((name) => ({ name, schema: schemaNameFromModuleName(name) }));
}

module.exports = { discoverModules, schemaNameFromModuleName, MODULE_FOLDER_PATTERN };
