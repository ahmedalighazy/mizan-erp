'use strict';

// Proves modules under apps/api/src/modules/** cannot import db/client
// (getDb) directly — they must use currentDb()/runInTransaction from
// db/context instead, so a cross-module call can join the caller's
// transaction (CMN-07).

const test = require('node:test');
const assert = require('node:assert/strict');
const { Linter } = require('eslint');
const rule = require('../rules/no-db-client-in-modules');

const RULE_ID = 'mizan-boundaries/no-db-client-in-modules';

function lint(filename, code) {
  const linter = new Linter();
  linter.defineRule(RULE_ID, rule);
  return linter.verify(
    code,
    {
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
      rules: { [RULE_ID]: 'error' },
    },
    { filename },
  );
}

const moduleFile = '/repo/apps/api/src/modules/m01-org/org.service.ts';

test('blocks importing db/client from a module', () => {
  const messages = lint(moduleFile, "import { getDb } from '../../db/client';");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
});

test('blocks importing db/client with an explicit extension', () => {
  const messages = lint(moduleFile, "import { getDb } from '../../db/client.js';");
  assert.equal(messages.length, 1);
});

test('blocks a require() of db/client', () => {
  const messages = lint(moduleFile, "const { getDb } = require('../../db/client');");
  assert.equal(messages.length, 1);
});

test('blocks a dynamic import() of db/client', () => {
  const messages = lint(moduleFile, "const mod = await import('../../db/client');");
  assert.equal(messages.length, 1);
});

test('allows importing currentDb/runInTransaction from db/context', () => {
  const messages = lint(moduleFile, "import { currentDb, runInTransaction } from '../../db/context';");
  assert.equal(messages.length, 0);
});

test('allows importing another module public barrel', () => {
  const messages = lint(moduleFile, "import { IamService } from '../m02-iam';");
  assert.equal(messages.length, 0);
});

test('allows an unrelated file named client.ts outside src/db', () => {
  const messages = lint(moduleFile, "import { x } from '../other-module/http/client';");
  assert.equal(messages.length, 0);
});

test('does not flag db/client.ts itself (only files under modules/)', () => {
  const messages = lint('/repo/apps/api/src/db/context.ts', "import { getDb } from './client';");
  assert.equal(messages.length, 0);
});
