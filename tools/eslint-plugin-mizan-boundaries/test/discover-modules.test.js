'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { discoverModules, schemaNameFromModuleName } = require('../lib/discover-modules');

function makeModulesDir(folderNames) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mizan-modules-'));
  for (const name of folderNames) {
    fs.mkdirSync(path.join(dir, name));
  }
  return dir;
}

test('schemaNameFromModuleName replaces dashes with underscores', () => {
  assert.equal(schemaNameFromModuleName('m01-org'), 'm01_org');
  assert.equal(schemaNameFromModuleName('m10-crm-leads'), 'm10_crm_leads');
});

test('discoverModules derives name+schema for every mNN-name folder', () => {
  const dir = makeModulesDir(['m01-org', 'm02-iam']);
  assert.deepEqual(discoverModules(dir), [
    { name: 'm01-org', schema: 'm01_org' },
    { name: 'm02-iam', schema: 'm02_iam' },
  ]);
});

test('discoverModules ignores folders that do not match the mNN-name convention', () => {
  const dir = makeModulesDir(['m01-org', 'not-a-module', '__tmp']);
  assert.deepEqual(discoverModules(dir), [{ name: 'm01-org', schema: 'm01_org' }]);
});

test('discoverModules ignores files, only lists directories', () => {
  const dir = makeModulesDir(['m01-org']);
  fs.writeFileSync(path.join(dir, 'm02-not-a-dir'), '');
  assert.deepEqual(discoverModules(dir), [{ name: 'm01-org', schema: 'm01_org' }]);
});

test('discoverModules returns an empty array when the directory does not exist yet', () => {
  assert.deepEqual(discoverModules(path.join(os.tmpdir(), 'does-not-exist-' + Date.now())), []);
});

test('discoverModules sorts results by folder name', () => {
  const dir = makeModulesDir(['m02-iam', 'm01-org']);
  assert.deepEqual(discoverModules(dir), [
    { name: 'm01-org', schema: 'm01_org' },
    { name: 'm02-iam', schema: 'm02_iam' },
  ]);
});
