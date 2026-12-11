'use strict';

// Proves the module-boundary lint rule both passes legitimate code and fails
// when a module reaches into another module's internals. We drive ESLint's
// Linter directly (not RuleTester) so this has no test-framework dependency
// beyond Node's own built-in test runner.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Linter } = require('eslint');
const rule = require('../rules/no-cross-module-internals');

const RULE_ID = 'mizan-boundaries/no-cross-module-internals';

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

const sampleAFile = '/repo/apps/api/src/modules/sample-a/sample-a.service.ts';

test('allows importing another module public barrel', () => {
  const messages = lint(sampleAFile, "import { SampleBService } from '../sample-b';");
  assert.equal(messages.length, 0);
});

test('allows importing another module explicit index file', () => {
  const messages = lint(sampleAFile, "import { SampleBService } from '../sample-b/index';");
  assert.equal(messages.length, 0);
});

test('allows deep imports inside one\'s own module', () => {
  const messages = lint(sampleAFile, "import { sampleASchema } from './db/schema';");
  assert.equal(messages.length, 0);
});

test('ignores bare package imports', () => {
  const messages = lint(sampleAFile, "import { Decimal } from '@mizan/shared';");
  assert.equal(messages.length, 0);
});

test('BLOCKS reaching into another module\'s db schema (the violation this rule exists for)', () => {
  const messages = lint(sampleAFile, "import { sampleBSchema } from '../sample-b/db/schema';");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
  assert.match(messages[0].message, /sample-b/);
});

test('BLOCKS requiring another module\'s repository', () => {
  const messages = lint(
    sampleAFile,
    "const { repo } = require('../sample-b/repositories/sample-b.repository');",
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
});

test('BLOCKS re-exporting another module\'s entities', () => {
  const messages = lint(sampleAFile, "export { SampleBEntity } from '../sample-b/entities/sample-b.entity';");
  assert.equal(messages.length, 1);
});
