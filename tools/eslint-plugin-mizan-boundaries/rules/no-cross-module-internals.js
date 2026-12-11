'use strict';

const path = require('path');

const MODULES_SEGMENT = 'modules';

// A file's "own module" is the directory right after .../modules/ in its path,
// e.g. apps/api/src/modules/sample-a/sample-a.service.ts -> "sample-a".
function getOwnModule(filename) {
  const parts = filename.split(path.sep).join('/').split('/');
  const idx = parts.indexOf(MODULES_SEGMENT);
  if (idx === -1 || idx + 1 >= parts.length) return null;
  return parts[idx + 1];
}

// Resolve a relative import against the importing file, then say which module
// (if any) it points into, and which path segments come after the module name.
// Those extra segments are what makes an import "deep" (db/, repositories/, ...)
// instead of the module's public barrel.
function getTargetModuleInfo(filename, importSource) {
  if (!importSource.startsWith('.')) {
    // Bare package import (e.g. '@mizan/shared') or absolute alias: not a
    // same-repo cross-module path this rule cares about.
    return null;
  }
  const posixFilename = filename.split(path.sep).join('/');
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(posixFilename), importSource));
  const parts = resolved.split('/');
  const idx = parts.indexOf(MODULES_SEGMENT);
  if (idx === -1 || idx + 1 >= parts.length) return null;
  const moduleName = parts[idx + 1];
  const rest = parts.slice(idx + 2);
  return { moduleName, rest };
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "A module never reads another module's database tables/entities/repositories directly. " +
        'Only its public barrel (modules/<name>/index) may be imported from outside the module.',
    },
    schema: [],
    messages: {
      crossModule:
        "Module boundary violation: '{{importPath}}' reaches into module '{{targetModule}}' internals. " +
        "Import only '{{targetModule}}'s public service via its barrel (e.g. 'modules/{{targetModule}}') instead.",
    },
  },
  create(context) {
    const filename = context.getFilename();
    const ownModule = getOwnModule(filename);

    function checkImportSource(node, importSource) {
      if (!ownModule) return; // file isn't inside a module at all; rule doesn't apply
      const target = getTargetModuleInfo(filename, importSource);
      if (!target) return;
      if (target.moduleName === ownModule) return; // importing within own module is fine
      const isBarrelItself = target.rest.length === 0 || (target.rest.length === 1 && /^index(\.[jt]sx?)?$/.test(target.rest[0]));
      if (!isBarrelItself) {
        context.report({
          node,
          messageId: 'crossModule',
          data: { importPath: importSource, targetModule: target.moduleName },
        });
      }
    }

    return {
      ImportDeclaration(node) {
        checkImportSource(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) checkImportSource(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        if (node.source) checkImportSource(node, node.source.value);
      },
      ImportExpression(node) {
        if (node.source && node.source.type === 'Literal' && typeof node.source.value === 'string') {
          checkImportSource(node, node.source.value);
        }
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          const arg = node.arguments[0];
          if (arg && arg.type === 'Literal' && typeof arg.value === 'string') {
            checkImportSource(node, arg.value);
          }
        }
      },
    };
  },
};
