'use strict';

const path = require('path');

// Resolves a relative import against the importing file. Aliased imports
// aren't handled here — no path aliases exist in this codebase yet (see
// no-cross-module-internals.js, which does support them for the module
// boundary check).
function resolveRelativeImport(filename, importSource) {
  if (!importSource.startsWith('.')) return null;
  const posixFilename = filename.split(path.sep).join('/');
  return path.posix.normalize(path.posix.join(path.posix.dirname(posixFilename), importSource));
}

// Matches .../src/db/client, with or without an extension — the single
// shared postgres connection module. Modules must go through currentDb()/
// runInTransaction in db/context instead (CMN-07: a module that opens its
// own connection via getDb() can't join the caller's transaction).
function isDbClientPath(resolvedPath) {
  const withoutExt = resolvedPath.replace(/\.(ts|tsx|js|jsx)$/, '');
  return /\/src\/db\/client$/.test(withoutExt);
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A module must never import db/client (getDb) directly — that bypasses CMN-07 transaction ' +
        'propagation. Use currentDb()/runInTransaction from db/context instead.',
    },
    schema: [],
    messages: {
      noDbClient:
        "Do not import db/client ('{{importPath}}') from a module — it opens its own connection and " +
        "can't join a caller's transaction (CMN-07). Use currentDb()/runInTransaction from " +
        "'../../db/context' instead.",
    },
  },
  create(context) {
    const filename = context.getFilename();
    // Self-contained gating (mirrors no-cross-module-internals.js): only
    // applies inside a module's own folder, not to db/context.ts itself
    // (which legitimately imports db/client) or any other file outside
    // apps/api/src/modules/**.
    const isInsideAModule = filename.split(path.sep).join('/').includes('/modules/');

    function check(node, importSource) {
      if (!isInsideAModule) return;
      const resolved = resolveRelativeImport(filename, importSource);
      if (resolved && isDbClientPath(resolved)) {
        context.report({ node, messageId: 'noDbClient', data: { importPath: importSource } });
      }
    }

    return {
      ImportDeclaration(node) {
        check(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
      ImportExpression(node) {
        if (node.source && node.source.type === 'Literal' && typeof node.source.value === 'string') {
          check(node, node.source.value);
        }
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          const arg = node.arguments[0];
          if (arg && arg.type === 'Literal' && typeof arg.value === 'string') {
            check(node, arg.value);
          }
        }
      },
    };
  },
};
