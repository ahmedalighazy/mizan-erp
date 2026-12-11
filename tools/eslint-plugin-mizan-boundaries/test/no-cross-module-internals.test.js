'use strict';

// Proves the module-boundary lint rule both passes legitimate code and fails
// when a module reaches into another module's internals — by import, by a
// tsconfig-style path alias, or by raw SQL naming another module's schema.
// We drive ESLint's Linter directly (not RuleTester) so this has no
// test-framework dependency beyond Node's own built-in test runner.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Linter } = require('eslint');
const rule = require('../rules/no-cross-module-internals');

const RULE_ID = 'mizan-boundaries/no-cross-module-internals';

function lint(filename, code, options) {
  const linter = new Linter();
  linter.defineRule(RULE_ID, rule);
  return linter.verify(
    code,
    {
      parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
      rules: { [RULE_ID]: options ? ['error', options] : 'error' },
    },
    { filename },
  );
}

const sampleAFile = '/repo/apps/api/src/modules/sample-a/sample-a.service.ts';

// --- import-path checks (unchanged behaviour) -------------------------------

test('allows importing another module public barrel', () => {
  const messages = lint(sampleAFile, "import { SampleBService } from '../sample-b';");
  assert.equal(messages.length, 0);
});

test('allows importing another module explicit index file', () => {
  const messages = lint(sampleAFile, "import { SampleBService } from '../sample-b/index';");
  assert.equal(messages.length, 0);
});

test("allows deep imports inside one's own module", () => {
  const messages = lint(sampleAFile, "import { sampleASchema } from './db/schema';");
  assert.equal(messages.length, 0);
});

test('ignores bare package imports', () => {
  const messages = lint(sampleAFile, "import { Decimal } from '@mizan/shared';");
  assert.equal(messages.length, 0);
});

test("BLOCKS reaching into another module's db schema (the violation this rule exists for)", () => {
  const messages = lint(sampleAFile, "import { sampleBSchema } from '../sample-b/db/schema';");
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
  assert.match(messages[0].message, /sample-b/);
});

test("BLOCKS requiring another module's repository", () => {
  const messages = lint(
    sampleAFile,
    "const { repo } = require('../sample-b/repositories/sample-b.repository');",
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
});

test("BLOCKS re-exporting another module's entities", () => {
  const messages = lint(sampleAFile, "export { SampleBEntity } from '../sample-b/entities/sample-b.entity';");
  assert.equal(messages.length, 1);
});

// --- path-alias resolution --------------------------------------------------

const aliasOptions = {
  aliases: [{ prefix: '@modules/', replacement: 'apps/api/src/modules/' }],
};

test('alias: allows an aliased import of another module\'s public barrel', () => {
  const messages = lint(sampleAFile, "import { SampleBService } from '@modules/sample-b';", aliasOptions);
  assert.equal(messages.length, 0);
});

test('alias: allows an aliased deep import inside one\'s own module', () => {
  const messages = lint(sampleAFile, "import { sampleASchema } from '@modules/sample-a/db/schema';", aliasOptions);
  assert.equal(messages.length, 0);
});

test("alias: BLOCKS an aliased import reaching into another module's db internals", () => {
  const messages = lint(
    sampleAFile,
    "import { sampleBSchema } from '@modules/sample-b/db/schema';",
    aliasOptions,
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
  assert.match(messages[0].message, /sample-b/);
});

test('alias: with no aliases configured, an alias-shaped import is ignored (not a relative path)', () => {
  const messages = lint(sampleAFile, "import { sampleBSchema } from '@modules/sample-b/db/schema';");
  assert.equal(messages.length, 0);
});

// --- raw SQL referencing another module's schema ----------------------------

const schemaOptions = {
  modules: [
    { name: 'sample-a', schema: 'sample_a' },
    { name: 'sample-b', schema: 'sample_b' },
  ],
};

test('raw SQL: allows a tagged sql template that only touches its own schema', () => {
  const messages = lint(
    sampleAFile,
    "import { sql } from 'drizzle-orm'; const q = sql`select * from sample_a.items`;",
    schemaOptions,
  );
  assert.equal(messages.length, 0);
});

test("raw SQL: BLOCKS a tagged sql template naming another module's schema", () => {
  const messages = lint(
    sampleAFile,
    "import { sql } from 'drizzle-orm'; const q = sql`select * from sample_b.widgets`;",
    schemaOptions,
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
  assert.match(messages[0].message, /sample_b/);
});

test("raw SQL: BLOCKS tx.execute(sql\\`...\\`) naming another module's schema", () => {
  const messages = lint(
    sampleAFile,
    "import { sql } from 'drizzle-orm'; await tx.execute(sql`select * from sample_b.widgets where id = 1`);",
    schemaOptions,
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
});

test("raw SQL: BLOCKS tx.execute('plain string') naming another module's schema", () => {
  const messages = lint(
    sampleAFile,
    "await tx.execute('select * from sample_b.widgets');",
    schemaOptions,
  );
  assert.equal(messages.length, 1);
  assert.equal(messages[0].ruleId, RULE_ID);
});

test('raw SQL: with no modules configured, raw SQL is never flagged', () => {
  const messages = lint(sampleAFile, "import { sql } from 'drizzle-orm'; const q = sql`select * from sample_b.widgets`;");
  assert.equal(messages.length, 0);
});

test('raw SQL: ignores an unrelated tagged template (not named "sql")', () => {
  const messages = lint(
    sampleAFile,
    'const q = gql`query { sample_b { id } }`;',
    schemaOptions,
  );
  assert.equal(messages.length, 0);
});
