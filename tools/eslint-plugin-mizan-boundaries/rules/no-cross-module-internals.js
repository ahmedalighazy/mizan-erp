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

// Given an already-resolved (relative or alias-expanded) path, say which
// module (if any) it points into, and which path segments come after the
// module name. Those extra segments are what makes an import "deep" (db/,
// repositories/, ...) instead of the module's public barrel.
function moduleInfoFromResolvedPath(resolvedPath) {
  const parts = resolvedPath.split('/');
  const idx = parts.indexOf(MODULES_SEGMENT);
  if (idx === -1 || idx + 1 >= parts.length) return null;
  const moduleName = parts[idx + 1];
  const rest = parts.slice(idx + 2);
  return { moduleName, rest };
}

// Resolves a relative import against the importing file, or an aliased
// import against a configured tsconfig-style path alias. Returns null for a
// bare package import (e.g. '@mizan/shared') that this rule doesn't apply to.
function resolveImportPath(filename, importSource, aliases) {
  if (importSource.startsWith('.')) {
    const posixFilename = filename.split(path.sep).join('/');
    return path.posix.normalize(path.posix.join(path.posix.dirname(posixFilename), importSource));
  }
  for (const alias of aliases) {
    if (importSource.startsWith(alias.prefix)) {
      return path.posix.normalize(alias.replacement + importSource.slice(alias.prefix.length));
    }
  }
  return null;
}

function isBarrelPath(rest) {
  return rest.length === 0 || (rest.length === 1 && /^index(\.[jt]sx?)?$/.test(rest[0]));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getTagName(tagNode) {
  if (tagNode.type === 'Identifier') return tagNode.name;
  if (tagNode.type === 'MemberExpression' && tagNode.property.type === 'Identifier') {
    return tagNode.property.name;
  }
  return null;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "A module never reads another module's database tables/entities/repositories directly " +
        '(by import, path alias, or raw SQL against its schema). Only its public barrel ' +
        '(modules/<name>/index) may be referenced from outside the module.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          // tsconfig-style path aliases to resolve, e.g. [{ prefix: '@modules/',
          // replacement: 'apps/api/src/modules/' }]. An import matching `prefix`
          // is treated as if it were the resolved path `replacement + rest`.
          aliases: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                prefix: { type: 'string' },
                replacement: { type: 'string' },
              },
              required: ['prefix', 'replacement'],
              additionalProperties: false,
            },
          },
          // Known modules and their pgSchema name, e.g. [{ name: 'sample-a',
          // schema: 'sample_a' }]. Used to flag raw SQL that names another
          // module's schema directly instead of calling its service.
          modules: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                schema: { type: 'string' },
              },
              required: ['name', 'schema'],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      crossModule:
        "Module boundary violation: '{{importPath}}' reaches into module '{{targetModule}}' internals. " +
        "Import only '{{targetModule}}'s public service via its barrel (e.g. 'modules/{{targetModule}}') instead.",
      crossModuleRawSql:
        "Module boundary violation: raw SQL references module '{{targetModule}}'s schema " +
        "('{{schema}}') directly. Call {{targetModule}}'s public service instead of querying its schema.",
    },
  },
  create(context) {
    const filename = context.getFilename();
    const ownModule = getOwnModule(filename);
    const options = context.options[0] || {};
    const aliases = options.aliases || [];
    const otherModuleSchemas = (options.modules || []).filter((m) => m.name !== ownModule);

    function checkImportSource(node, importSource) {
      if (!ownModule) return; // file isn't inside a module at all; rule doesn't apply
      const resolved = resolveImportPath(filename, importSource, aliases);
      if (!resolved) return; // bare package import, not a same-repo path this rule cares about
      const target = moduleInfoFromResolvedPath(resolved);
      if (!target) return;
      if (target.moduleName === ownModule) return; // importing within own module is fine
      if (!isBarrelPath(target.rest)) {
        context.report({
          node,
          messageId: 'crossModule',
          data: { importPath: importSource, targetModule: target.moduleName },
        });
      }
    }

    function checkRawSqlText(node, text) {
      if (!ownModule || otherModuleSchemas.length === 0) return;
      for (const { name, schema } of otherModuleSchemas) {
        const re = new RegExp(`\\b${escapeRegExp(schema)}\\s*\\.`, 'i');
        if (re.test(text)) {
          context.report({
            node,
            messageId: 'crossModuleRawSql',
            data: { targetModule: name, schema },
          });
        }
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
          return;
        }
        // tx.execute("raw sql string") / db.execute("raw sql string")
        if (node.callee.type === 'MemberExpression' && node.callee.property.type === 'Identifier' && node.callee.property.name === 'execute') {
          const arg = node.arguments[0];
          if (arg && arg.type === 'Literal' && typeof arg.value === 'string') {
            checkRawSqlText(node, arg.value);
          }
        }
      },
      // sql`select * from other_module_schema.table` — whether passed to
      // .execute() or used directly, this always shows up as a tagged template.
      TaggedTemplateExpression(node) {
        const tagName = getTagName(node.tag);
        if (tagName !== 'sql') return;
        const text = node.quasi.quasis.map((q) => q.value.raw).join('');
        checkRawSqlText(node, text);
      },
    };
  },
};
